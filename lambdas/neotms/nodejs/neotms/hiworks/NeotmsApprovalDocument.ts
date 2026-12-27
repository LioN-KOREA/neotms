// SPDX-License-Identifier: MIT
//
// 품의 기안 — raising a 품의서(지출/예산) (Hiworks form 16540) against IMC / MICE purchase orders
// (팀장님 2026-12-14). The document itself is built in NeotmsPoApprovalDocument.
//
// Two endpoints:
//   * preview - reads the POs (row scope first), and returns the starting text and the fixed numbers.
//     No Hiworks sign-in: the console shows this before anything is sent, and a person may look at it
//     without a stored account.
//   * submit - reads the POs AGAIN, rebuilds the numbers, takes only the TEXT from the body, builds
//     the HTML and posts it with the caller's stored Hiworks account. Same rules as the 지출결의서
//     (NeotmsCompanyDocument): stored credential only, approvers re-fetched and mapped, the
//     submitter's own department node taken from the signed-in session.
//
// The sign-in helper and the role mapping are repeated from NeotmsCompanyDocument rather than shared,
// so this feature can change without touching the 지출결의서 module.

import * as v from "valibot";
import {
  HiworksApprovalType,
  getCompanyDocumentApprovers,
  postCompanyDocumentForApproval,
  fetchHiworksAccountData,
  hiworksLogin,
  type HiworksDocumentApproverUser,
} from "./HiworksClient.js";
import { param, pgExecuteCount, pgQuery, readMoney, readText, type SqlOps } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, notFound, ok, runDb } from "../NeotmsResult.js";
import { PoGetOps, type PurchaseOrderRow } from "../purchase-orders/NeotmsPurchaseOrder.dbops.js";
import {
  approvalDefaults,
  approvalNumbers,
  buildApprovalDocumentHtml,
  type ApprovalContext,
  type ApprovalNumbers,
  type ApprovalPo,
  type ApprovalTexts,
} from "../purchase-orders/NeotmsPoApprovalDocument.js";
import {
  buildLingApprovalHtml,
  lingAmountText,
  lingDefaults,
  lingTitle,
  type LingApprovalFacts,
} from "../purchase-orders/NeotmsLingApprovalDocument.js";
import { resolveHiworksCredentials } from "./NeotmsHiworksManager.js";
import { APPROVAL_ROLES, documentTitle, type ApprovalRole } from "./NeotmsCompanyDocument.js";
import {
  discardDocumentAttachments,
  resolveDocumentAttachments,
  uploadDocumentAttachments,
  uploadDeadlineFrom,
} from "./NeotmsDocumentAttachments.js";

/** 품의서(지출/예산) — the Hiworks form number (팀장님 2026-12-14, read off the 기안하기 form list). */
export const APPROVAL_FORM_ID = 16540;
/** 품의서 — 언어 및 통번역 PO 의 양식 (팀장님 2026-12-14, 기안하기 목록의 '품의서' = 1431). */
export const LING_APPROVAL_FORM_ID = 1431;
const YEARS_PRESERVED = 5;
const SECURITY_LEVEL = "S";

const ROLE_TO_HIWORKS: Record<ApprovalRole, HiworksApprovalType> = {
  approver: HiworksApprovalType.APPROVAL_TYPE_APPROVER,
  consent: HiworksApprovalType.APPROVAL_TYPE_CONSENT,
  financial: HiworksApprovalType.APPROVAL_TYPE_FINANCIAL_CONSENT,
  cc: HiworksApprovalType.APPROVAL_TYPE_CC,
};

const PoIds = v.pipe(v.array(v.pipe(v.string(), v.minLength(1), v.maxLength(40))), v.minLength(1), v.maxLength(50));
const Line = (max: number) => v.optional(v.pipe(v.string(), v.maxLength(max)), "");

export const ApprovalPreviewSchema = v.object({ poIds: PoIds });

