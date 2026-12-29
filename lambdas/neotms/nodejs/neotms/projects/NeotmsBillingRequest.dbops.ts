// SPDX-License-Identifier: MIT
//
// 청구 요청 SQL.

import type { BillingRequestCreate } from "./NeotmsBillingRequest.js";
import { type SqlOps, type SqlRow, param, readBool, readId, readMoney, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import { NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT } from "../../auth/NeotmsAuthorities.js";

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
export const ROW_SQL = `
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

export const toRow = (r: SqlRow): BillingRequestRow => ({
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

export type Locked = { id: string; projectId: string; state: string; method: string; amount: string; requestedBy: string | null; prjCode: string };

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

export const RequestGetOps = (id: string): SqlOps<BillingRequestRow | null> => ({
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

export const ProjectLockOps = (projectId: string): SqlOps<{ due: number; requested: number; prjCode: string; prjName: string; customer: string } | null> => ({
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

export const RequestInsertOps = (projectId: string, input: BillingRequestCreate, caller: NeotmsCaller): SqlOps<string | null> => ({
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
export const FinanceStaffOps = (exceptStaffId: string): SqlOps<{ id: string; email: string | null }[]> => ({
  sql: `
    SELECT s.id, s.mgr_email FROM staff s
     WHERE s.deleted = false AND s.active IS DISTINCT FROM false AND s.id <> :except
       AND EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = :attr)`,
  parameters: [param("except", exceptStaffId, "id"), param("attr", NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT)],
  mapper: (rows) => rows.map((r) => ({ id: readId(r, "id") ?? "", email: readText(r, "mgr_email") })),
});

export const NoticeOps = (staffId: string, kind: string, projectId: string, message: string, fromName: string): SqlOps<null> => ({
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

export const SyncOps = (projectId: string, actor: string): SqlOps<null> => ({
  sql: `SELECT neotms_billing_sync_project(:project_id, :actor)`,
  parameters: [param("project_id", projectId, "id"), param("actor", actor)],
  mapper: () => null,
});

export const RequestLockOps = (id: string): SqlOps<Locked | null> => ({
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

export const exec = (sql: string, params: ReturnType<typeof param>[]): SqlOps<null> => ({ sql, parameters: params, mapper: () => null });

export const LineInsert = (projectId: string, requestId: string, kind: "bill" | "settle", method: string, day: string, amount: string, actor: string) =>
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

export const LineDelete = (requestId: string, kind: "bill" | "settle") =>
  exec(`DELETE FROM project_billing WHERE request_id = :request_id AND kind = :kind`, [param("request_id", requestId, "id"), param("kind", kind)]);

/* -------------------------------------------------------------------------- */
/* 처리 단계 옮기기 — 상태마다 건드리는 칸이 달라서 하나씩                        */
/*                                                                            */
/* `nextState` 가 갈 수 있는지를 정하고, 여기 있는 것들이 그 한 걸음을 적는다.     */
/* 되돌리기(undo)가 상태마다 다른 것은 "비워야 할 칸" 이 다르기 때문이다 —        */
/* 발행을 되돌리면 발행 칸만, 카드 입금을 되돌리면 발행·입금 칸을 함께 비운다.    */
/* -------------------------------------------------------------------------- */

/** 요청 → 발행. 발행일·발행번호·발행자를 적는다. */
export const RequestIssueOps = (id: string, day: string, issueNo: string | null, who: string, note: string | null): SqlOps<null> =>
  exec(
    `UPDATE billing_request SET state = '발행', issued_day = :day, issue_no = :no, issued_by = :who, issued_at = now(),
            note = COALESCE(:note, note), updated_at = now() WHERE id = :id`,
    [param("id", id, "id"), param("day", day, "date"), param("no", issueNo), param("who", who), param("note", note)],
  );

/** 카드결제: 요청 → 입금 한 걸음. 카드는 발행과 입금이 같은 날 같이 일어난다. */
export const RequestPayCardOps = (id: string, day: string, who: string, note: string | null): SqlOps<null> =>
  exec(
    `UPDATE billing_request SET state = '입금', issued_day = :day, issued_by = :who, issued_at = now(), paid_day = :day,
            paid_amount = amount, paid_by = :who, paid_at = now(), note = COALESCE(:note, note), updated_at = now() WHERE id = :id`,
    [param("id", id, "id"), param("day", day, "date"), param("who", who), param("note", note)],
  );

/** 발행 → 입금 (계좌송금). 일부 입금이 있을 수 있어 금액을 받는다. */
export const RequestPayTransferOps = (id: string, day: string, amount: string, who: string, note: string | null): SqlOps<null> =>
  exec(
    `UPDATE billing_request SET state = '입금', paid_day = :day, paid_amount = :amount, paid_by = :who, paid_at = now(),
            note = COALESCE(:note, note), updated_at = now() WHERE id = :id`,
    [param("id", id, "id"), param("day", day, "date"), param("amount", amount, "money"), param("who", who), param("note", note)],
  );

/** 반려 — 이유는 반드시 남는다. */
export const RequestRejectOps = (id: string, reason: string, who: string): SqlOps<null> =>
  exec(`UPDATE billing_request SET state = '반려', reject_reason = :reason, rejected_by = :who, rejected_at = now(), updated_at = now() WHERE id = :id`,
    [param("id", id, "id"), param("reason", reason), param("who", who)]);

/** 발행 되돌리기 → 요청. 발행 칸만 비운다. */
export const RequestUndoIssueOps = (id: string): SqlOps<null> =>
  exec(`UPDATE billing_request SET state = '요청', issued_day = NULL, issue_no = NULL, issued_by = NULL, issued_at = NULL, updated_at = now() WHERE id = :id`,
    [param("id", id, "id")]);

/** 카드 입금 되돌리기 → 요청. 카드는 발행도 같이 일어났으므로 발행 칸까지 비운다. */
export const RequestUndoPayCardOps = (id: string): SqlOps<null> =>
  exec(
    `UPDATE billing_request SET state = '요청', issued_day = NULL, issued_by = NULL, issued_at = NULL, paid_day = NULL, paid_amount = NULL,
            paid_by = NULL, paid_at = NULL, updated_at = now() WHERE id = :id`,
    [param("id", id, "id")],
  );

/** 계좌송금 입금 되돌리기 → 발행. 발행은 따로 있었으므로 입금 칸만 비운다. */
export const RequestUndoPayTransferOps = (id: string): SqlOps<null> =>
  exec(`UPDATE billing_request SET state = '발행', paid_day = NULL, paid_amount = NULL, paid_by = NULL, paid_at = NULL, updated_at = now() WHERE id = :id`,
    [param("id", id, "id")]);

/** 반려 되돌리기 → 요청. */
export const RequestUndoRejectOps = (id: string): SqlOps<null> =>
  exec(`UPDATE billing_request SET state = '요청', reject_reason = NULL, rejected_by = NULL, rejected_at = NULL, updated_at = now() WHERE id = :id`,
    [param("id", id, "id")]);

/** 비고만 고치기 — 상태는 그대로. */
export const RequestNoteOps = (id: string, note: string | null): SqlOps<null> =>
  exec(`UPDATE billing_request SET note = :note, updated_at = now() WHERE id = :id`, [param("id", id, "id"), param("note", note)]);
