// SPDX-License-Identifier: MIT
//
// 청구 요청 (팀장님 2026-12-04, db/027_billing_request.sql).
//
// 영업담당이 프로젝트 상세(또는 영업 시트 청구 칸)의 [청구] 로 경영지원부에 발행·정산을 요청한다.
//   * 요청할 수 있는 사람: 영업담당 역할(SALES_MGR) 과 시스템관리자 (역할 또는 슈퍼유저 속성).
//   * 목록·처리: 경영지원부 소속(HR_MANAGEMENT 속성) 과 시스템관리자 — 결제 > 청구요청.
//   * 요청하면 경영지원부 사람들에게 앱 알림, 그리고 (고르면) 요청한 사람의 하이웍스 계정으로 메일.
//   * 처리 단계:  요청 → [발행 완료] → 발행 → [입금 확인] → 입금     카드결제: 요청 → [결제 완료] → 입금
//                요청 → [반려] → 반려 (요청한 사람에게 알림)          [되돌리기] 로 한 단계 뒤로.
//     발행·입금은 프로젝트 청구·정산 탭의 줄(project_billing, request_id)로 남는다 — 청구상태·정산상태가 거기서 나온다.
//   * 금액은 공급가(원화). 청구할 수 있는 금액 = 매출액 − 선결제 소진액 − 이미 한 요청(반려 제외).

import * as v from "valibot";
import { param, pgExecute, pgQuery, pgTransaction, readBool, readId, readMoney, readText, type SqlOps, type SqlRow } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import {
  NEOTMS_PERMISSION_BILLING_REQUEST_READ,
  NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS,
  NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST,
  NEOTMS_PERMISSION_SETTLEMENT_READ,
  NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT,
  NEOTMS_USER_ATTRIBUTE_SUPERUSER,
} from "../../../../common/layers/nodejs/auth/NeotmsAuthorities.js";
import type { RequestData, ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { badRequest, notFound, ok, runDb } from "../NeotmsResult.js";
import type { WriteContext } from "../NeotmsWrite.js";
import { DateSchema, MoneySchema } from "../neotms.schemas.js";
import { hiworksLogin, hiworksSendEmail, type HiworksAttachmentSource } from "../hiworks/HiworksClient.js";
import { openS3ObjectStream } from "../../../../common/layers/nodejs/utils/NeotmsS3Objects.js";
import { resolveHiworksCredentials } from "../hiworks/NeotmsHiworksManager.js";
import { NeotmsEnv } from "../../../../common/layers/nodejs/env/NeotmsEnv.js";

export const REQUEST_METHODS = ["세금계산서", "나라빌", "현금영수증", "카드결제"] as const;
export const REQUEST_STATES = ["요청", "발행", "입금", "반려"] as const;
const SYSADMIN_ROLE = "NEOTMS_SYSADMIN";

type Who = Pick<NeotmsCaller, "roleCode" | "attributes" | "isSuperuser"> & Partial<Pick<NeotmsCaller, "permissions">>;
export const isAdmin = (who: Who): boolean =>
  who.roleCode === SYSADMIN_ROLE || who.isSuperuser || who.attributes.has(NEOTMS_USER_ATTRIBUTE_SUPERUSER);
/** [청구 요청] 버튼 — 업무 > 프로젝트 세부 권한 '청구 요청'과 시스템관리자 (팀장님 2026-12-17, db/050 — 예전: 영업담당·L10N 역할). */
export const mayRequestBilling = (who: Who): boolean => isAdmin(who) || (who.permissions?.has(NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST) ?? false);
/** 인보이스 확인·제출의 지급 처리 — 세부 권한 '제출된 인보이스 처리'와 시스템관리자 (팀장님 2026-12-17, db/050 — 예전: 경영지원부 속성). */
export const mayProcessBilling = (who: Who): boolean => isAdmin(who) || (who.permissions?.has(NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS) ?? false);
/**
 * 결제 > 청구 요청 화면·처리, 결제 > 정산 확인 화면·일괄 등록 — 역할 권한으로 (팀장님 2026-12-10, db/039).
 * 예전에는 경영지원부 속성(mayProcessBilling)이었다. db/039 가 그 사람들의 역할에 권한을 미리 넣었다.
 * (인보이스 확인·제출의 경영지원부 칸은 여전히 mayProcessBilling.)
 */
export const mayHandleBillingRequests = (who: NeotmsCaller): boolean => isAdmin(who) || who.permissions.has(NEOTMS_PERMISSION_BILLING_REQUEST_READ);
export const mayHandleSettlements = (who: NeotmsCaller): boolean => isAdmin(who) || who.permissions.has(NEOTMS_PERMISSION_SETTLEMENT_READ);

const FORBIDDEN_REQUEST: ResponseData<string> = { status: 403, body: "청구 요청 권한이 없습니다. 시스템관리자에게 역할 관리에서 업무 > 프로젝트 > 청구 요청 권한을 받아 주세요." };

const FORBIDDEN_PROCESS: ResponseData<string> = { status: 403, body: "청구 요청 권한이 없습니다. 시스템관리자에게 역할 관리에서 권한을 받아 주세요." };

const MailList = (max: number) =>
  v.pipe(v.array(v.pipe(v.string(), v.trim(), v.email("메일 주소가 올바르지 않습니다."), v.maxLength(300))), v.maxLength(max));
const optText = (max: number) => v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(max))));

