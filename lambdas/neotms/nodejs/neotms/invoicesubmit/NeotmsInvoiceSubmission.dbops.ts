// SPDX-License-Identifier: MIT
//
// 계산서 제출 SQL.

import type { InvoiceSubmissionCreate } from "./NeotmsInvoiceSubmission.js";
import { type SqlOps, type SqlRow, param, readBool, readId, readMoney, readText } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import { NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT } from "../../auth/NeotmsAuthorities.js";

export const exec = (sql: string, params: ReturnType<typeof param>[]): SqlOps<null> => ({ sql, parameters: params, mapper: () => null });

export type InvoiceLineRow = {
  id: string;
  sort: number;
  rawCode: string | null;
  amount: string | null;
  confirmState: string;
  confirmedName: string | null;
  confirmedAt: string | null;
  requestedTo: string | null;
  requestedName: string | null;
  requestedAt: string | null;
  poId: string;
  poCode: string;
  poName: string | null;
  translatorName: string | null;
  pmId: string | null;
  pmName: string | null;
  poAmount: string | null;
  poTaxSum: string | null;
  poCurrency: string | null;
  prjCode: string | null;
  /** 같은 PO 가 들어 있는 다른 (지우지 않은) 인보이스 제출. */
  otherSubmissionId: string | null;
};

export const kst = (col: string) => `to_char(${col} AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI')`;

export const LINE_JSON = `
  COALESCE((
    SELECT json_agg(json_build_object(
             'id', l.id::text, 'sort', l.sort, 'rawCode', l.raw_code, 'amount', l.amount::text,
             'confirmState', l.confirm_state, 'confirmedName', l.confirmed_name, 'confirmedAt', ${kst("l.confirmed_at")},
             'requestedTo', l.requested_to::text, 'requestedName', l.requested_name, 'requestedAt', ${kst("l.requested_at")},
             'poId', po.id::text, 'poCode', po.po_code, 'poName', po.po_name, 'translatorName', po.po_tran_name,
             'pmId', po.po_pm_id::text, 'pmName', po.po_pm_name, 'poAmount', po.po_price_sum::text, 'poTaxSum', po.po_tax_sum::text,
             'poCurrency', po.po_coin_code, 'prjCode', p.prj_code,
             'otherSubmissionId', (SELECT min(o.submission_id)::text FROM invoice_submission_line o
                                     JOIN invoice_submission os ON os.id = o.submission_id AND os.deleted = false
                                    WHERE o.po_id = l.po_id AND o.submission_id <> l.submission_id))
           ORDER BY l.sort, l.id)
      FROM invoice_submission_line l
      JOIN purchase_order po ON po.id = l.po_id
      LEFT JOIN project p ON p.id = po.project_id
     WHERE l.submission_id = s.id), '[]'::json) AS lines`;

export type InvoicePoMatch = {
  code: string;
  poId: string;
  poCode: string;
  poName: string | null;
  translatorName: string | null;
  pmId: string | null;
  pmName: string | null;
  poAmount: string | null;
  poTaxSum: string | null;
  currency: string | null;
  prjCode: string | null;
  /** 이미 연결된 번역가 인보이스 코드 (결제 > 번역가 인보이스). */
  invCode: string | null;
  /** 이 PO 가 이미 들어 있는 다른 인보이스 제출 (작성중·제출…) — 중복 청구 경고. */
  otherSubmissionId: string | null;
  otherSubmissionBy: string | null;
};

export type InvoiceSubmissionRow = {
  id: string;
  state: string;
  vendorName: string | null;
  currency: string | null;
  total: string | null;
  fileName: string;
  fileType: string | null;
  fileSize: string | null;
  submittedBy: string;
  submittedName: string | null;
  submittedAt: string | null;
  createdAt: string | null;
  mailSent: boolean;
  paidDay: string | null;
  paidAmount: string | null;
  decisionNote: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  returnReason: string | null;
  returnedBy: string | null;
  returnedAt: string | null;
  lines: InvoiceLineRow[];
};