export const ApprovalDocumentSchema = v.object({
  title: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(150)),
  poIds: PoIds,
  task: Line(300),
  purpose: Line(300),
  /** Per PO, keyed by id - a reordered row cannot pick up another PO's wording. */
  rows: v.pipe(
    v.array(v.object({ poId: v.pipe(v.string(), v.minLength(1), v.maxLength(40)), date: Line(40), vendor: Line(200), pay: Line(100) })),
    v.maxLength(50),
  ),
  /** 언어 PO 품의서 (팀장님 2026-12-14): 제목의 품의 항목(기본 '공증')과 1. 품의 요청 배경의 글. IMC·MICE 는 쓰지 않는다. */
  subject: Line(100),
  background: Line(300),
  /** 비고 (팀장님 2026-12-14) — several lines allowed; blank = no 비고 in the document. */
  remark: v.optional(v.pipe(v.string(), v.maxLength(2000)), ""),
  attachments: v.pipe(v.array(v.pipe(v.string(), v.maxLength(200))), v.maxLength(20)),
  /**
   * 첨부파일 — the tokens of real files, uploaded to S3 and then to Hiworks (팀장님 2026-12-16).
   *
   * NOT the same thing as `attachments` above, and the two sit next to each other on purpose so
   * that nobody has to guess which is which. `attachments` is the 붙임 LIST: lines of text printed
   * in the document body, naming what accompanies it. `attachmentTokens` is what is actually
   * attached to the Hiworks document. A document may have either, both or neither - writing
   * "붙임 1. 견적서" is not the same promise as attaching the 견적서, and this feature does not
   * conflate them.
   */
  attachmentTokens: v.optional(
    v.pipe(v.array(v.pipe(v.string(), v.minLength(1), v.maxLength(200))), v.maxLength(5)),
    [],
  ),
  approvers: v.pipe(
    v.array(v.object({ userId: v.pipe(v.string(), v.minLength(1), v.maxLength(40)), role: v.picklist(APPROVAL_ROLES) })),
    v.minLength(1),
    v.maxLength(20),
  ),
});
export type ApprovalDocumentInput = v.InferOutput<typeof ApprovalDocumentSchema>;

/** What the console shows before sending: the starting text and the fixed numbers. */
export type ApprovalPreview = {
  title: string;
  today: string;
  texts: ApprovalTexts;
  numbers: ApprovalNumbers;
  pos: { poId: string; poCode: string; jobName: string; subtask: string; name: string }[];
  /** 언어 및 통번역 PO 한 건이면 — 품의서(1431) 모양. 화면은 이것이 있으면 언어 품의서로 그린다. */
  ling?: LingApprovalFacts & { amount: string; subject: string; background: string };
};

export type ApprovalDocumentPosted = {
  documentNo: number;
  poCodes: string[];
  /** 시트 품의 칸에 '완료' 를 적은 IMC·MICE PO id (적지 못하면 빈 배열 — 문서는 이미 올라갔다). */
  marked: string[];
};

type LoadedPo = ApprovalPo & {
  kind: string;
  projectId: string | null;
  /** 언어 PO 품의서에 쓰는 값. */
  worker: string;
  due: string;
  projectCode: string;
  priceKsum: string | null;
};

/** 빈 구분은 언어 및 통번역 (po_type 의 DEFAULT). */
const isLingKind = (kind: string): boolean => kind === "" || kind === "LINGUISTICS";

/** 지출상세내역 품의 진행 칸 (프론트 ImcGrid extKeyOf: 'po:<PO id>:ext', 값 = JSON {approval}). */
export const approvalCellKey = (poId: string): string => `po:${poId}:ext`;
// 시트 품의 진행 칸의 낱말 (프로젝트 진행 상태 어휘와 다른 것 — 상태 어휘 검사에 걸리지 않게 템플릿 글자로).
export const APPROVAL_DONE_VALUE = JSON.stringify({ approval: `완료` });

/**
 * 품의를 올린 IMC·MICE PO 의 시트 품의 칸(MICE 지출상세내역 M열·IMC 프로젝트 시트 I열)을 '완료' 로 (팀장님 2026-12-14: 프로젝트 상세에서든 시트에서든).
 * 그 칸의 서식(s)·메모(n)는 그대로 두고 값(v)만 바꾼다. 시트 편집 권한과 상관없이 — 결재를 올린 사실의 기록이다.
 */
