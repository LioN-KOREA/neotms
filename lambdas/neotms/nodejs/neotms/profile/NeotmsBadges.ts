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

import { pgQuery } from "../../../../common/layers/nodejs/utils/PostgresUtils.js";
import type { NeotmsCaller } from "../../auth/NeotmsAuthGuard.js";
import { NEOTMS_PERMISSION_BILLING_REQUEST_READ, NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS } from "../../auth/NeotmsAuthorities.js";
import type { ResponseData } from "../../../../common/layers/nodejs/reqres/RequestResponse.js";
import { ok, runDb } from "../NeotmsResult.js";
import { mayReadErrorReports } from "../errorreport/NeotmsErrorReport.js";
import { OpenErrorReportCountOps } from "../errorreport/NeotmsErrorReport.dbops.js";
import { KakaoPendingCountOps } from "../imcsheet/NeotmsPmKakao.dbops.js";
import { canUsePmSheet } from "../pmsheet/NeotmsSheetAccess.js";
import { FinanceOps, NeotmsBadges, PersonalOps } from "./NeotmsBadges.dbops.js";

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
