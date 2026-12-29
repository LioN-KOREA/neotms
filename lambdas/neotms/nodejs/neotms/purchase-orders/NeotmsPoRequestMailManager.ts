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

import { pgQuery } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import { dynamoDBGet } from "../../../../common/layers/nodejs/utils/DynamoDBUtils.js";
import { NeotmsEnv } from "../../env/NeotmsEnv.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, notFound, ok, runDb } from "../NeotmsResult.js";
import type { PoRequestMailSend } from "../neotms.schemas.js";
import { hiworksLogin } from "../hiworks/HiworksClient.js";
import { resolveHiworksCredentials } from "../hiworks/NeotmsHiworksManager.js";
import { AttachmentGetOps } from "../attachments/NeotmsAttachment.dbops.js";
import { PoGetOps, type PurchaseOrderRow } from "./NeotmsPurchaseOrder.dbops.js";
import { headS3Object } from "../../../../common/layers/nodejs/utils/S3Utils.js";
import { enqueueMailJob, isMailQueueConfigured } from "../mailsend/NeotmsMailQueue.js";
import type { MailJobAttachment } from "../mailsend/NeotmsMailJob.js";

/**
 * What the 202 carries.
 *
 * `queued` is always true and exists so the console can say "요청했습니다" rather than
 * "보냈습니다" - the mail has NOT been sent when this is returned, and a response shape that
 * cannot express the difference is how a dialog ends up claiming something untrue. The result of
 * the send itself arrives as a notification (staff_notice, kinds `mail_sent` / `mail_failed`).
 */
export type PoRequestMailSent = {
  subject: string;
  recipient: string;
  attachments: number;
  poCodes: string[];
  queued: true;
};

/**
 * Resolve the tokens the client named into queue-ready attachments, refusing any it does not own.
 *
 * Every check here is about one thing: the client may name tokens, and must not be able to name
 * SOMEBODY ELSE'S. A token is unguessable, so this is defence against a token that leaked rather
 * than one that was guessed - and without the `poId` check a leaked token could be re-mailed
 * against any PO by anyone who could reach this endpoint.
 *
 * ## What replaced the links
 *
 * This used to build `${baseUrl}/api/v0/attachments/<token>` URLs and paste them into the body, so
 * the file stayed in S3 for 21 days behind a redirecting endpoint. Attachments now go to Hiworks
 * itself, which is what the PM asked for - the files are then managed from the groupware mailbox
 * like any other attachment, and this server stops being a file host. So no URL is built, S3 keeps
 * the upload only until the worker has processed it, and the body carries no link block.
 *
 * ## The size is read here, from S3, and not taken from the client
 *
 * `HeadObject` per attachment, on the request path, because the queued job must carry an exact
 * length: the worker uses it to choose the normal-versus-filebox path and as the multipart
 * Content-Length. One HEAD is cheap and it is also the only check that the presigned PUT actually
 * COMPLETED - the token row is written before the browser uploads, so a row with no object behind
 * it is the normal shape of an abandoned upload.
 */
async function resolveAttachments(
  poIds: ReadonlySet<string>,
  tokens: readonly string[],
): Promise<{ attachments: MailJobAttachment[] } | { error: string }> {
  const attachments: MailJobAttachment[] = [];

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

    const head = await headS3Object(NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME, record.objectKey);
    if (!head.success) {
      /*
       * 404: the row exists and the object does not. Either the upload never finished, or this file
       * has already been mailed - the worker deletes each object once it has processed it. Both mean
       * "upload it again", which is also the only thing the sender can do about it.
       *
       * Anything else is our problem, not theirs, and the advice has to change with it: their upload
       * may be intact and re-doing it will not help. Kept apart here because headS3Object used to
       * answer `null` for both and this branch could only give the one answer.
       */
      if (head.status === 404) {
        return { error: "An uploaded file was not finished uploading, or has already been sent. Upload it again and retry." };
      }
      console.error(`[neotms] po request mail head failed : S3 ${String(head.status)} ${head.message}`);
      return { error: `The file store could not be reached while checking ${record.fileName}. Try again in a moment.` };
    }
    if (head.data.size === 0) {
      return { error: `The uploaded file ${record.fileName} is empty. Upload it again and retry.` };
    }

    attachments.push({
      objectKey: record.objectKey,
      /* The name the uploader gave it - NOT the S3 key, which is what the recipient would otherwise
       * see as the attachment's file name. */
      fileName: record.fileName,
      contentType: record.contentType || head.data.contentType,
      size: head.data.size,
      token,
    });
  }

  return { attachments };
}

