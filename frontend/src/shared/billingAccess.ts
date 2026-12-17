/**
 * 청구 요청 권한 (팀장님 2026-12-04, db/027) — 서버 `projects/NeotmsBillingRequest.ts` 의 두 기준과 같다.
 *   * [청구] 버튼: 영업담당 역할(SALES_MGR)의 모든 사람과 시스템관리자.
 *   * 결제 > 청구요청 (목록·처리): 경영지원부 소속(HR_MANAGEMENT 속성)과 시스템관리자.
 */
import type { ProfileView } from '@/apis/neotms.types'
import {
  NEOTMS_PERMISSION_BILLING_REQUEST_READ,
  NEOTMS_PERMISSION_SETTLEMENT_READ,
  NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT,
} from '@/apis/neotms.authorities'
import { isSheetAdmin } from './sheetKinds'

/** L10N 역할 코드 — db/049. 청구 요청·프로젝트 청구·청구 요청 메일 양식이 이 역할 기준이다 (팀장님 2026-12-17). */
export const L10N_ROLE_CODE = 'L10N'
export const isL10nUser = (p: ProfileView | undefined): boolean => p?.roleCode === L10N_ROLE_CODE
export const mayRequestBilling = (p: ProfileView | undefined): boolean => isSheetAdmin(p) || p?.roleCode === 'SALES_MGR' || isL10nUser(p)
export const mayProcessBilling = (p: ProfileView | undefined): boolean =>
  isSheetAdmin(p) || (p?.attributes.includes(NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT) ?? false)

/**
 * 결제 > 청구 요청 화면·[발행 완료]/[반려], 결제 > 정산 확인 화면 — 역할 권한 (팀장님 2026-12-10, db/039).
 * 서버 mayHandleBillingRequests·mayHandleSettlements 와 같은 기준. (mayProcessBilling 은 인보이스 확인·제출의 경영지원부 칸에만 남는다.)
 */
export const mayHandleBillingRequests = (p: ProfileView | undefined): boolean =>
  isSheetAdmin(p) || (p?.permissions.includes(NEOTMS_PERMISSION_BILLING_REQUEST_READ) ?? false)
export const mayHandleSettlements = (p: ProfileView | undefined): boolean =>
  isSheetAdmin(p) || (p?.permissions.includes(NEOTMS_PERMISSION_SETTLEMENT_READ) ?? false)