export const BillingRequestCreateSchema = v.object({
  method: v.picklist(REQUEST_METHODS),
  amount: MoneySchema,
  dueDay: v.optional(v.nullable(DateSchema)),
  memo: optText(2000),
  /** 하이웍스 메일도 보낼지 (기본 보냄). */
  sendMail: v.optional(v.boolean()),
  hiworksId: v.optional(v.string()),
  hiworksPassword: v.optional(v.string()),
  /** 화면에서 만든(미리보기에서 고친) 메일 제목·본문 — 있으면 그대로 보낸다 (팀장님 2026-12-07). */
  mailSubject: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(500))),
  mailHtml: v.optional(v.pipe(v.string(), v.maxLength(500_000))),
  /** 받는 사람·참조·숨은 참조 (팀장님 2026-12-07, 창 기본 biz@lion-korea.com). 받는 사람이 비면 예전처럼 경영지원부 직원 메일. */
  recipients: v.optional(MailList(20), []),
  cc: v.optional(MailList(30), []),
  bcc: v.optional(MailList(30), []),
  /** 영세율 청구 (팀장님 2026-12-17, db/049) — 금액은 공급가로 저장하고 세액을 붙이지 않는다. */
  vatZero: v.optional(v.boolean()),
  /** 메일 첨부 (팀장님 2026-12-17) — billing/<프로젝트 id>/ 아래 S3 키만 받는다 (프로젝트 청구 업로드와 같은 길). */
  files: v.optional(v.pipe(v.array(v.object({ key: v.pipe(v.string(), v.startsWith("billing/"), v.maxLength(600)), name: v.pipe(v.string(), v.maxLength(300)) })), v.maxLength(10)), []),
});
export type BillingRequestCreate = v.InferOutput<typeof BillingRequestCreateSchema>;

export const BillingRequestActionSchema = v.variant("action", [
  v.object({ action: v.literal("issue"), day: DateSchema, issueNo: optText(200), note: optText(2000) }),
  v.object({ action: v.literal("card"), day: DateSchema, note: optText(2000) }),
  v.object({ action: v.literal("paid"), day: DateSchema, amount: MoneySchema, note: optText(2000) }),
  v.object({ action: v.literal("reject"), reason: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(2000)) }),
  v.object({ action: v.literal("undo") }),
  v.object({ action: v.literal("note"), note: optText(2000) }),
]);
export type BillingRequestAction = v.InferOutput<typeof BillingRequestActionSchema>;

export type BillingRequestRow = {
  id: string;
  state: string;
  method: string;
  amount: string;
  vat: string;
  /** 영세율 요청 — true 면 vat 는 0 (db/049). */
  vatZero: boolean;
  dueDay: string | null;
  memo: string | null;
  requestedName: string | null;
  requestedAt: string | null;
  issuedDay: string | null;
  issueNo: string | null;
  issuedBy: string | null;
  paidDay: string | null;
  paidAmount: string | null;
  paidBy: string | null;
  rejectReason: string | null;
  rejectedBy: string | null;
  note: string | null;
  projectId: string;
  prjCode: string | null;
  prjName: string | null;
  customerName: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactTel: string | null;
  salesName: string | null;
  pmName: string | null;
  billState: string | null;
  settleState: string | null;
  /** 프로젝트 전체 매출(공급가) — 일부 청구면 함께 보인다 (팀장님 2026-12-07). */
  salesTotal: string | null;
};

