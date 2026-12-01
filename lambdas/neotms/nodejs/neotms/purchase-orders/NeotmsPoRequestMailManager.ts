// SPDX-License-Identifier: MIT
//
// The PO request mail endpoint: tells a translator that work is waiting, with links to the files.
//
// 2026-12-01 (팀장님): one mail may cover several POs of ONE translator, the PM edits the subject and
// body on screen (the company form, filled in by the console), unapproved POs may be sent, and the
// mail takes cc/bcc. The server still owns the two things a client must not decide: which POs the
// caller may see, and which uploaded files a mail may link to.
//
// A near-twin of `NeotmsHandoverManager`, and the parts that differ are the parts worth reading:
//
//   * It sends OUTSIDE the company. The handover mail goes to a colleague's address; this one goes
//     to a translator, and it carries links that anyone holding them can use. That is why the
//     attachment tokens are resolved here, from rows this server wrote, rather than accepted as
//     URLs from the client.
//   * It is gated on approval. `purchase_order.po_approved` is what commits the company to an
//     amount, and this mail tells somebody to start work on that amount - so an unapproved PO
//     cannot be sent, the same rule the printable PO already follows (NeotmsMenus.PAYMENT).
//   * It has a permission of its own, `NEOTMS_PERMISSION_PO_EMAIL`, which existed before this
//     feature did and was granted to nobody precisely because nothing stood behind it. It does now.
//
// ## The credentials only pass through
//
// `hiworksId` and `hiworksPassword` arrive in the body, go to `hiworksLogin`, and that is the end
// of them - not stored, not logged, not returned. The mail goes out from the SENDER'S OWN Hiworks
// account, so this endpoint performs on their behalf something they could do by signing in to
// Hiworks directly; there is no shared company sender whose use would need separate authority.

import { pgQuery } from "../../utils/PostgresUtils.js";
import { dynamoDBGet } from "../../utils/DynamoDBUtils.js";
import { NeotmsEnv } from "../../env/NeotmsEnv.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import type { ResponseData } from "../../reqres/RequestResponse.js";
import { badRequest, notFound, ok, runDb } from "../NeotmsResult.js";
import type { PoRequestMailSend } from "../neotms.schemas.js";
import { hiworksLogin, hiworksSendEmail } from "../handover/HiworksClient.js";
import { resolveHiworksCredentials } from "../hiworks/NeotmsHiworksManager.js";
import { AttachmentGetOps } from "../attachments/NeotmsAttachment.dbops.js";
import { PoGetOps, type PurchaseOrderRow } from "./NeotmsPurchaseOrder.dbops.js";
import type { PoAttachmentLink } from "./NeotmsPORequestEmail.js";

export type PoRequestMailSent = { subject: string; recipient: string; attachments: number; poCodes: string[] };

/**
 * Turn the tokens the client named into links, refusing any it does not own.
 *
 * Every check here is about one thing: the client may name tokens, and must not be able to name
 * SOMEBODY ELSE'S. A token is unguessable, so this is defence against a token that leaked rather
 * than one that was guessed - but "the file was already mailed to a translator, so its token is
 * out there" is exactly the case, and without the `poId` check a leaked token could be re-mailed
 * against any PO by anyone who could reach this endpoint.
 */
async function resolveAttachments(
  poIds: ReadonlySet<string>,
  tokens: readonly string[],
  baseUrl: string,
): Promise<{ links: PoAttachmentLink[] } | { error: string }> {
  const links: PoAttachmentLink[] = [];

  for (const token of tokens) {
    const found = await dynamoDBGet(AttachmentGetOps(token));
    const record = found.data;
    if (!record) {
      return { error: "An uploaded file is no longer available. Upload it again and retry." };
    }
    if (!poIds.has(record.poId)) {
      /*
       * Deliberately the same message as "not found". Telling the two apart would confirm to the
       * caller that a token they hold is real but belongs elsewhere, which is more than a refusal
       * needs to say.
       */
      return { error: "An uploaded file is no longer available. Upload it again and retry." };
    }
    if (record.expiresAt <= Date.now()) {
      return { error: "An uploaded file has expired. Upload it again and retry." };
    }
    links.push({
      url: `${baseUrl}/api/v0/attachments/${encodeURIComponent(token)}`,
      fileName: record.fileName,
    });
  }

  return { links };
}

