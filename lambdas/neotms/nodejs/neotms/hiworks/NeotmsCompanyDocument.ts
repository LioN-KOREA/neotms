// SPDX-License-Identifier: MIT
//
// 품의 올리기 — raising a 지출결의서 against one or more purchase orders.
//
// Two endpoints: the list of people who can be put on an approval line, and the submission itself.
// Both sign in to Hiworks as the caller, and both require a STORED credential for the reasons
// NeotmsHiworksMailbox sets out - these are reads and writes against somebody's own groupware
// account, on a GET and a POST that carry no password, and the console hides the feature when
// credentials are typed.
//
// ## The approvers are re-fetched on submit, not trusted from the body
//
// The console sends user ids and a role for each; this module fetches the company's approver list
// again and maps them. One extra call, and what it buys is that an id the console invented - or one
// that was valid when the dialog opened and has since left the company - is refused HERE with a
// sentence, rather than posted into the approval system and refused there with whatever Hiworks
// says about it.
//
// ## Where the document's own numbers come from
//
// Every PO is read THROUGH ITS ROW SCOPE before anything is built, exactly as the PO request mail
// does: a PO the caller cannot see ends the request with a 404, before the approver list is
// fetched and before anything is signed in to. The amounts and the vendor then come from those
// rows. The console supplies only the 품의 제목 and the 적요 / 비고 text; the title travels as a form
// parameter and the rest is escaped into the document.

import * as v from "valibot";
import {
  HiworksApprovalType,
  getCompanyDocumentApprovers,
  postCompanyDocumentForApproval,
  fetchHiworksAccountData,
  hiworksLogin,
  type HiworksDocumentApproverUser,
} from "./HiworksClient.js";
import { pgQuery } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, notFound, ok, runDb } from "../NeotmsResult.js";
import { PoGetOps, type PurchaseOrderRow } from "../purchase-orders/NeotmsPurchaseOrder.dbops.js";
import {
  buildExpenseDocumentHtml,
  expenseDate,
  wonAmount,
  type ExpenseDocumentRow,
} from "../purchase-orders/NeotmsPoExpenseDocument.js";
import { resolveHiworksCredentials } from "./NeotmsHiworksManager.js";
import {
  discardDocumentAttachments,
  resolveDocumentAttachments,
  uploadDocumentAttachments,
  uploadDeadlineFrom,
} from "./NeotmsDocumentAttachments.js";

/**
 * The 지출결의서 form, and the two document settings that go with it.
 *
 * Fixed rather than asked for on every submission (팀장님 2026-12-10). This feature raises exactly
 * one kind of document, so a retention period and a security level on the form would be two more
 * decisions per use with the same answer every time.
 */
export const EXPENSE_FORM_ID = 1779;
const YEARS_PRESERVED = 5;
const SECURITY_LEVEL = "S";

/** What the picker shows. A person, their department and their position. */
export type DocumentApproverView = {
  userId: string;
  userName: string;
  groupName: string;
  userPosition: string;
};

/** The roles the approval line can carry, as the console names them. */
export const APPROVAL_ROLES = ["approver", "consent", "financial", "cc"] as const;
export type ApprovalRole = (typeof APPROVAL_ROLES)[number];

const ROLE_TO_HIWORKS: Record<ApprovalRole, HiworksApprovalType> = {
  approver: HiworksApprovalType.APPROVAL_TYPE_APPROVER,
  consent: HiworksApprovalType.APPROVAL_TYPE_CONSENT,
  financial: HiworksApprovalType.APPROVAL_TYPE_FINANCIAL_CONSENT,
  cc: HiworksApprovalType.APPROVAL_TYPE_CC,
};

/**
 * The title as Hiworks will file it: one line, no runs of blank space.
 *
 * A pasted title arrives with the newlines and tabs of wherever it was copied from, and the
 * approval list renders it on one line regardless - so a title containing a newline is not a
 * two-line title, it is a title with a gap in the middle of it. Collapsed here rather than in the
 * console, because the console is not the only thing that can post to this endpoint.
 *
 * Nothing is escaped: the title travels as a form parameter, URL-encoded by the client, and reaches
 * the document as text rather than markup.
 */
