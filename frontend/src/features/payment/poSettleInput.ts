/**
 * 선택한 PO 정산 입력 규칙 (팀장님 2026-12-21).
 *
 * - 지급액 기본값 = **실제 보내는 돈**(`poTax.ts` `payoutOf`, PO 통화 — 팀장님 2026-12-31). 지급일 기본값 = 창 위쪽의 지급일.
 * - 적은 지급액이 그 금액에 못 미치면 **부분정산**, 같거나 넘으면 정산완료.
 * - 지급액은 0 보다 커야 한다(비우거나 0 이면 정산할 수 없음).
 */
import { MONEY_STATE_PAID, MONEY_STATE_PARTIAL } from '../../apis/neotms.codes'
import { decimalCompare, toDecimalInput } from '../../shared/utils/money'

export interface SettleItem {
  id: string
  day: string
  price: string
  state: string
}

/** 지급액이 쓸 수 있는 값인지 (0 보다 큼). */
export const isValidSettlePrice = (price: string): boolean => {
  const p = toDecimalInput(price)
  return p !== null && (decimalCompare(p, '0') ?? 0) > 0
}

/** 지급액이 총액에 못 미치면 부분정산, 아니면 정산완료. 총액을 모르면 정산완료. */
export const settleStateFor = (price: string, total: string | null | undefined): string => {
  const p = toDecimalInput(price)
  if (p === null || !total) return MONEY_STATE_PAID
  return (decimalCompare(p, total) ?? 0) < 0 ? MONEY_STATE_PARTIAL : MONEY_STATE_PAID
}

/** 한 PO 의 정산 입력 — 고친 값(overrides)이 있으면 그것, 없으면 기본값(위 지급일 · 총액). */
export const settleItemFor = (
  row: { id: string },
  topDay: string,
  payout: (day: string) => string | null,
  override?: { day?: string; price?: string },
): SettleItem => {
  const day = override?.day ?? topDay
  const due = payout(day)
  const price = override?.price ?? due ?? ''
  return { id: row.id, day, price, state: settleStateFor(price, due) }
}