/**
 * One PO request mail.
 *
 * The call order IS the authorization, the same as the handover mail: the PO is read first THROUGH
 * ITS ROW SCOPE, and a PO the caller cannot see ends the request with a 404 - before the approval
 * check, before the attachments are resolved, and before anything is signed in to. Trying the
 * Hiworks credentials first would hand somebody guessing at PO ids two facts instead of none.
 */
export async function sendPoRequestMail(
  caller: NeotmsCaller,
  poId: string,
  input: PoRequestMailSend,
): Promise<ResponseData<PoRequestMailSent | string>> {
  const baseUrl = NeotmsEnv.NEOTMS_PUBLIC_BASE_URL.replace(/\/+$/, "");
  /*
   * Refused rather than sent with broken links. Without the console's own origin the links would be
   * built from nothing and land the translator on a relative URL - and a mail that has already been
   * sent cannot be corrected.
   */
  if (input.attachments.length > 0 && !baseUrl) {
    console.error("NEOTMS_PUBLIC_BASE_URL is not set; refusing to send links that cannot work.");
    return {
      status: 500,
      body:
        "This deployment cannot build attachment links yet (NEOTMS_PUBLIC_BASE_URL is unset). " +
        "Send without attachments, or ask an administrator to set it.",
    };
  }

  /*
   * Every PO through its row scope first - one the caller cannot see ends the request with a 404
   * before the attachments are resolved and before anything is signed in to.
   */
  const ids = [...new Set([poId, ...input.poIds])];
  const rows: PurchaseOrderRow[] = [];
  for (const id of ids) {
    const po = await runDb("read purchase order for request mail", async () => {
      const row = (await pgQuery(PoGetOps(caller, id))).data;
      return row ? ok(row) : notFound("purchase order");
    });
    if (po.status !== 200) return po as ResponseData<string>;
    rows.push(po.body as PurchaseOrderRow);
  }

  /* One mail, one translator (팀장님 2026-12-01). Unapproved POs may go out. */
  const translatorOf = (r: PurchaseOrderRow) => r.translatorId ?? `name:${r.poTranName?.trim() ?? ""}`;
  if (new Set(rows.map(translatorOf)).size > 1) {
    return badRequest("A request mail covers the POs of one translator. Pick POs with the same translator.");
  }

  const resolved = await resolveAttachments(new Set(ids), input.attachments, baseUrl);
  if ("error" in resolved) return badRequest(resolved.error);

  const credentials = await resolveHiworksCredentials(caller, input);
  if (!credentials.ok) return credentials.response;

  const signedIn = await hiworksLogin(credentials.credentials.id, credentials.credentials.password);
  if (!signedIn.result) {
    return {
      status: 502,
      body: "Hiworks refused the sign-in. Check the ID and password and try again.",
    };
  }

  const sent = await hiworksSendEmail(
    signedIn.result,
    input.recipients,
    input.bcc,
    input.cc,
    input.subject,
    withAttachmentLinks(input.html, resolved.links),
  );
  if (sent.status >= 400) {
    return { status: 502, body: "Hiworks accepted the sign-in but refused to send the mail." };
  }

  return ok({
    subject: input.subject,
    recipient: input.recipients.join(", "),
    attachments: resolved.links.length,
    poCodes: rows.map((r) => r.poCode),
  });
}

const escHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** Where the console asks for the file links to go - an HTML comment in the edited body. */
export const ATTACHMENTS_MARK = "<!--neotms-attachments-->";

/**
 * The download links, built here from rows this server wrote and escaped (file names are typed by
 * people). They go where the body's mark is, or at the end when the mark was edited away.
 */
export function withAttachmentLinks(html: string, links: readonly PoAttachmentLink[]): string {
  if (links.length === 0) return html.replace(ATTACHMENTS_MARK, "");
  const items = links
    .map((l) => `<li style="margin:2px 0;"><a href="${escHtml(l.url)}">${escHtml(l.fileName)}</a></li>`)
    .join("");
  const block =
    `<div style="font-family:'맑은 고딕';font-size:13px;margin:12px 0;">` +
    `<b>첨부 파일 / Files</b> <span style="color:#666;">(21일간 받을 수 있습니다 · available for 21 days)</span>` +
    `<ul style="margin:4px 0 0 18px;padding:0;">${items}</ul></div>`;
  return html.includes(ATTACHMENTS_MARK) ? html.replace(ATTACHMENTS_MARK, block) : html + block;
}