export function documentTitle(title: string): string {
  return title.replace(/[\s\u0000-\u001f]+/g, " ").trim();
}

export const ExpenseDocumentSchema = v.object({
  /**
   * 품의 제목 — the document's own title, which is what the approval list shows (팀장님 2026-12-10).
   *
   * Required, because this is the only thing an approver sees before opening the document. The
   * console pre-fills it from the PO codes and lets the submitter rewrite it, so "required" costs
   * nothing in practice; what it buys is that no document reaches an approval queue untitled.
   */
  title: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(150)),
  /**
   * The POs this document covers, in the order the console listed them - which is the order the
   * rows appear in. One document may cover several POs (팀장님 2026-12-10).
   */
  poIds: v.pipe(v.array(v.pipe(v.string(), v.minLength(1), v.maxLength(40))), v.minLength(1), v.maxLength(50)),
  /**
   * The free text, per PO. 적요 is typed by the submitter and 비고 starts as the PO code.
   *
   * Keyed by PO rather than positional, so a row the console reordered cannot pick up another PO's
   * description - which would be a wrong line in a financial document and would look deliberate.
   */
  lines: v.pipe(
    v.array(
      v.object({
        poId: v.pipe(v.string(), v.minLength(1), v.maxLength(40)),
        summary: v.optional(v.pipe(v.string(), v.maxLength(300)), ""),
        remark: v.optional(v.pipe(v.string(), v.maxLength(200)), ""),
      }),
    ),
    v.maxLength(50),
  ),
  /**
   * 첨부파일 — the tokens of files already uploaded to S3 (팀장님 2026-12-16).
   *
   * Tokens rather than keys or URLs, which is the same decision the PO request mail made: WHICH
   * file a document may carry is the server's to decide, and the server only believes rows it
   * wrote itself. The console never names an object key.
   *
   * The cap is `MAX_DOCUMENT_ATTACHMENTS`, repeated here as a literal because a valibot pipe
   * cannot take a value from another module without making this schema's shape depend on an import
   * order; `resolveDocumentAttachments` checks the same bound and is what actually enforces it.
   */
  attachmentTokens: v.optional(
    v.pipe(v.array(v.pipe(v.string(), v.minLength(1), v.maxLength(200))), v.maxLength(5)),
    [],
  ),
  /** The approval line, in order. Ids are re-checked against the company list - see the header. */
  approvers: v.pipe(
    v.array(
      v.object({
        userId: v.pipe(v.string(), v.minLength(1), v.maxLength(40)),
        role: v.picklist(APPROVAL_ROLES),
      }),
    ),
    v.minLength(1),
    v.maxLength(20),
  ),
});

export type ExpenseDocumentInput = v.InferOutput<typeof ExpenseDocumentSchema>;

/**
 * Sign in with the caller's stored credentials.
 *
 * A copy of the mailbox module's helper rather than a shared one, because the message differs: this
 * feature is 품의 올리기 and telling somebody to go and save their account is only useful if it says
 * which screen they were on.
 */
async function signIn(
  caller: NeotmsCaller,
): Promise<{ ok: true; session: { sessionId: string; officeId: string } } | { ok: false; response: ResponseData<string> }> {
  const credentials = await resolveHiworksCredentials(caller, {});
  if (!credentials.ok) {
    return {
      ok: false,
      response: badRequest(
        "품의를 올리려면 내 정보에 Hiworks 계정을 저장해야 합니다. 저장하지 않은 계정으로는 결재를 올릴 수 없습니다.",
      ),
    };
  }
  const signedIn = await hiworksLogin(credentials.credentials.id, credentials.credentials.password);
  if (!signedIn.result) {
    console.error(
      `[hiworks] approval sign-in failed for staff ${caller.staffId} (status ${String(signedIn.status)}).`,
    );
    return {
      ok: false,
      response: { status: 502, body: "Hiworks 로그인에 실패했습니다. 내 정보에 저장된 계정을 확인해 주세요." },
    };
  }
  return { ok: true, session: signedIn.result };
}