export const ROW_SQL = `
  SELECT s.id, s.state, s.vendor_name, s.currency, s.total, s.file_name, s.file_type, s.file_size,
         s.submitted_by, s.submitted_name, ${kst("s.submitted_at")} AS submitted_at, ${kst("s.created_at")} AS created_at,
         s.mail_sent, to_char(s.paid_day, 'YYYY-MM-DD') AS paid_day, s.paid_amount, s.decision_note, s.decided_by,
         ${kst("s.decided_at")} AS decided_at, s.return_reason, s.returned_by, ${kst("s.returned_at")} AS returned_at,
         ${LINE_JSON}
    FROM invoice_submission s
   WHERE s.deleted = false`;

export const toRow = (r: SqlRow): InvoiceSubmissionRow => {
  const raw = r["lines"];
  const lines = (typeof raw === "string" ? (JSON.parse(raw) as InvoiceLineRow[]) : ((raw as InvoiceLineRow[] | null) ?? [])).map((l) => ({
    ...l,
    sort: Number(l.sort) || 0,
  }));
  return {
    id: readId(r, "id") ?? "",
    state: readText(r, "state") ?? "작성중",
    vendorName: readText(r, "vendor_name"),
    currency: readText(r, "currency"),
    total: readMoney(r, "total"),
    fileName: readText(r, "file_name") ?? "",
    fileType: readText(r, "file_type"),
    fileSize: readMoney(r, "file_size"),
    submittedBy: readId(r, "submitted_by") ?? "",
    submittedName: readText(r, "submitted_name"),
    submittedAt: readText(r, "submitted_at"),
    createdAt: readText(r, "created_at"),
    mailSent: readBool(r, "mail_sent") ?? false,
    paidDay: readText(r, "paid_day"),
    paidAmount: readMoney(r, "paid_amount"),
    decisionNote: readText(r, "decision_note"),
    decidedBy: readText(r, "decided_by"),
    decidedAt: readText(r, "decided_at"),
    returnReason: readText(r, "return_reason"),
    returnedBy: readText(r, "returned_by"),
    returnedAt: readText(r, "returned_at"),
    lines,
  };
};

export const GetOps = (id: string): SqlOps<InvoiceSubmissionRow | null> => ({
  sql: `${ROW_SQL} AND s.id = :id`,
  parameters: [param("id", id, "id")],
  mapper: (rows) => (rows[0] ? toRow(rows[0]) : null),
});

export const MatchOps = (codes: string[]): SqlOps<(InvoicePoMatch & { poCodeUpper: string })[]> => ({
  sql: `
    SELECT po.id, po.po_code, po.po_name, po.po_tran_name, po.po_pm_id, po.po_pm_name, po.po_price_sum, po.po_tax_sum,
           po.po_coin_code, po.inv_code, p.prj_code,
           (SELECT min(l.submission_id)::text FROM invoice_submission_line l
              JOIN invoice_submission s ON s.id = l.submission_id AND s.deleted = false WHERE l.po_id = po.id) AS other_id,
           (SELECT s.submitted_name FROM invoice_submission_line l
              JOIN invoice_submission s ON s.id = l.submission_id AND s.deleted = false WHERE l.po_id = po.id
             ORDER BY s.id LIMIT 1) AS other_by
      FROM purchase_order po
      LEFT JOIN project p ON p.id = po.project_id
     WHERE po.deleted = false AND upper(po.po_code) = ANY(:codes::text[])`,
  parameters: [param("codes", codes, "textArray")],
  mapper: (rows) =>
    rows.map((r) => ({
      code: "",
      poCodeUpper: (readText(r, "po_code") ?? "").toUpperCase(),
      poId: readId(r, "id") ?? "",
      poCode: readText(r, "po_code") ?? "",
      poName: readText(r, "po_name"),
      translatorName: readText(r, "po_tran_name"),
      pmId: readId(r, "po_pm_id"),
      pmName: readText(r, "po_pm_name"),
      poAmount: readMoney(r, "po_price_sum"),
      poTaxSum: readMoney(r, "po_tax_sum"),
      currency: readText(r, "po_coin_code"),
      prjCode: readText(r, "prj_code"),
      invCode: readText(r, "inv_code"),
      otherSubmissionId: readText(r, "other_id"),
      otherSubmissionBy: readText(r, "other_by"),
    })),
});