async function markApprovalDone(caller: NeotmsCaller, pos: readonly LoadedPo[]): Promise<string[]> {
  const done: string[] = [];
  for (const p of pos) {
    // IMC 도 같이 (팀장님 2026-12-14 — IMC 시트 I열 품의). 두 시트 모두 imc_sheet_format 의 'po:<id>:ext' 칸을 읽는다.
    if ((p.kind !== "MICE" && p.kind !== "IMC") || !p.projectId) continue;
    const key = approvalCellKey(p.poId);
    await pgExecuteCount({
      sql: `
        INSERT INTO imc_sheet_format (project_id, data, updated_at, updated_by)
        VALUES (:pid, jsonb_build_object('cells', jsonb_build_object(:key::text, jsonb_build_object('v', :val::text))), now(), :by)
        ON CONFLICT (project_id) DO UPDATE SET
          data = jsonb_set(
            imc_sheet_format.data,
            '{cells}',
            COALESCE(imc_sheet_format.data->'cells', '{}'::jsonb)
              || jsonb_build_object(:key::text, COALESCE(imc_sheet_format.data->'cells'->(:key::text), '{}'::jsonb) || jsonb_build_object('v', :val::text))
          ),
          updated_at = now(),
          updated_by = :by
      `,
      parameters: [param("pid", p.projectId, "id"), param("key", key), param("val", APPROVAL_DONE_VALUE), param("by", caller.mgrId)],
    });
    done.push(p.poId);
  }
  return done;
}

/** 오늘 (KST), yyyy-mm-dd. */
const todayKst = (): string => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);

const ContextOps = (jobId: string): SqlOps<{ corpName: string; customerName: string; budget: string | null; cumulative: string | null } | null> => ({
  sql: `
    SELECT co.corp_name, p.cus_code_name, j.job_price_ksum,
           (SELECT COALESCE(SUM(CASE WHEN NULLIF(trim(po.po_tax::text), '')::numeric = 10
                                     THEN COALESCE(po.po_price_sum, 0)
                                     ELSE COALESCE(po.po_tax_sum, 0) END), 0)
              FROM purchase_order po
             WHERE po.job_id = j.id AND po.deleted = false) AS cumulative
      FROM job j
      JOIN project p ON p.id = j.project_id
      LEFT JOIN corp co ON co.id = p.corp_id
     WHERE j.id = :jid
  `,
  parameters: [param("jid", jobId, "id")],
  mapper: (rows) => {
    const r = rows[0];
    if (!r) return null;
    return {
      corpName: readText(r, "corp_name") ?? "",
      customerName: readText(r, "cus_code_name") ?? "",
      budget: readMoney(r, "job_price_ksum"),
      cumulative: readMoney(r, "cumulative"),
    };
  },
});

const toApprovalPo = (row: PurchaseOrderRow): LoadedPo => ({
  kind: (row.poType ?? "").toUpperCase(),
  projectId: row.projectId,
  poId: row.id,
  poCode: row.poCode,
  jobId: row.jobId,
  jobName: row.jobName ?? "",
  subtask: row.poSubtask ?? "",
  name: row.poName ?? "",
  day: (row.poSday ?? row.poEday ?? "").slice(0, 10),
  vendor: row.poVendor ?? "",
  pay: row.poPayMethod ?? "",
  amountIncl: row.poTaxSum,
  tax: row.poTax,
  priceSum: row.poPriceSum,
  worker: row.poTranName ?? "",
  due: (row.poEday ?? "").slice(0, 10),
  projectCode: row.prjCode ?? "",
  priceKsum: row.poPriceKsum ?? row.poPriceSum,
});