/* 부가세 = 청구액 × (그 프로젝트 작업 세액 합 / 공급가 합). 작업이 없으면 10%. 원 단위 반올림. */
const ROW_SQL = `
  SELECT r.id, r.state, r.method, r.amount,
         CASE WHEN r.vat_zero THEN 0 ELSE ROUND(r.amount * COALESCE(neotms_project_sales_vat(p.id) / NULLIF(neotms_project_sales_total(p.id), 0), 0.1)) END AS vat, r.vat_zero,
         to_char(r.due_day, 'YYYY-MM-DD') AS due_day, r.memo, r.requested_name,
         to_char(r.requested_at AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI') AS requested_at,
         to_char(r.issued_day, 'YYYY-MM-DD') AS issued_day, r.issue_no, r.issued_by,
         to_char(r.paid_day, 'YYYY-MM-DD') AS paid_day, r.paid_amount, r.paid_by,
         r.reject_reason, r.rejected_by, r.note,
         p.id AS project_id, p.prj_code, p.prj_name, p.cus_code_name,
         COALESCE(cc.cus_mgr_name, p.cus_mgr_name) AS contact_name, cc.cus_mgr_email AS contact_email,
         COALESCE(NULLIF(cc.cus_mgr_hphone, ''), cc.cus_mgr_phone) AS contact_tel,
         p.prj_mgr_name, p.prj_pm_name,
         neotms_project_bill_state(p.id) AS bill_state, neotms_project_settle_state(p.id) AS settle_state,
         neotms_project_sales_total(p.id) AS sales_total
    FROM billing_request r
    JOIN project p ON p.id = r.project_id
    LEFT JOIN customer_contact cc ON cc.id = p.customer_contact_id
   WHERE r.deleted = false`;

const toRow = (r: SqlRow): BillingRequestRow => ({
  id: readId(r, "id") ?? "",
  state: readText(r, "state") ?? "요청",
  method: readText(r, "method") ?? "",
  amount: readMoney(r, "amount") ?? "0",
  vat: readMoney(r, "vat") ?? "0",
  vatZero: readBool(r, "vat_zero") === true,
  dueDay: readText(r, "due_day"),
  memo: readText(r, "memo"),
  requestedName: readText(r, "requested_name"),
  requestedAt: readText(r, "requested_at"),
  issuedDay: readText(r, "issued_day"),
  issueNo: readText(r, "issue_no"),
  issuedBy: readText(r, "issued_by"),
  paidDay: readText(r, "paid_day"),
  paidAmount: readMoney(r, "paid_amount"),
  paidBy: readText(r, "paid_by"),
  rejectReason: readText(r, "reject_reason"),
  rejectedBy: readText(r, "rejected_by"),
  note: readText(r, "note"),
  projectId: readId(r, "project_id") ?? "",
  prjCode: readText(r, "prj_code"),
  prjName: readText(r, "prj_name"),
  customerName: readText(r, "cus_code_name"),
  contactName: readText(r, "contact_name"),
  contactEmail: readText(r, "contact_email"),
  contactTel: readText(r, "contact_tel"),
  salesName: readText(r, "prj_mgr_name"),
  pmName: readText(r, "prj_pm_name"),
  billState: readText(r, "bill_state"),
  settleState: readText(r, "settle_state"),
  salesTotal: readMoney(r, "sales_total"),
});

export type BillingRequestFilter = { states: string[]; from: string | null; to: string | null; method: string | null; q: string };

