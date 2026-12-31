// SPDX-License-Identifier: MIT
//
// 내 할 일 배지 개수 SQL.

import { type SqlOps, param, readInt } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import { PROJECT_STATE_ACTIVE, PROJECT_STATE_CANCELLED, PROJECT_STATE_DONE, PROJECT_STATE_IMC_DONE, PROJECT_STATE_IMC_ENDED } from "../NeotmsProjectStates.js";

export type NeotmsBadges = {
  handover: number;
  invoiceConfirm: number;
  salesUnhanded: number;
  salesUnbilled: number;
  /** null when the caller is not in the 경영지원부 role - the client shows nothing then. */
  billingRequests: number | null;
  invoices: number | null;
  /** 처리 안 한 오류 보고 (팀장님 2026-12-15, db/047) — 오류보고 권한이 없으면 null. */
  errorReports: number | null;
};

export const IS_IMC_PROJECT = `p.prj_field IN (SELECT c.code FROM sys_code c WHERE c.code_parent = 'PRJCAT' AND c.code_name = 'IMC')`;

// MICE 는 납품 대신 완료, 아카이빙하면 종료 (2026-12-31) — 청구 전이면 배지에서 계속 센다.
const IS_MICE_PROJECT = `p.prj_field IN (SELECT c.code FROM sys_code c WHERE c.code_parent = 'PRJCAT' AND c.code_name = 'MICE')`;

export const PersonalOps = (staffId: string): SqlOps<Omit<NeotmsBadges, "billingRequests" | "invoices" | "errorReports">> => ({
  sql: `
    SELECT
      (SELECT count(*)
         FROM job_handover h
         JOIN job j ON j.id = h.job_id AND j.deleted = false
        WHERE h.to_staff_id = :staff_id AND h.status = 0
          AND h.id = (SELECT max(h2.id) FROM job_handover h2 WHERE h2.job_id = h.job_id)) AS handover,
      (SELECT count(*)
         FROM invoice_submission_line l
         JOIN invoice_submission s ON s.id = l.submission_id AND s.deleted = false
        WHERE l.requested_to = :staff_id AND l.confirm_state = '확인요청') AS invoice_confirm,
      (SELECT count(*)
         FROM project p
        WHERE p.deleted = false AND p.prj_mgr_id = :staff_id AND p.prj_state = :active
          AND NOT (${IS_IMC_PROJECT})
          AND EXISTS (
            SELECT 1 FROM job j
             WHERE j.project_id = p.id AND j.deleted = false AND j.job_state IS DISTINCT FROM :cancelled
               AND COALESCE((SELECT h.status FROM job_handover h WHERE h.job_id = j.id ORDER BY h.id DESC LIMIT 1), -1) NOT IN (0, 1))
      ) AS sales_unhanded,
      (SELECT count(*)
         FROM project p
        WHERE p.deleted = false AND p.prj_mgr_id = :staff_id
          AND (p.prj_state = :done OR (${IS_MICE_PROJECT} AND p.prj_state IN (:mice_done, :mice_ended)))
          AND neotms_project_bill_state(p.id) IS DISTINCT FROM '전체 청구 요청'
          AND neotms_project_bill_state(p.id) IS DISTINCT FROM '전체 발행') AS sales_unbilled
  `,
  parameters: [
    param("staff_id", staffId, "id"),
    param("active", PROJECT_STATE_ACTIVE),
    param("done", PROJECT_STATE_DONE),
    param("mice_done", PROJECT_STATE_IMC_DONE),
    param("mice_ended", PROJECT_STATE_IMC_ENDED),
    // job_state 의 '취소' 는 프로젝트의 것과 같은 글자다 (db/027 neotms_project_* 함수도 그렇게 쓴다).
    param("cancelled", PROJECT_STATE_CANCELLED),
  ],
  mapper: (rows) => {
    const r = rows[0] ?? {};
    return {
      handover: readInt(r, "handover") ?? 0,
      invoiceConfirm: readInt(r, "invoice_confirm") ?? 0,
      salesUnhanded: readInt(r, "sales_unhanded") ?? 0,
      salesUnbilled: readInt(r, "sales_unbilled") ?? 0,
    };
  },
});

export const FinanceOps: SqlOps<{ billingRequests: number; invoices: number }> = {
  sql: `
    SELECT
      (SELECT count(*) FROM billing_request WHERE deleted = false AND state = '요청') AS billing_requests,
      (SELECT count(*) FROM invoice_submission WHERE deleted = false AND state = '제출') AS invoices
  `,
  parameters: [],
  mapper: (rows) => {
    const r = rows[0] ?? {};
    return { billingRequests: readInt(r, "billing_requests") ?? 0, invoices: readInt(r, "invoices") ?? 0 };
  },
};