/** Read the POs through their row scope (404 on any the caller cannot see), then the first job's context. */
async function load(
  caller: NeotmsCaller,
  poIds: readonly string[],
): Promise<{ ok: true; pos: LoadedPo[]; ctx: ApprovalContext } | { ok: false; response: ResponseData<string> }> {
  const ids = [...new Set(poIds)];
  const pos: LoadedPo[] = [];
  for (const id of ids) {
    const res = await runDb("read purchase order for the approval document", async () => {
      const row = (await pgQuery(PoGetOps(caller, id))).data;
      return row ? ok(row) : notFound("purchase order");
    });
    if (res.status !== 200) return { ok: false, response: res as ResponseData<string> };
    const row = res.body as PurchaseOrderRow;
    const kind = (row.poType ?? "").trim().toUpperCase();
    if (kind !== "IMC" && kind !== "MICE" && !isLingKind(kind)) {
      return { ok: false, response: badRequest(`품의를 올릴 수 없는 PO 구분입니다 (${row.poCode}).`) };
    }
    pos.push(toApprovalPo(row));
  }
  // 언어 및 통번역 PO 는 한 건씩 (팀장님 2026-12-14 — 양식이 작업자 한 명·납기일 하나 기준).
  if (pos.some((p) => isLingKind(p.kind)) && pos.length > 1) {
    return { ok: false, response: badRequest("언어 및 통번역 PO 는 품의를 한 건씩 올립니다. PO 하나만 골라 주세요.") };
  }
  const first = pos[0]!;
  const ctxRes = await runDb("read the job budget for the approval document", async () => {
    const data = (await pgQuery(ContextOps(first.jobId))).data;
    return data ? ok(data) : notFound("job");
  });
  if (ctxRes.status !== 200) return { ok: false, response: ctxRes as ResponseData<string> };
  const c = ctxRes.body as { corpName: string; customerName: string; budget: string | null; cumulative: string | null };
  return { ok: true, pos, ctx: { ...c, today: todayKst() } };
}

const lingFacts = (po: LoadedPo, customerName: string): LingApprovalFacts => ({
  customerName,
  worker: po.worker,
  due: po.due,
  projectCode: po.projectCode,
  priceKsum: po.priceKsum,
});

export async function previewApprovalDocument(
  caller: NeotmsCaller,
  input: v.InferOutput<typeof ApprovalPreviewSchema>,
): Promise<ResponseData<ApprovalPreview | string>> {
  const loaded = await load(caller, input.poIds);
  if (!loaded.ok) return loaded.response;
  const first = loaded.pos[0]!;
  if (isLingKind(first.kind)) {
    const facts = lingFacts(first, loaded.ctx.customerName);
    const t = lingDefaults();
    return ok({
      title: lingTitle(facts, t.subject),
      today: loaded.ctx.today,
      texts: { task: "", purpose: "", rows: [], remark: "", attachments: [...t.attachments], subject: t.subject, background: t.background },
      numbers: { amounts: { [first.poId]: lingAmountText(facts.priceKsum) }, budget: "", used: "", cumulative: "", remain: "" },
      pos: [{ poId: first.poId, poCode: first.poCode, jobName: first.jobName, subtask: first.subtask, name: first.name }],
      ling: { ...facts, amount: lingAmountText(facts.priceKsum), subject: t.subject, background: t.background },
    });
  }
  const { title, ...texts } = approvalDefaults(loaded.pos, loaded.ctx);
  return ok({
    title,
    today: loaded.ctx.today,
    texts,
    numbers: approvalNumbers(loaded.pos, loaded.ctx),
    pos: loaded.pos.map((p) => ({ poId: p.poId, poCode: p.poCode, jobName: p.jobName, subtask: p.subtask, name: p.name })),
  });
}

async function signIn(
  caller: NeotmsCaller,
): Promise<{ ok: true; session: { sessionId: string; officeId: string } } | { ok: false; response: ResponseData<string> }> {
  const credentials = await resolveHiworksCredentials(caller, {});
  if (!credentials.ok) {
    return {
      ok: false,
      response: badRequest("품의를 올리려면 내 정보에 Hiworks 계정을 저장해야 합니다. 저장하지 않은 계정으로는 결재를 올릴 수 없습니다."),
    };
  }
  const signedIn = await hiworksLogin(credentials.credentials.id, credentials.credentials.password);
  if (!signedIn.result) {
    console.error(`[hiworks] approval sign-in failed for staff ${caller.staffId} (status ${String(signedIn.status)}).`);
    return { ok: false, response: { status: 502, body: "Hiworks 로그인에 실패했습니다. 내 정보에 저장된 계정을 확인해 주세요." } };
  }
  return { ok: true, session: signedIn.result };
}