/** Everyone who can be put on an approval line - effectively the company's full-time staff. */
export async function listDocumentApprovers(
  caller: NeotmsCaller,
): Promise<ResponseData<{ items: DocumentApproverView[] } | string>> {
  return runDb("list the company's document approvers", async () => {
    const session = await signIn(caller);
    if (!session.ok) return session.response;

    const approvers = await getCompanyDocumentApprovers(session.session);
    if (!approvers.result) {
      console.error(
        `[hiworks] approver list failed for staff ${caller.staffId} (status ${String(approvers.status)}).`,
      );
      return { status: 502, body: "결재자 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요." };
    }

    /*
     * `groupNodeId` and `userAccountId` are deliberately NOT sent to the console. They are the
     * identifiers the submission posts with, and the console has no use for them: it sends back a
     * `userId` and this module looks the rest up again. Fewer internal ids in a browser is also
     * fewer ways for a stale dialog to post something that no longer exists.
     */
    return ok({
      items: approvers.result.map((user) => ({
        userId: user.userId,
        userName: user.userName,
        groupName: user.groupName,
        userPosition: user.userPosition,
      })),
    });
  });
}

/** What the console is told once the document is raised. */
export type ExpenseDocumentPosted = {
  documentNo: number;
  poCodes: string[];
  total: string;
};

