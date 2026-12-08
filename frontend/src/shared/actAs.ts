/**
 * 계정 전환 (팀장님 2026-12-08) — 시스템관리자가 다른 사용자 계정으로 화면을 써 보는 기능.
 *
 * 고른 계정 번호는 이 탭의 sessionStorage 에만 둔다(탭을 닫으면 풀린다). API 를 부를 때마다
 * `X-Neotms-Act-As` 헤더로 보내고, 서버가 매번 진짜 로그인한 사람이 시스템관리자인지 다시 본다
 * (lambdas/.../auth/NeotmsAuthGuard.ts resolveActAs). 헤더는 요청일 뿐 권한이 아니다.
 */
const KEY = 'neotms.actAs'

export interface ActAs {
  staffId: string
  name: string
}

export function readActAs(): ActAs | null {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<ActAs>
    return typeof v.staffId === 'string' && /^\d{1,19}$/.test(v.staffId) ? { staffId: v.staffId, name: v.name ?? '' } : null
  } catch {
    return null
  }
}

/** 전환하고 첫 화면부터 다시 연다 — 앞 계정의 화면·캐시가 남지 않게. */
export function switchTo(target: ActAs): void {
  sessionStorage.setItem(KEY, JSON.stringify(target))
  window.location.assign('/')
}

/** 원래 시스템관리자 계정으로 돌아간다. */
export function switchBack(): void {
  sessionStorage.removeItem(KEY)
  window.location.assign('/')
}

/** 서버가 전환을 거절했을 때 — 저장만 지운다(화면은 그대로). */
export function forgetActAs(): void {
  sessionStorage.removeItem(KEY)
}
