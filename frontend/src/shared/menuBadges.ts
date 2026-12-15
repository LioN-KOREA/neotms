/**
 * 메뉴 숫자 배지 (팀장님 2026-12-10) — 어느 메뉴에 어떤 숫자를 다는가.
 *
 * 숫자는 서버 GET /api/v0/me/badges 가 센다(lambdas/neotms/nodejs/neotms/profile/NeotmsBadges.ts).
 * - 업무 워크시트(나의 업무): PM 인계 대기 + PM 끼리 인보이스 확인요청 + 영업 미인계 진행 프로젝트 + 영업 미청구(일부 청구 포함) 납품 프로젝트
 * - 업무 > 인보이스 확인·제출: 내게 온 인보이스 확인요청 (찾아가기 쉽게 — 워크시트 숫자에도 들어 있다)
 * - 결제 > 청구 요청 / 결제 > 번역가 인보이스: 경영지원부(역할 '경지부')만, 처리 안 한 건
 * - 운영관리 > 오류보고: 오류보고 권한이 있는 사람만, 처리 안 한 보고 (2026-12-15)
 * - 레일 묶음(업무 워크시트·업무·결제 …): 그 묶음의 메뉴 숫자 합계
 *
 * 테스트가 import 하므로 '@/' 경로·DOM 을 쓰지 않는다.
 */

export type MenuBadgeCounts = {
  handover: number
  invoiceConfirm: number
  salesUnhanded: number
  salesUnbilled: number
  billingRequests: number | null
  invoices: number | null
  /** 처리 안 한 오류 보고 — 오류보고 권한이 없으면 null (옛 서버는 보내지 않음). */
  errorReports?: number | null
}

/** 메뉴 경로 하나의 숫자. 배지가 없는 메뉴는 0. */
export function badgeForPath(counts: MenuBadgeCounts | undefined, path: string): number {
  if (!counts) return 0
  switch (path) {
    case '/workspace':
      return counts.handover + counts.invoiceConfirm + counts.salesUnhanded + counts.salesUnbilled
    case '/invoice-submissions':
      return counts.invoiceConfirm
    case '/payment/billing-requests':
      return counts.billingRequests ?? 0
    case '/payment/invoices':
      return counts.invoices ?? 0
    case '/admin/error-reports':
      return counts.errorReports ?? 0
    default:
      return 0
  }
}

/** 레일 묶음의 숫자 = 그 묶음에 보이는 메뉴 숫자의 합. */
export function badgeForGroup(counts: MenuBadgeCounts | undefined, paths: readonly string[]): number {
  return paths.reduce((sum, p) => sum + badgeForPath(counts, p), 0)
}

/** 배지 글자 — 0 이면 null(배지 없음), 99 넘으면 '99+'. */
export function badgeText(n: number): string | null {
  if (!(n > 0)) return null
  return n > 99 ? '99+' : String(n)
}

/** 배지에 마우스를 올렸을 때 보이는 설명. */
export function badgeTitle(counts: MenuBadgeCounts | undefined, path: string): string | undefined {
  if (!counts) return undefined
  const parts: string[] = []
  const add = (n: number | null, label: string) => {
    if (n && n > 0) parts.push(`${label} ${n.toLocaleString('ko-KR')}건`)
  }
  if (path === '/workspace') {
    add(counts.handover, '인계 확인 대기')
    add(counts.invoiceConfirm, '인보이스 확인요청')
    add(counts.salesUnhanded, '인계 안 된 진행 프로젝트')
    add(counts.salesUnbilled, '청구 요청 안 한 납품 프로젝트')
  } else if (path === '/invoice-submissions') add(counts.invoiceConfirm, '인보이스 확인요청')
  else if (path === '/payment/billing-requests') add(counts.billingRequests, '처리 안 한 청구 요청')
  else if (path === '/payment/invoices') add(counts.invoices, '처리 안 한 인보이스')
  else if (path === '/admin/error-reports') add(counts.errorReports ?? null, '처리 안 한 오류 보고')
  return parts.length ? parts.join(' · ') : undefined
}