export const FileOps = (id: string): SqlOps<{ key: string; name: string; type: string | null; by: string } | null> => ({
  sql: `SELECT file_key, file_name, file_type, submitted_by FROM invoice_submission WHERE id = :id AND deleted = false`,
  parameters: [param("id", id, "id")],
  mapper: (rows) =>
    rows[0]
      ? { key: readText(rows[0], "file_key") ?? "", name: readText(rows[0], "file_name") ?? "", type: readText(rows[0], "file_type"), by: readId(rows[0], "submitted_by") ?? "" }
      : null,
});

export const NoticeOps = (staffId: string, kind: string, message: string, fromName: string) =>
  exec(`INSERT INTO staff_notice (staff_id, kind, message, from_name) VALUES (:staff_id, :kind, :message, :from_name)`, [
    param("staff_id", staffId, "id"),
    param("kind", kind),
    param("message", message.slice(0, 2000)),
    param("from_name", fromName),
  ]);

export const FinanceStaffOps = (exceptStaffId: string): SqlOps<string[]> => ({
  sql: `
    SELECT s.id FROM staff s
     WHERE s.deleted = false AND s.active IS DISTINCT FROM false AND s.id <> :except
       AND EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = :attr)`,
  parameters: [param("except", exceptStaffId, "id"), param("attr", NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT)],
  mapper: (rows) => rows.map((r) => readId(r, "id") ?? "").filter(Boolean),
});

export const LockOps = (id: string) =>
  exec(`SELECT id FROM invoice_submission WHERE id = :id AND deleted = false FOR UPDATE`, [param("id", id, "id")]);

/** 목록의 세 가지 보기 — 내 인보이스 · 나에게 확인요청된 줄 · 재무가 보는 제출함. */
export type SubmissionBox = "mine" | "requested" | "finance";

/**
 * 인보이스 제출 목록.
 *
 * 보기에 따라 조건만 달라지므로 조건절도 여기서 고른다 — 업무 모듈이 SQL 조각을 이어 붙이면
 * 조건과 그 조건이 쓰는 인수(:me, :states, :fin)가 서로 다른 파일에 흩어진다.
 */
export const InvoiceSubmissionListOps = (
  box: SubmissionBox,
  states: readonly string[],
  staffId: string,
  financeStates: readonly string[],
): SqlOps<InvoiceSubmissionRow[]> => {
  const where =
    box === "finance"
      ? `AND s.state = ANY(:fin::text[]) AND (cardinality(:states::text[]) = 0 OR s.state = ANY(:states::text[]))`
      : box === "requested"
        ? `AND EXISTS (SELECT 1 FROM invoice_submission_line l WHERE l.submission_id = s.id AND l.requested_to = :me AND l.confirm_state = '확인요청')`
        : `AND s.submitted_by = :me AND (cardinality(:states::text[]) = 0 OR s.state = ANY(:states::text[]))`;
  return {
    sql: `${ROW_SQL} ${where} ORDER BY COALESCE(s.submitted_at, s.created_at) DESC, s.id DESC LIMIT 500`,
    parameters: [
      param("me", staffId, "id"),
      param("states", [...states], "textArray"),
      param("fin", [...financeStates], "textArray"),
    ],
    mapper: (rows) => rows.map(toRow),
  };
};

