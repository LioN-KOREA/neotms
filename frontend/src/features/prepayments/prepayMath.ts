/*
 * 선결제 계산 (팀장님 2026-11-30) — 화면과 테스트가 같이 쓰는 순수 함수. 별칭(@/) 가져오기를 두지 않는다.
 */
import type { PrepaymentRow } from '../../apis/neotms.types'

/** 남은 잔액 = 합계 − 충당액 (0 아래로 가지 않는다). */
export const prepayBalance = (p: Pick<PrepaymentRow, 'totalAmount' | 'usedAmount'>): number =>
  Math.max(0, Number(p.totalAmount) - Number(p.usedAmount))

/** 소진율(%) — 최대 100. 합계가 0 이면 0. */
export const prepayRate = (p: Pick<PrepaymentRow, 'totalAmount' | 'usedAmount'>): number => {
  const total = Number(p.totalAmount)
  return total > 0 ? Math.min(100, Math.round((Number(p.usedAmount) / total) * 1000) / 10) : 0
}

/**
 * 진행 상태 (팀장님 2026-12-03) — 소진액으로 저절로 정해진다 (따로 고르지 않는다).
 *   등록: 소진액 0 · 소진 중: 0 도 전체도 아님 · 소진완료: 소진액 ≥ 선결제액.
 */
export const PREPAY_STATES = ['등록', '소진 중', '소진완료'] as const
export type PrepayState = (typeof PREPAY_STATES)[number]
export const prepayState = (p: Pick<PrepaymentRow, 'totalAmount' | 'usedAmount'>): PrepayState => {
  const used = Number(p.usedAmount) || 0
  const total = Number(p.totalAmount) || 0
  if (used <= 0) return '등록'
  return used >= total ? '소진완료' : '소진 중'
}

/** 원 단위 금액 표시 — 소수점은 버리지 않고 남는 .00 만 뺀다. */
export const won = (v: string | number | null | undefined): string => {
  if (v === null || v === undefined || v === '') return ''
  const n = Number(v)
  if (!Number.isFinite(n)) return String(v)
  return n.toLocaleString('ko-KR', { maximumFractionDigits: 2 })
}

/** 공급가에서 세액 10% (원 미만 반올림). */
export const vatOf = (supply: string): string => {
  const n = Number(supply.replace(/,/g, ''))
  return Number.isFinite(n) && supply.trim() !== '' ? String(Math.round(n * 0.1)) : ''
}

export interface PrepayPick {
  id: string
  code: string
  name: string
  /** 고를 때의 잔액(원). 이미 연결돼 있던 값이면 모를 수 있다. */
  balance: number | null
}

export const pickOf = (r: PrepaymentRow): PrepayPick => ({
  id: r.id,
  code: r.prepayCode,
  name: r.prepayName,
  balance: prepayBalance(r),
})

/**
 * 저장 전 알림 문구 — 작업 금액이 잔액보다 크면. 크지 않으면 null.
 * (잔액을 모르는 경우 — 이미 연결돼 있던 선결제 — 에는 묻지 않는다.)
 */
export function prepayShortNotice(balance: number | null, amount: number): string | null {
  if (balance === null || !(amount > balance)) return null
  const fmt = (n: number) => `₩${n.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}`
  return `선결제 잔액 ${fmt(balance)} < 작업 금액 ${fmt(amount)} — ${fmt(amount - balance)} 은(는) 추가 정산이 필요합니다. 연결할까요?`
}