/**
 * Queue one PO request mail. Answers 202, not 200.
 *
 * ## Why this no longer sends
 *
 * Attachments go to Hiworks now rather than to a presigned S3 link, and a Hiworks upload is a real
 * transfer - five 100MB files is minutes of sequential work, where API Gateway gives up at 30
 * seconds. So this function does everything that must be answered synchronously and nothing that
 * takes time: it authorizes, validates, signs in, and puts a job on the queue.
 *
 * The split is drawn where it is for a second reason too. Everything that can be WRONG - a PO the
 * caller cannot see, a file that was never uploaded, a bad Hiworks password - is still reported in
 * the HTTP response, where the person is still looking at the dialog. What moves to a notification
 * is only what cannot be known yet: whether Hiworks accepted the finished mail.
 *
 * ## The call order IS the authorization
 *
 * Unchanged, and still the thing to preserve: every PO is read THROUGH ITS ROW SCOPE first, so one
 * the caller cannot see ends the request with a 404 before the attachments are resolved and before
 * anything is signed in to. Trying the Hiworks credentials first would hand somebody guessing at PO
 * ids two facts instead of none.
 */
export async function sendPoRequestMail(
  caller: NeotmsCaller,
  poId: string,
  input: PoRequestMailSend,
): Promise<ResponseData<PoRequestMailSent | string>> {
  /*
   * Refused before anything else, because there is no degraded mode left. The synchronous send is
   * gone, so without a queue this endpoint cannot do its job at all - and saying so plainly beats
   * accepting the request and silently never sending it.
   */
  if (!isMailQueueConfigured()) {
    return {
      status: 500,
      body:
        "This deployment cannot send mail yet (the mail queue is not configured). " +
        "Ask an administrator to set it.",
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

  const resolved = await resolveAttachments(new Set(ids), input.attachments);
  if ("error" in resolved) return badRequest(resolved.error);

  const credentials = await resolveHiworksCredentials(caller, input);
  if (!credentials.ok) return credentials.response;

  /*
   * Signed in HERE, synchronously, and only the SESSION goes on the queue.
   *
   * Two things are bought by paying for one round trip on the request path. A wrong password - the
   * mistake people actually make - is reported in this response while the dialog is still open,
   * instead of arriving minutes later as a failure notice. And no password ever enters SQS, where
   * it would be stored, readable by anything holding `sqs:ReceiveMessage`, and kept for days in a
   * dead-letter queue. See NeotmsMailJob.ts.
   */
  const signedIn = await hiworksLogin(credentials.credentials.id, credentials.credentials.password);
  if (!signedIn.result) {
    return {
      status: 502,
      body: "Hiworks refused the sign-in. Check the ID and password and try again.",
    };
  }

  const queueError = await enqueueMailJob({
    kind: "po-request",
    /* From the guard, never from the body: this is also what decides whose notification bell rings. */
    staffId: caller.staffId,
    poCodes: rows.map((r) => r.poCode),
    session: signedIn.result,
    subject: input.subject,
    /*
     * The mark is stripped rather than filled in. Hiworks attaches the small files itself and
     * prepends its own download header for the large ones, so there is no link block to insert -
     * and leaving the marker would put a stray HTML comment in a mail sent to a customer's vendor.
     */
    html: stripAttachmentMark(input.html),
    recipients: input.recipients,
    cc: input.cc,
    bcc: input.bcc,
    attachments: resolved.attachments,
  });
  if (queueError) return { status: 502, body: queueError };

  /*
   * 202, and the body says what was accepted rather than what was sent - `queued: true` is the one
   * field the console branches on to change its wording from "보냈습니다" to "요청했습니다".
   */
  return ok(
    {
      subject: input.subject,
      recipient: input.recipients.join(", "),
      attachments: resolved.attachments.length,
      poCodes: rows.map((r) => r.poCode),
      queued: true,
    },
    202,
  );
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
 * Remove the body's attachment marker.
 *
 * It used to be where this server pasted `/api/v0/attachments/<token>` links, each good for 21
 * days. Hiworks holds the files now: anything under 10MB is a real mail attachment, and anything
 * larger goes to the filebox with a download header that `hiworksSendEmail` prepends itself. So
 * there is nothing for this server to insert, and the marker is removed so it does not travel to
 * the recipient as a stray HTML comment.
 *
 * Kept as a function, and kept exported, rather than inlined: the marker is written into two
 * shipped mail templates (`requestMail.ko.html`, `requestMail.en.html`) and asserted in two test
 * files, so the name is where the behaviour change is visible.
 */
export function stripAttachmentMark(html: string): string {
  return html.replaceAll(ATTACHMENTS_MARK, "");
}