/** 인보이스 한 건 등록 — 줄은 LineInsert 가 따로 넣는다. 만든 id, 못 만들었으면 null. */
export const InvoiceSubmissionInsertOps = (
  input: InvoiceSubmissionCreate,
  staffId: string,
  submitterName: string,
): SqlOps<string | null> => ({
  sql: `INSERT INTO invoice_submission (vendor_name, currency, total, file_key, file_name, file_type, file_size, submitted_by, submitted_name)
        VALUES (:vendor, :currency, :total, :key, :name, :type, :size, :me, :me_name) RETURNING id`,
  parameters: [
    param("vendor", input.vendorName || null),
    param("currency", input.currency || null),
    param("total", input.total ?? null, "money"),
    param("key", input.fileKey),
    param("name", input.fileName),
    param("type", input.fileType || null),
    param("size", input.fileSize ?? null, "int"),
    param("me", staffId, "id"),
    param("me_name", submitterName),
  ],
  mapper: (rows) => (rows[0] ? readId(rows[0], "id") : null),
});

/* -------------------------------------------------------------------------- */
/* 줄·인보이스의 한 걸음씩                                                      */
/*                                                                            */
/* 업무 모듈의 switch 가 "할 수 있는가" 를 정하고, 여기 있는 것들이 그 한 걸음을   */
/* 적는다. 되돌리기가 상태마다 따로 있는 것은 비워야 할 칸이 다르기 때문이다.     */
/* -------------------------------------------------------------------------- */

/** 줄 확인 — 누가 언제 확인했는지 함께 남긴다. */
export const LineConfirmOps = (lineId: string, staffId: string, staffName: string): SqlOps<null> =>
  exec(
    `UPDATE invoice_submission_line SET confirm_state = '확인', confirmed_by = :me, confirmed_name = :who, confirmed_at = now() WHERE id = :line`,
    [param("line", lineId, "id"), param("me", staffId, "id"), param("who", staffName)],
  );

/**
 * 줄 확인 되돌리기.
 *
 * 확인요청이 걸려 있던 줄은 '확인요청' 으로, 그냥 확인했던 줄은 '미확인' 으로 — 되돌린 뒤의
 * 상태가 요청 여부에 따라 다르므로 CASE 로 가린다.
 */
export const LineUnconfirmOps = (lineId: string): SqlOps<null> =>
  exec(
    `UPDATE invoice_submission_line SET confirm_state = CASE WHEN requested_to IS NULL THEN '미확인' ELSE '확인요청' END,
            confirmed_by = NULL, confirmed_name = NULL, confirmed_at = NULL WHERE id = :line`,
    [param("line", lineId, "id")],
  );

/** PO 의 PM 에게 확인요청. */
export const LineRequestConfirmOps = (lineId: string, pmId: string, pmName: string | null): SqlOps<null> =>
  exec(
    `UPDATE invoice_submission_line SET confirm_state = '확인요청', requested_to = :to, requested_name = :to_name, requested_at = now() WHERE id = :line`,
    [param("line", lineId, "id"), param("to", pmId, "id"), param("to_name", pmName)],
  );

/** 줄 지우기 — `submission_id` 까지 보므로 남의 인보이스 줄은 지워지지 않는다. */
export const LineDeleteOps = (lineId: string | null, submissionId: string): SqlOps<null> =>
  exec(`DELETE FROM invoice_submission_line WHERE id = :line AND submission_id = :id`,
    [param("line", lineId, "id"), param("id", submissionId, "id")]);

/** 줄 금액 고치기. */
export const LineAmountUpdateOps = (lineId: string | null, submissionId: string, amount: string | null): SqlOps<null> =>
  exec(`UPDATE invoice_submission_line SET amount = :amount WHERE id = :line AND submission_id = :id`,
    [param("line", lineId, "id"), param("id", submissionId, "id"), param("amount", amount, "money")]);

/** 머리글 고치기 — 업체·통화·합계. */
export const SubmissionHeaderUpdateOps = (
  submissionId: string,
  vendorName: string | null,
  currency: string | null,
  total: string | null,
): SqlOps<null> =>
  exec(
    `UPDATE invoice_submission SET vendor_name = :vendor, currency = :currency, total = :total, updated_at = now() WHERE id = :id`,
    [param("id", submissionId, "id"), param("vendor", vendorName), param("currency", currency), param("total", total, "money")],
  );