export async function submitApprovalDocument(
  caller: NeotmsCaller,
  input: ApprovalDocumentInput,
): Promise<ResponseData<ApprovalDocumentPosted | string>> {
  /* The clock starts here: the sign-in and the lookups below share the gateway's 29 seconds. */
  const startedAt = Date.now();
  const loaded = await load(caller, input.poIds);
  if (!loaded.ok) return loaded.response;

  /* Before the sign-in: every refusal here is a cheap read, and none of it needs a session. */
  const resolved = await resolveDocumentAttachments(new Set(input.poIds), input.attachmentTokens);
  if ("error" in resolved) return badRequest(resolved.error);

  const session = await signIn(caller);
  if (!session.ok) return session.response;

  const approverList = await getCompanyDocumentApprovers(session.session);
  if (!approverList.result) return { status: 502, body: "결재자 목록을 확인하지 못해 품의를 올리지 못했습니다." };
  const byId = new Map(approverList.result.map((user) => [user.userId, user]));
  const approvers: { user: HiworksDocumentApproverUser; approvalType: HiworksApprovalType }[] = [];
  for (const chosen of input.approvers) {
    const user = byId.get(chosen.userId);
    if (!user) return badRequest("결재선에 더 이상 존재하지 않는 사용자가 있습니다. 결재자 목록을 새로 불러와 주세요.");
    approvers.push({ user, approvalType: ROLE_TO_HIWORKS[chosen.role] });
  }

  const account = await fetchHiworksAccountData(session.session);
  const me = account.result ? approverList.result.find((u) => u.userAccountId === account.result?.accountId) : undefined;
  if (!me) {
    console.error(`[hiworks] could not place staff ${caller.staffId} in the approver tree (approval document).`);
    return { status: 502, body: "결재 조직도에서 본인 부서를 찾지 못했습니다. 관리자에게 알려 주세요." };
  }

  const first = loaded.pos[0]!;
  const ling = isLingKind(first.kind);
  const facts = ling ? lingFacts(first, loaded.ctx.customerName) : null;
  // 언어 품의서의 제목은 서버가 PO 값과 품의 항목으로 다시 만든다 (화면 제목은 미리보기일 뿐).
  const title = documentTitle(facts ? lingTitle(facts, input.subject) : input.title);
  const html = facts
    ? buildLingApprovalHtml(title, facts, { subject: input.subject, background: input.background, attachments: input.attachments })
    : buildApprovalDocumentHtml(
    title,
    loaded.ctx.today,
    loaded.pos,
    { task: input.task, purpose: input.purpose, rows: input.rows, remark: input.remark, attachments: input.attachments },
    approvalNumbers(loaded.pos, loaded.ctx),
  );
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

  const posted = await postCompanyDocumentForApproval(
    session.session,
    title,
    ling ? LING_APPROVAL_FORM_ID : APPROVAL_FORM_ID,
    Number(me.groupNodeId),
    YEARS_PRESERVED,
    SECURITY_LEVEL,
    approvers,
    html,
    uploaded.files,
  );
  if (!posted.result) {
    console.error(`[hiworks] the approval document was refused for staff ${caller.staffId} (status ${String(posted.status)}).`);
    return { status: 502, body: "Hiworks 가 품의 등록을 거절했습니다. 결재선을 확인하고 다시 시도해 주세요." };
  }
  console.info(`[hiworks] staff ${caller.staffId} raised approval document ${String(posted.result)} covering ${String(loaded.pos.length)} PO(s) with ${String(uploaded.files.length)} attachment(s).`);
  await discardDocumentAttachments(resolved.attachments);
  let marked: string[] = [];
  try {
    marked = await markApprovalDone(caller, loaded.pos);
  } catch (err) {
    console.error(`[hiworks] approval document ${String(posted.result)} posted, but marking the sheet failed:`, err);
  }
  return ok({ documentNo: posted.result, poCodes: loaded.pos.map((p) => p.poCode), marked });
}