/** 주소의 조건 → 거르기. 이상한 값은 버린다. */
export function readRequestFilter(query: Record<string, string | undefined>): BillingRequestFilter {
  const day = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
  const states = (query["state"] ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter((x): x is string => (REQUEST_STATES as readonly string[]).includes(x));
  const method = query["method"] && (REQUEST_METHODS as readonly string[]).includes(query["method"]) ? query["method"] : null;
  return { states, from: day(query["from"]), to: day(query["to"]), method, q: (query["q"] ?? "").trim().slice(0, 100) };
}

export const BillingRequestListOps = (f: BillingRequestFilter): SqlOps<BillingRequestRow[]> => ({
  sql: `${ROW_SQL}
     AND (cardinality(:states::text[]) = 0 OR r.state = ANY(:states::text[]))
     AND (:from::date IS NULL OR (r.requested_at AT TIME ZONE 'Asia/Seoul')::date >= :from::date)
     AND (:to::date IS NULL OR (r.requested_at AT TIME ZONE 'Asia/Seoul')::date <= :to::date)
     AND (:method::text IS NULL OR r.method = :method::text)
     AND (:q = '' OR p.prj_code ILIKE '%' || :q || '%' OR p.prj_name ILIKE '%' || :q || '%'
          OR p.cus_code_name ILIKE '%' || :q || '%' OR r.requested_name ILIKE '%' || :q || '%')
   ORDER BY r.requested_at DESC, r.id DESC
   LIMIT 1000`,
  parameters: [
    param("states", f.states, "textArray"),
    param("from", f.from, "date"),
    param("to", f.to, "date"),
    param("method", f.method),
    param("q", f.q),
  ],
  mapper: (rows) => rows.map(toRow),
});

const RequestGetOps = (id: string): SqlOps<BillingRequestRow | null> => ({
  sql: `${ROW_SQL} AND r.id = :id`,
  parameters: [param("id", id, "id")],
  mapper: (rows) => (rows[0] ? toRow(rows[0]) : null),
});

/** 프로젝트 한 건의 요청 (청구·정산 탭). */
export const ProjectRequestsOps = (projectId: string): SqlOps<BillingRequestRow[]> => ({
  sql: `${ROW_SQL} AND r.project_id = :project_id ORDER BY r.requested_at, r.id`,
  parameters: [param("project_id", projectId, "id")],
  mapper: (rows) => rows.map(toRow),
});

const ProjectLockOps = (projectId: string): SqlOps<{ due: number; requested: number; prjCode: string; prjName: string; customer: string } | null> => ({
  sql: `
    SELECT p.prj_code, p.prj_name, p.cus_code_name,
           neotms_project_billing_due(p.id) AS due, neotms_project_requested(p.id) AS requested
      FROM project p WHERE p.id = :project_id AND p.deleted = false FOR UPDATE`,
  parameters: [param("project_id", projectId, "id")],
  mapper: (rows) => {
    const r = rows[0];
    if (!r) return null;
    return {
      due: Number(readMoney(r, "due") ?? "0"),
      requested: Number(readMoney(r, "requested") ?? "0"),
      prjCode: readText(r, "prj_code") ?? "",
      prjName: readText(r, "prj_name") ?? "",
      customer: readText(r, "cus_code_name") ?? "",
    };
  },
});

const RequestInsertOps = (projectId: string, input: BillingRequestCreate, caller: NeotmsCaller): SqlOps<string | null> => ({
  sql: `
    INSERT INTO billing_request (project_id, method, amount, due_day, memo, requested_by, requested_name, vat_zero)
    VALUES (:project_id, :method, :amount, :due_day, :memo, :staff_id, :name, :vat_zero)
    RETURNING id`,
  parameters: [
    param("project_id", projectId, "id"),
    param("method", input.method),
    param("amount", input.amount, "money"),
    param("due_day", input.dueDay ?? null, "date"),
    param("memo", input.memo || null),
    param("staff_id", caller.staffId, "id"),
    param("name", caller.name || caller.mgrId),
    param("vat_zero", input.vatZero === true, "bool"),
  ],
  mapper: (rows) => (rows[0] ? readId(rows[0], "id") : null),
});

/** 경영지원부 사람들 (앱 알림·메일 받는 사람). 요청한 본인은 뺀다. */
const FinanceStaffOps = (exceptStaffId: string): SqlOps<{ id: string; email: string | null }[]> => ({
  sql: `
    SELECT s.id, s.mgr_email FROM staff s
     WHERE s.deleted = false AND s.active IS DISTINCT FROM false AND s.id <> :except
       AND EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = :attr)`,
  parameters: [param("except", exceptStaffId, "id"), param("attr", NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT)],
  mapper: (rows) => rows.map((r) => ({ id: readId(r, "id") ?? "", email: readText(r, "mgr_email") })),
});

const NoticeOps = (staffId: string, kind: string, projectId: string, message: string, fromName: string): SqlOps<null> => ({
  sql: `INSERT INTO staff_notice (staff_id, kind, project_id, message, from_name) VALUES (:staff_id, :kind, :project_id, :message, :from_name)`,
  parameters: [
    param("staff_id", staffId, "id"),
    param("kind", kind),
    param("project_id", projectId, "id"),
    param("message", message.slice(0, 2000)),
    param("from_name", fromName),
  ],
  mapper: () => null,
});

const SyncOps = (projectId: string, actor: string): SqlOps<null> => ({
  sql: `SELECT neotms_billing_sync_project(:project_id, :actor)`,
  parameters: [param("project_id", projectId, "id"), param("actor", actor)],
  mapper: () => null,
});

const won = (n: number | string) => `${Number(n).toLocaleString("ko-KR", { maximumFractionDigits: 2 })}원`;
const round2 = (n: number) => Math.round(n * 100) / 100;
const dueWord = (method: string) => (method === "카드결제" ? "결제요청일" : "발행요청일");
const esc = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** 경영지원부에 보내는 요청 메일. */
export function composeBillingRequestMail(r: BillingRequestRow, requester: string, appUrl: string): { subject: string; html: string } {
  const total = Number(r.amount) + Number(r.vat);
  const subject = `[청구 요청] ${r.prjCode ?? ""} ${r.customerName ?? ""} — ${r.method} ${won(r.amount)}`.trim();
  const rows: [string, string][] = [
    ["프로젝트", `${r.prjCode ?? ""} ${r.prjName ?? ""}`],
    ["업체", r.customerName ?? "-"],
    ["고객 담당자", [r.contactName, r.contactEmail, r.contactTel].filter(Boolean).join(" · ") || "-"],
    ["청구 방식", r.method],
    ["청구액(공급가)", won(r.amount)],
    ["부가세", won(r.vat)],
    ["합계", won(total)],
    [dueWord(r.method), r.dueDay ?? "지정 안 함"],
    ["메모", r.memo ?? "-"],
    ["요청자", requester],
  ];
  const table = rows
    .map(([k, val]) => `<tr><th style="text-align:left;padding:4px 10px;background:#f6f6f6;border:1px solid #ddd;white-space:nowrap">${esc(k)}</th><td style="padding:4px 10px;border:1px solid #ddd">${esc(val).replace(/\n/g, "<br>")}</td></tr>`)
    .join("");
  const link = appUrl ? `<p><a href="${esc(appUrl)}/payment/billing-requests">결제 &gt; 청구요청에서 처리하기</a></p>` : "";
  const html = `<div style="font-family:'맑은 고딕',sans-serif;font-size:13px"><p>경영지원부 담당자님, 아래 프로젝트의 청구를 요청드립니다.</p><table style="border-collapse:collapse">${table}</table>${link}</div>`;
  return { subject, html };
}

/* -------------------------------------------------------------------------- */

/**
 * 청구 요청 메일 첨부 (팀장님 2026-12-17) — S3 에 이미 올라간 파일을 하이웍스 메일에 붙인다.
 * 키는 `billing/<프로젝트 id>/` 아래만, 없는 파일은 건너뛴다. 순수 필터는 `ownMailFiles` (시험용).
 */
export function ownMailFiles(projectId: string, files: readonly { key: string; name: string }[]): { key: string; name: string }[] {
  const prefix = `billing/${projectId}/`;
  return files.filter((f) => f.key.startsWith(prefix) && !f.key.includes(".."));
}

async function mailAttachments(projectId: string, files: readonly { key: string; name: string }[]): Promise<HiworksAttachmentSource[]> {
  const bucket = NeotmsEnv.NEOTMS_ATTACHMENT_BUCKET_NAME;
  const out: HiworksAttachmentSource[] = [];
  if (!bucket) return out;
  for (const f of ownMailFiles(projectId, files)) {
    const head = await openS3ObjectStream(bucket, f.key);
    if (!head) continue;
    // 크기를 알려고 연 몸통은 닫고, 실제 첨부 때 다시 연다 (HiworksAttachmentSource.open 은 늦게 연다).
    head.body.destroy();
    out.push({
      fileName: f.name,
      contentType: head.contentType,
      size: head.size,
      open: async () => {
        const again = await openS3ObjectStream(bucket, f.key);
        if (!again) throw new Error("billing mail attachment vanished");
        return again.body;
      },
    });
  }
  return out;
}

export type BillingRequestCreated ={ request: BillingRequestRow; mail: { sent: boolean; recipients: string[]; error?: string } | null };

export async function createBillingRequest(
  caller: NeotmsCaller,
  projectId: string,
  input: BillingRequestCreate,
  ctx: WriteContext,
): Promise<ResponseData<BillingRequestCreated | string>> {
  if (!mayRequestBilling(caller)) return FORBIDDEN_REQUEST;
  const amount = Number(input.amount);
  if (!(amount > 0)) return badRequest("청구액을 0 보다 크게 적어 주세요.");
  return runDb("create billing request", async () => {
    type Made = { error: string } | { id: string; finance: { id: string; email: string | null }[] } | null;
    const made = await pgTransaction(async (client): Promise<Made> => {
      const p = (await pgQuery(ProjectLockOps(projectId), client)).data;
      if (!p) return null;
      const left = round2(p.due - p.requested);
      if (amount > left + 0.001) return { error: `청구할 수 있는 금액은 최대 ${won(Math.max(0, left))} 입니다 (이미 요청한 금액 ${won(p.requested)}).` };
      const id = (await pgQuery(RequestInsertOps(projectId, input, caller), client)).data;
      if (!id) return null;
      const fin = (await pgQuery(FinanceStaffOps(caller.staffId), client)).data;
      const message = `${p.prjCode} ${p.customer} — ${input.method} ${won(amount)}${input.dueDay ? ` (${dueWord(input.method)} ${input.dueDay})` : ""}`;
      for (const f of fin) await pgExecute(NoticeOps(f.id, "billing_request", projectId, message, caller.name || caller.mgrId), client);
      return { id, finance: fin };
    });
    if (!made) return notFound("project");
    if ("error" in made) return badRequest(made.error);
    const request = (await pgQuery(RequestGetOps(made.id))).data;
    if (!request) return notFound("billing request");

    // 메일은 요청을 막지 않는다 — 실패하면 요청은 그대로 두고 이유를 돌려준다.
    let mail: BillingRequestCreated["mail"] = null;
    if (input.sendMail !== false) {
      const chosen = input.recipients ?? [];
      const recipients = chosen.length > 0
        ? [...new Set(chosen)]
        : [...new Set(made.finance.map((f) => (f.email ?? "").trim()).filter((e) => /^[^\s@]+@[^\s@]+$/.test(e)))];
      if (recipients.length === 0) {
        mail = { sent: false, recipients, error: "메일 주소가 등록된 경영지원부 직원이 없어 메일은 보내지 않았습니다." };
      } else {
        const credentials = await resolveHiworksCredentials(caller, input);
        if (!credentials.ok) {
          mail = { sent: false, recipients, error: typeof credentials.response.body === "string" ? credentials.response.body : "하이웍스 계정을 확인해 주세요." };
        } else {
          const signedIn = await hiworksLogin(credentials.credentials.id, credentials.credentials.password);
          if (!signedIn.result) {
            mail = { sent: false, recipients, error: "하이웍스 로그인에 실패해 메일은 보내지 않았습니다 (요청은 만들어졌습니다)." };
          } else {
            const fallback = composeBillingRequestMail(request, caller.name || caller.mgrId, NeotmsEnv.NEOTMS_PUBLIC_BASE_URL.replace(/\/+$/, ""));
            const m = input.mailHtml?.trim() ? { subject: input.mailSubject || fallback.subject, html: input.mailHtml } : fallback;
            // 첨부 — 이 프로젝트 폴더(billing/<id>/) 의 파일만 (다른 프로젝트 키를 끼워 넣지 못하게).
            const files = await mailAttachments(projectId, input.files ?? []);
            // hiworksSendEmail 인자 순서는 (받는 사람, 숨은 참조, 참조).
            const sent = await hiworksSendEmail(signedIn.result, recipients, input.bcc ?? [], input.cc ?? [], m.subject, m.html, files);
            mail = sent.status === 200 ? { sent: true, recipients } : { sent: false, recipients, error: `하이웍스가 발송을 거절했습니다 (HTTP ${String(sent.status)}).` };
          }
        }
      }
    }
    return ok({ request, mail });
  });
}

export async function listBillingRequests(caller: NeotmsCaller, request: RequestData): Promise<ResponseData<{ items: BillingRequestRow[] } | string>> {
  if (!mayHandleBillingRequests(caller)) return FORBIDDEN_PROCESS;
  const filter = readRequestFilter(request.queryParams ?? {});
  return runDb("list billing requests", async () => ok({ items: (await pgQuery(BillingRequestListOps(filter))).data }));
}

type Locked = { id: string; projectId: string; state: string; method: string; amount: string; requestedBy: string | null; prjCode: string };
const RequestLockOps = (id: string): SqlOps<Locked | null> => ({
  sql: `SELECT r.id, r.project_id, r.state, r.method, r.amount, r.requested_by, p.prj_code
          FROM billing_request r JOIN project p ON p.id = r.project_id
         WHERE r.id = :id AND r.deleted = false FOR UPDATE OF r`,
  parameters: [param("id", id, "id")],
  mapper: (rows) => {
    const r = rows[0];
    if (!r) return null;
    return {
      id: readId(r, "id") ?? id,
      projectId: readId(r, "project_id") ?? "",
      state: readText(r, "state") ?? "",
      method: readText(r, "method") ?? "",
      amount: readMoney(r, "amount") ?? "0",
      requestedBy: readId(r, "requested_by"),
      prjCode: readText(r, "prj_code") ?? "",
    };
  },
});

const exec = (sql: string, params: ReturnType<typeof param>[]): SqlOps<null> => ({ sql, parameters: params, mapper: () => null });

const LineInsert = (projectId: string, requestId: string, kind: "bill" | "settle", method: string, day: string, amount: string, actor: string) =>
  exec(
    `INSERT INTO project_billing (project_id, kind, method, day, amount, sort, created_by, request_id)
     VALUES (:project_id, :kind, :method, :day, :amount,
             (SELECT COALESCE(MAX(sort) + 1, 0) FROM project_billing WHERE project_id = :project_id AND kind = :kind), :actor, :request_id)`,
    [
      param("project_id", projectId, "id"),
      param("kind", kind),
      param("method", method),
      param("day", day, "date"),
      param("amount", amount, "money"),
      param("actor", actor),
      param("request_id", requestId, "id"),
    ],
  );
const LineDelete = (requestId: string, kind: "bill" | "settle") =>
  exec(`DELETE FROM project_billing WHERE request_id = :request_id AND kind = :kind`, [param("request_id", requestId, "id"), param("kind", kind)]);

/** 처리 단계에서 옮겨 갈 수 있는지 — 순수 함수 (시험용). 되면 다음 상태, 안 되면 이유. */
export function nextState(state: string, method: string, action: BillingRequestAction["action"]): { to: string } | { error: string } {
  const card = method === "카드결제";
  switch (action) {
    case "issue":
      return state === "요청" && !card ? { to: "발행" } : { error: card ? "카드결제는 [결제 완료] 로 처리합니다." : "요청 상태에서만 발행할 수 있습니다." };
    case "card":
      return state === "요청" && card ? { to: "입금" } : { error: "카드결제 요청만 [결제 완료] 할 수 있습니다." };
    case "paid":
      return state === "발행" ? { to: "입금" } : { error: "발행된 요청만 입금 확인할 수 있습니다." };
    case "reject":
      return state === "요청" ? { to: "반려" } : { error: "요청 상태에서만 반려할 수 있습니다." };
    case "undo":
      if (state === "발행" || state === "반려") return { to: "요청" };
      if (state === "입금") return { to: card ? "요청" : "발행" };
      return { error: "되돌릴 단계가 없습니다." };
    case "note":
      return { to: state };
  }
}

export async function actOnBillingRequest(
  caller: NeotmsCaller,
  id: string,
  input: BillingRequestAction,
  ctx: WriteContext,
): Promise<ResponseData<BillingRequestRow | string>> {
  if (!mayHandleBillingRequests(caller)) return FORBIDDEN_PROCESS;
  const who = caller.name || caller.mgrId;
  return runDb("billing request action", async () => {
    const done = await pgTransaction(async (client) => {
      const r = (await pgQuery(RequestLockOps(id), client)).data;
      if (!r) return null;
      const next = nextState(r.state, r.method, input.action);
      if ("error" in next) return next;
      const run = (ops: SqlOps<null>) => pgExecute(ops, client);
      const idp = param("id", id, "id");
      switch (input.action) {
        case "issue":
          await run(exec(`UPDATE billing_request SET state = '발행', issued_day = :day, issue_no = :no, issued_by = :who, issued_at = now(),
                            note = COALESCE(:note, note), updated_at = now() WHERE id = :id`,
            [idp, param("day", input.day, "date"), param("no", input.issueNo || null), param("who", who), param("note", input.note || null)]));
          await run(LineInsert(r.projectId, id, "bill", r.method, input.day, r.amount, ctx.actor));
          break;
        case "card":
          await run(exec(`UPDATE billing_request SET state = '입금', issued_day = :day, issued_by = :who, issued_at = now(), paid_day = :day,
                            paid_amount = amount, paid_by = :who, paid_at = now(), note = COALESCE(:note, note), updated_at = now() WHERE id = :id`,
            [idp, param("day", input.day, "date"), param("who", who), param("note", input.note || null)]));
          await run(LineInsert(r.projectId, id, "settle", "카드결제", input.day, r.amount, ctx.actor));
          break;
        case "paid":
          await run(exec(`UPDATE billing_request SET state = '입금', paid_day = :day, paid_amount = :amount, paid_by = :who, paid_at = now(),
                            note = COALESCE(:note, note), updated_at = now() WHERE id = :id`,
            [idp, param("day", input.day, "date"), param("amount", input.amount, "money"), param("who", who), param("note", input.note || null)]));
          await run(LineInsert(r.projectId, id, "settle", "계좌송금", input.day, input.amount, ctx.actor));
          break;
        case "reject":
          await run(exec(`UPDATE billing_request SET state = '반려', reject_reason = :reason, rejected_by = :who, rejected_at = now(), updated_at = now() WHERE id = :id`,
            [idp, param("reason", input.reason), param("who", who)]));
          break;
        case "undo":
          if (r.state === "발행") {
            await run(LineDelete(id, "bill"));
            await run(exec(`UPDATE billing_request SET state = '요청', issued_day = NULL, issue_no = NULL, issued_by = NULL, issued_at = NULL, updated_at = now() WHERE id = :id`, [idp]));
          } else if (r.state === "입금") {
            await run(LineDelete(id, "settle"));
            await run(
              r.method === "카드결제"
                ? exec(`UPDATE billing_request SET state = '요청', issued_day = NULL, issued_by = NULL, issued_at = NULL, paid_day = NULL, paid_amount = NULL,
                          paid_by = NULL, paid_at = NULL, updated_at = now() WHERE id = :id`, [idp])
                : exec(`UPDATE billing_request SET state = '발행', paid_day = NULL, paid_amount = NULL, paid_by = NULL, paid_at = NULL, updated_at = now() WHERE id = :id`, [idp]),
            );
          } else {
            await run(exec(`UPDATE billing_request SET state = '요청', reject_reason = NULL, rejected_by = NULL, rejected_at = NULL, updated_at = now() WHERE id = :id`, [idp]));
          }
          break;
        case "note":
          await run(exec(`UPDATE billing_request SET note = :note, updated_at = now() WHERE id = :id`, [idp, param("note", input.note || null)]));
          break;
      }
      await pgQuery(SyncOps(r.projectId, ctx.actor), client);
      // 요청한 영업담당에게 알림 — 발행·결제 완료, 반려.
      if (r.requestedBy && r.requestedBy !== caller.staffId) {
        const label = `${r.prjCode} ${r.method} ${won(r.amount)}`;
        if (input.action === "issue" || input.action === "card") {
          await run(NoticeOps(r.requestedBy, "billing_issued", r.projectId, `${label} — ${input.action === "card" ? "결제 완료" : "발행 완료"} (${input.day})`, who));
        } else if (input.action === "reject") {
          await run(NoticeOps(r.requestedBy, "billing_reject", r.projectId, `${label} — 반려: ${input.reason}`, who));
        }
      }
      return { ok: true as const };
    });
    if (!done) return notFound("billing request");
    if ("error" in done) return badRequest(done.error);
    const row = (await pgQuery(RequestGetOps(id))).data;
    return row ? ok(row) : notFound("billing request");
  });
}
