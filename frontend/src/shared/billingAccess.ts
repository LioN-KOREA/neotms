/**
 * 청구 요청 권한 (팀장님 2026-12-04, db/027) — 서버 `projects/NeotmsBillingRequest.ts` 의 두 기준과 같다.
 *   * [청구] 버튼: 영업담당 역할(SALES_MGR)의 모든 사람과 시스템관리자.
 *   * 결제 > 청구요청 (목록·처리): 경영지원부 소속(HR_MANAGEMENT 속성)과 시스템관리자.
 */
import type { ProfileView } from '@/apis/neotms.types'
import { NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT } from '@/apis/neotms.authorities'
import { isSheetAdmin } from './sheetKinds'

export const mayRequestBilling = (p: ProfileView | undefined): boolean => isSheetAdmin(p) || p?.roleCode === 'SALES_MGR'
export const mayProcessBilling = (p: ProfileView | undefined): boolean =>
  isSheetAdmin(p) || (p?.attributes.includes(NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT) ?? false)