/** Raise a 지출결의서 covering the given purchase orders. */
export async function submitPoExpenseDocument(
  caller: NeotmsCaller,
  input: ExpenseDocumentInput,
): Promise<ResponseData<ExpenseDocumentPosted | string>> {
  /*
   * Row scope FIRST, before the approver list and before the sign-in. A PO the caller cannot see
   * ends the request with a 404 - the same ordering the PO request mail uses, and for the same
   * reason: doing it later would tell somebody guessing at PO ids that their Hiworks account works.
   */
  /*
   * The clock starts HERE, not where the uploads do. Everything between this line and the uploads -
   * the PO reads, the Hiworks sign-in, the approver list, the account lookup - spends the same 29
   * seconds the gateway allows, so a deadline measured from the uploads would be measuring the
   * wrong thing. See `uploadDeadlineFrom`.
   */
  const startedAt = Date.now();
  const ids = [...new Set(input.poIds)];
  const rows: PurchaseOrderRow[] = [];
  for (const id of ids) {
    const po = await runDb("read purchase order for the expense document", async () => {
      const row = (await pgQuery(PoGetOps(caller, id))).data;
      return row ? ok(row) : notFound("purchase order");
    });
    if (po.status !== 200) return po as ResponseData<string>;
    rows.push(po.body as PurchaseOrderRow);
  }

  /*
   * The attachments are resolved BEFORE the sign-in, although they are uploaded long after it.
   *
   * Everything this step does is a DynamoDB read and an S3 HeadObject - cheap, and all of it is
   * reason to refuse. Doing it here means a stale token, a file that never finished uploading or
   * one that belongs to another PO ends the request without having signed in to somebody's
   * groupware account, which is the same ordering the row-scope check above is written for.
   */
  const resolved = await resolveDocumentAttachments(new Set(ids), input.attachmentTokens);
  if ("error" in resolved) return badRequest(resolved.error);

  const session = await signIn(caller);
  if (!session.ok) return session.response;

  const approverList = await getCompanyDocumentApprovers(session.session);
  if (!approverList.result) {
    return { status: 502, body: "결재자 목록을 확인하지 못해 품의를 올리지 못했습니다." };
  }
  const byId = new Map(approverList.result.map((user) => [user.userId, user]));

  const approvers: { user: HiworksDocumentApproverUser; approvalType: HiworksApprovalType }[] = [];
  for (const chosen of input.approvers) {
    const user = byId.get(chosen.userId);
    if (!user) {
      /*
       * Chosen when the dialog opened and gone now, or never real. Either way the document must not
       * go out with a line that is missing a person - an approval line with a hole in it is routed
       * to nobody and sits there looking submitted.
       */
      return badRequest("결재선에 더 이상 존재하지 않는 사용자가 있습니다. 결재자 목록을 새로 불러와 주세요.");
    }
    approvers.push({ user, approvalType: ROLE_TO_HIWORKS[chosen.role] });
  }

  /*
   * The submitter's own department node, which the document is raised FROM.
   *
   * Taken from the signed-in session rather than from `caller`: the NEOTMS staff row knows nothing
   * about Hiworks's org tree, and the account that is signing in is by definition the one the
   * document comes from. Matching on the account id is what links the two.
   */
  const account = await fetchHiworksAccountData(session.session);
  const me = account.result ? approverList.result.find((u) => u.userAccountId === account.result?.accountId) : undefined;
  if (!me) {
    console.error(
      `[hiworks] could not place staff ${caller.staffId} in the company's approver tree; ` +
        `the document has no originating department.`,
    );
    return {
      status: 502,
      body: "결재 조직도에서 본인 부서를 찾지 못했습니다. 관리자에게 알려 주세요.",
    };
  }

  const noteOf = new Map(input.lines.map((line) => [line.poId, line]));
  const documentRows: ExpenseDocumentRow[] = rows.map((row) => {
    const { month, day } = expenseDate(row.poMoneyDay, row.poEday);
    const line = noteOf.get(row.id);
    return {
      month,
      day,
      vendor: row.poTranName ?? "",
      summary: line?.summary ?? "",
      amount: wonAmount(row.poPriceKrw),
      /* 비고 starts as the PO code so finance can trace the line, and the submitter may edit it. */
      remark: line?.remark ?? row.poCode,
    };
  });

  /*
   * The uploads run last, once everything that could refuse the document has passed. Each one is
   * registered against the same department, retention, security level and approval line the post
   * carries - Hiworks ties a staged file to the document it was staged for.
   */
  const uploaded = await uploadDocumentAttachments(
    session.session,
    {
      senderNodeId: Number(me.groupNodeId),
      yearsPreserved: YEARS_PRESERVED,
      securityLevel: SECURITY_LEVEL,
      approvers,
      deadline: uploadDeadlineFrom(startedAt),
    },
    resolved.attachments,
  );
  if ("error" in uploaded) return { status: 502, body: uploaded.error };

  const html = buildExpenseDocumentHtml(documentRows);
  const posted = await postCompanyDocumentForApproval(
    session.session,
    documentTitle(input.title),
    EXPENSE_FORM_ID,
    Number(me.groupNodeId),
    YEARS_PRESERVED,
    SECURITY_LEVEL,
    approvers,
    html,
    uploaded.files,
  );
  if (!posted.result) {
    console.error(
      `[hiworks] the expense document was refused for staff ${caller.staffId} ` +
        `(status ${String(posted.status)}, ${String(rows.length)} PO(s)).`,
    );
    return { status: 502, body: "Hiworks 가 품의 등록을 거절했습니다. 결재선을 확인하고 다시 시도해 주세요." };
  }

  console.info(
    `[hiworks] staff ${caller.staffId} raised expense document ${String(posted.result)} ` +
      `covering ${String(rows.length)} PO(s) with ${String(uploaded.files.length)} attachment(s).`,
  );
  /* The files live in Hiworks now; this staging copy is finished. Never throws - see the helper. */
  await discardDocumentAttachments(resolved.attachments);
  return ok({
    documentNo: posted.result,
    poCodes: rows.map((row) => row.poCode),
    total: documentRows
      .reduce((sum, row) => sum + Number(row.amount.replace(/,/g, "") || 0), 0)
      .toLocaleString("ko-KR"),
  });
}
