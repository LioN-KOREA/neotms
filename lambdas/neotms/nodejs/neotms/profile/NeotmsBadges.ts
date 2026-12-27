// SPDX-License-Identifier: MIT
//
// `/api/v0/me/badges` - the numbers on the menu badges (팀장님 2026-12-10): what is waiting for
// the person asking. Read-only, no schema of its own - every count comes from tables that
// already exist, so a badge can never disagree with the screen it points at.
//
//   PM          handover    my latest job handovers still waiting for my answer (대기, 재인계 포함)
//               invoiceConfirm  invoice lines another PM sent me to confirm (확인요청)
//   영업        salesUnhanded   my 진행 projects (prj_mgr_id = me, not IMC) with a job that is not
//                           handed over: no handover yet, or the PM refused it / asked for a fix
//               salesUnbilled   my 납품 projects not fully billed (no billing request, or only part)
//   경영지원부  billingRequests billing requests still 요청 (not 발행·입금·반려)
//               invoices        vendor invoices 제출 and not yet decided (지급·보류·취소)
//               Not tied to a role name any more (팀장님 2026-12-17, db/050): billingRequests shows for
//               whoever holds 결제 > 청구 요청, invoices for whoever holds 인보이스 확인·제출 > 제출된 인보이스 처리.
//               Everyone with all permissions (시스템관리자) therefore sees both.
//
// Private by identity like the other /me resources: every count takes the caller's own staffId.
// Under 계정 전환 the caller IS the person being viewed as, which is what the badges should show.

import { param, pgQuery, readInt, type SqlOps } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../../../common/layers/nodejs/auth/NeotmsAuthGuard.js";
import { NEOTMS_PERMISSION_BILLING_REQUEST_READ, NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS } from "../../../../common/layers/nodejs/auth/NeotmsAuthorities.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { ok, runDb } from "../NeotmsResult.js";
import { mayReadErrorReports, OpenErrorReportCountOps } from "../errorreport/NeotmsErrorReport.js";
import { KakaoPendingCountOps } from "../imcsheet/NeotmsPmKakao.js";
import { canUsePmSheet } from "../pmsheet/NeotmsSheetAccess.js";
import { PROJECT_STATE_ACTIVE, PROJECT_STATE_CANCELLED, PROJECT_STATE_DONE } from "../NeotmsProjectStates.js";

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


const IS_IMC_PROJECT = `p.prj_field IN (SELECT c.code FROM sys_code c WHERE c.code_parent = 'PRJCAT' AND c.code_name = 'IMC')`;

const PersonalOps = (staffId: string): SqlOps<Omit<NeotmsBadges, "billingRequests" | "invoices" | "errorReports">> => ({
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
        WHERE p.deleted = false AND p.prj_mgr_id = :staff_id AND p.prj_state = :done
          AND neotms_project_bill_state(p.id) IS DISTINCT FROM '전체 청구 요청'
          AND neotms_project_bill_state(p.id) IS DISTINCT FROM '전체 발행') AS sales_unbilled
  `,
  parameters: [
    param("staff_id", staffId, "id"),
    param("active", PROJECT_STATE_ACTIVE),
    param("done", PROJECT_STATE_DONE),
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

const FinanceOps: SqlOps<{ billingRequests: number; invoices: number }> = {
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

export async function getBadges(caller: NeotmsCaller): Promise<ResponseData<NeotmsBadges | string>> {
  return runDb("read menu badges", async () => {
    const mine = (await pgQuery(PersonalOps(caller.staffId))).data;
    const seesBillingRequests = caller.permissions.has(NEOTMS_PERMISSION_BILLING_REQUEST_READ);
    const seesInvoices = caller.permissions.has(NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS);
    const finance = seesBillingRequests || seesInvoices ? (await pgQuery(FinanceOps)).data : null;
    // 카카오 공용시트에서 온 대기 인계도 '인계' 배지에 (팀장님 2026-12-16).
    const kakao = canUsePmSheet(caller) ? ((await pgQuery(KakaoPendingCountOps(caller.staffId))).data ?? 0) : 0;
    return ok({
      ...mine,
      handover: mine.handover + kakao,
      billingRequests: finance && seesBillingRequests ? finance.billingRequests : null,
      invoices: finance && seesInvoices ? finance.invoices : null,
      errorReports: mayReadErrorReports(caller) ? (await pgQuery(OpenErrorReportCountOps)).data : null,
    });
  });
}