/** 인보이스 지우기 (표시만). */
export const SubmissionSoftDeleteOps = (submissionId: string): SqlOps<null> =>
  exec(`UPDATE invoice_submission SET deleted = true, updated_at = now() WHERE id = :id`, [param("id", submissionId, "id")]);

/**
 * 작성중 → 제출.
 *
 * 돌려보냄·지급 칸을 모두 비운다: 한 번 돌려보내졌다가 다시 제출하는 인보이스는 새로 제출된
 * 것이어야 하고, 예전 반려 사유가 남아 있으면 재무가 그것을 이번 것으로 읽는다.
 */
export const SubmissionSubmitOps = (submissionId: string): SqlOps<null> =>
  exec(
    `UPDATE invoice_submission SET state = '제출', submitted_at = now(), return_reason = NULL, returned_by = NULL, returned_at = NULL,
            paid_day = NULL, paid_amount = NULL, decision_note = NULL, decided_by = NULL, decided_at = NULL, updated_at = now() WHERE id = :id`,
    [param("id", submissionId, "id")],
  );

/** 지급 처리 되돌리기 → 제출. 지급 칸만 비운다 (제출은 그대로). */
export const SubmissionUndoDecisionOps = (submissionId: string): SqlOps<null> =>
  exec(
    `UPDATE invoice_submission SET state = '제출', paid_day = NULL, paid_amount = NULL, decided_by = NULL, decided_at = NULL, updated_at = now() WHERE id = :id`,
    [param("id", submissionId, "id")],
  );

/** 돌려보내기 → 작성중. 사유를 남기고 지급 칸을 비운다. */
export const SubmissionReturnOps = (submissionId: string, reason: string, who: string): SqlOps<null> =>
  exec(
    `UPDATE invoice_submission SET state = '작성중', return_reason = :reason, returned_by = :who, returned_at = now(),
            paid_day = NULL, paid_amount = NULL, decided_by = NULL, decided_at = NULL, updated_at = now() WHERE id = :id`,
    [param("id", submissionId, "id"), param("reason", reason), param("who", who)],
  );

/** 지급·일부지급·지급보류. 보류는 날짜가 없고, 금액은 보류·전액에서 null 이 된다. */
export const SubmissionDecideOps = (
  submissionId: string,
  state: string,
  day: string | null,
  paidAmount: string | null,
  note: string | null,
  who: string,
): SqlOps<null> =>
  exec(
    `UPDATE invoice_submission SET state = :state, paid_day = :day, paid_amount = :amount, decision_note = COALESCE(:note, decision_note),
            decided_by = :who, decided_at = now(), updated_at = now() WHERE id = :id`,
    [
      param("id", submissionId, "id"),
      param("state", state),
      param("day", day, "date"),
      param("amount", paidAmount, "money"),
      param("note", note),
      param("who", who),
    ],
  );

/** 메일을 보냈다고 표시 — 두 번 보내지 않도록. */
export const SubmissionMailSentOps = (submissionId: string): SqlOps<null> =>
  exec(`UPDATE invoice_submission SET mail_sent = true WHERE id = :id`, [param("id", submissionId, "id")]);

export const LineInsert = (submissionId: string, sort: number, rawCode: string | null, poId: string, amount: string | null) =>
  exec(
    `INSERT INTO invoice_submission_line (submission_id, sort, raw_code, po_id, amount)
     SELECT :sid, :sort, :raw, po.id, :amount FROM purchase_order po WHERE po.id = :po AND po.deleted = false
     ON CONFLICT (submission_id, po_id) DO UPDATE SET amount = COALESCE(invoice_submission_line.amount, 0) + COALESCE(EXCLUDED.amount, 0)`,
    [
      param("sid", submissionId, "id"),
      param("sort", sort, "int"),
      param("raw", rawCode),
      param("po", poId, "id"),
      param("amount", amount, "money"),
    ],
  );
