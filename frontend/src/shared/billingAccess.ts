/**
 * 청구 요청 권한 (팀장님 2026-12-04, db/027 → 2026-12-17 db/050 세부 권한으로) — 서버 `projects/NeotmsBillingRequest.ts` 와 같은 기준.
 *   * [청구 요청] 버튼: 업무 > 프로젝트 세부 권한 '청구 요청' (또는 시스템관리자).
 *   * 인보이스 확인·제출의 지급 처리: '제출된 인보이스 처리' 권한 (또는 시스템관리자).
 *   * 결제 > 청구요청 (목록·처리): 결제 > 청구 요청 메뉴 권한.
 */
import type { ProfileView } from '@/apis/neotms.types'
import {
  NEOTMS_PERMISSION_BILLING_REQUEST_READ,
  NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS,
  NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST,
  NEOTMS_PERMISSION_PROJECT_BILLING_SECTION,
  NEOTMS_PERMISSION_PROJECT_BILLING_WRITE,
  NEOTMS_PERMISSION_SETTLEMENT_READ,
} from '@/apis/neotms.authorities'
import { isSheetAdmin } from './sheetKinds'

/** L10N 역할 코드 — db/049. 프로젝트 청구 양식·청구 요청 메일 양식은 아직 이 역할 기준이다 (권한이 아니라 양식, 팀장님 2026-12-17). */
export const L10N_ROLE_CODE = 'L10N'
export const isL10nUser = (p: ProfileView | undefined): boolean => p?.roleCode === L10N_ROLE_CODE
const has = (p: ProfileView | undefined, permission: string): boolean => p?.permissions.includes(permission) ?? false
export const mayRequestBilling = (p: ProfileView | undefined): boolean => isSheetAdmin(p) || has(p, NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST)
/** 프로젝트 상세의 청구 확인·정산 확인 칸을 본다 (예전: PM 역할만 숨김). */
export const mayViewProjectBillingSection = (p: ProfileView | undefined): boolean => isSheetAdmin(p) || has(p, NEOTMS_PERMISSION_PROJECT_BILLING_SECTION)
/** 청구·정산을 적는다 — 수정 창의 [청구·정산] 탭, 상세의 등록·추가 버튼 (팀장님 2026-12-29: MICE 는 뺌). */
export const mayWriteBilling = (p: ProfileView | undefined): boolean => isSheetAdmin(p) || has(p, NEOTMS_PERMISSION_PROJECT_BILLING_WRITE)
export const mayProcessBilling = (p: ProfileView | undefined): boolean => isSheetAdmin(p) || has(p, NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS)

/**
 * 결제 > 청구 요청 화면·[발행 완료]/[반려], 결제 > 정산 확인 화면 — 역할 권한 (팀장님 2026-12-10, db/039).
 * 서버 mayHandleBillingRequests·mayHandleSettlements 와 같은 기준.
 */
export const mayHandleBillingRequests = (p: ProfileView | undefined): boolean =>
  isSheetAdmin(p) || (p?.permissions.includes(NEOTMS_PERMISSION_BILLING_REQUEST_READ) ?? false)
export const mayHandleSettlements = (p: ProfileView | undefined): boolean =>
  isSheetAdmin(p) || (p?.permissions.includes(NEOTMS_PERMISSION_SETTLEMENT_READ) ?? false)
