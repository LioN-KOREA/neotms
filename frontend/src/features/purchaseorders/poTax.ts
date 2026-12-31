/**
 * 번역 PO·번역가 인보이스의 원천징수 자동 계산 (팀장님 2026-12-31).
 *
 * 세율 종류는 번역가의 소득세율(`tran_ictax`)이 정하고, 사업소득(3.3%/2.2%)의 율은 **지급일**이 정한다.
 * 계산식은 IMC·MICE PO 와 같은 `deduct` 를 쓴다. 번역 PO 의 세금 칸: po_price_sum = 세전,
 * po_tax_price = 세액, po_tax_sum = 세전 − 세액.
 *
 * 부가세 대상(팀장님 2026-12-31, 옛 TMS 방식 그대로): 세율 -10 은 부가세를 **더하고**(po_tax_price 음수),
 * 10 은 **뺀다**. 둘 다 po_tax_sum = 세전 − po_tax_price. 부가세는 홈택스 방식(10%, 원 미만 반올림 — `vatOf`).
 * 번역가의 세율이 **비어 있으면** 해외 거주자 — 떼지 않는다. 모르는 값은 계산하지 않는다(손으로 적는다).
 */
import { centsToText, deduct, toCents, whtRate } from '../imc/imc'
import { vatOf } from '../jobs/vat'

export type PoTaxKind = 'wht' | 'etc' | 'none' | 'vatAdd' | 'vatSub'

export interface PoTaxValues {
  poTax: string
  poTaxPrice: string
  poTaxSum: string
}

export const BLANK_PO_TAX: PoTaxValues = { poTax: '', poTaxPrice: '', poTaxSum: '' }

/** 옛 코드(sys_code ICTAX_000001..5) — 이름이 곧 세율이다. */
const ICTAX_CODE: Record<string, PoTaxKind> = { ICTAX_000001: 'none', ICTAX_000002: 'wht', ICTAX_000003: 'etc', ICTAX_000004: 'vatSub', ICTAX_000005: 'vatAdd' }

/** 번역가의 소득세율 또는 PO 에 저장된 po_tax → 세율 종류. 계산할 수 없으면 null. */
export function poTaxKind(rate: string | null | undefined): PoTaxKind | null {
  const t = (rate ?? '').replace(/%/g, '').trim()
  if (!t) return null
  const code = ICTAX_CODE[t]
  if (code) return code
  const n = Number(t)
  if (n === 0) return 'none'
  if (n === 3.3 || n === 2.2) return 'wht'
  if (n === 8.8) return 'etc'
  if (n === 10) return 'vatSub'
  if (n === -10) return 'vatAdd'
  return null
}

/** 번역가의 소득세율 → 종류. 비어 있으면(null·'') 해외 거주자라 'none', 아직 읽지 못했으면(undefined) null. */
export function translatorTaxKind(rate: string | null | undefined): PoTaxKind | null {
  if (rate === undefined) return null
  return (rate ?? '').trim() ? poTaxKind(rate) : 'none'
}

/** 세전(센트) → 세액(센트, 부가세를 더하는 쪽은 음수). */
function taxCents(gross: bigint, kind: PoTaxKind, day: string | null | undefined): bigint {
  if (kind === 'vatAdd') return -vatOf(gross)
  if (kind === 'vatSub') return vatOf(gross)
  return deduct(gross, kind, day).tax
}

const isKrw = (coin: string | null | undefined): boolean => ['', 'KRW'].includes((coin ?? '').trim().toUpperCase())

/**
 * 세전 금액 → 번역 PO 의 세금 세 칸. 계산할 수 없으면 null
 * (세율 종류를 모름 · 금액 없음 · 외화인데 원천징수·부가세 — 서버 `whtPatch` 와 같이 원화만 뗀다).
 */
export function poTaxOf(sum: string | null | undefined, kind: PoTaxKind | null, coin: string | null | undefined, day: string | null | undefined): PoTaxValues | null {
  const gross = toCents(sum)
  if (kind === null || gross === null || gross <= 0n) return null
  if (kind !== 'none' && !isKrw(coin)) return null
  const tax = taxCents(gross, kind, day)
  return {
    poTax: kind === 'wht' ? whtRate(day) : { etc: '8.8', vatAdd: '-10', vatSub: '10', none: '0' }[kind],
    poTaxPrice: centsToText(tax),
    poTaxSum: centsToText(gross - tax),
  }
}

export interface InvoiceTaxPo {
  poType?: string | null
  poCoinCode?: string | null
  poTax?: string | null
  poTaxPrice?: string | null
  poTaxSum?: string | null
  poPriceSum?: string | null
  poMoneyState?: string | null
  poMoneyDay?: string | null
}

/** PO 의 세전 금액 — 번역 PO 는 po_price_sum, IMC·MICE 는 po_tax_sum(po_price_sum 이 공제 후일 수 있다). */
export const poGross = (po: InvoiceTaxPo): string | null =>
  (po.poType === 'IMC' || po.poType === 'MICE' ? (po.poTaxSum ?? po.poPriceSum) : po.poPriceSum) ?? null

const coinOf = (coin: string | null | undefined): string => (coin ?? '').trim().toUpperCase() || 'KRW'

export interface InvoiceAmounts {
  /** 세전 합계. 통화가 다르거나 금액 없는 PO 가 있으면 null. */
  sub: string | null
  /** 세액 합계. 알 수 없으면 null. */
  tax: string | null
  /** 지급할 금액 = sub − tax (인보이스의 inv_sum, 인쇄의 Total). */
  total: string | null
}

/** 세전·세액 → 공제 후 금액. */
export function invoiceTotal(sub: string | null, tax: string | null | undefined): string | null {
  const s = toCents(sub)
  const t = toCents(tax)
  return s === null || t === null ? null : centsToText(s - t)
}

/**
 * 인보이스의 Sub Total · Tax · Total (팀장님 2026-12-31). 세액은 PO 마다 10원 미만 절사해 더한다(정산과 같다).
 * 지급된 PO 는 저장된 세액(세율도 세액도 없으면 번역가 것으로, 그 PO 의 지급일 기준), 미지급 PO 의 원천징수는
 * 지급일(day, 비면 오늘) 세율로 다시 계산한다. IMC·MICE 의 10(부가세 포함가에서 분리)은 떼는 돈이 아니라서 계산하지 않는다.
 * PO 에 세율이 없으면 번역 PO 는 번역가의 것(`translatorTaxKind`). 원화가 아니면 떼지 않는 경우만 계산한다.
 * 부가세를 더하는 PO 는 세액이 음수라 total = sub + 부가세.
 */
export function invoiceAmounts(pos: readonly InvoiceTaxPo[], translatorRate: string | null | undefined, coin: string | null | undefined, day: string | null | undefined): InvoiceAmounts {
  if (pos.length === 0 || pos.some((po) => coinOf(po.poCoinCode) !== coinOf(coin))) return { sub: null, tax: null, total: null }
  let gross = 0n
  for (const po of pos) {
    const g = toCents(poGross(po))
    if (g === null) return { sub: null, tax: null, total: null }
    gross += g
  }
  const sub = centsToText(gross)
  const tax = invoiceTaxOf(pos, translatorRate, coin, day)
  return { sub, tax, total: invoiceTotal(sub, tax) }
}

function invoiceTaxOf(pos: readonly InvoiceTaxPo[], translatorRate: string | null | undefined, coin: string | null | undefined, day: string | null | undefined): string | null {
  let total = 0n
  for (const po of pos) {
    const linguistic = po.poType !== 'IMC' && po.poType !== 'MICE'
    const stored = toCents(po.poTaxPrice) ?? 0n
    const own = po.poTax ? poTaxKind(po.poTax) : null
    if (po.poTax && own === null) return null
    if (!linguistic && (own === 'vatSub' || own === 'vatAdd')) return null
    /* 부가세는 지급일과 무관 — PO 에 저장된 세액이 있으면 그대로 (옛 PO 는 10원 미만 절사였다). */
    if ((own === 'vatSub' || own === 'vatAdd') && stored !== 0n) {
      total += stored
      continue
    }
    const paid = po.poMoneyState === '정산완료' || po.poMoneyState === '부분정산'
    if (paid && (po.poTax || stored !== 0n || !linguistic)) {
      total += stored
      continue
    }
    const kind = po.poTax ? own : linguistic ? translatorTaxKind(translatorRate) : null
    if (kind === 'none') continue
    if (kind === null) return null
    const gross = toCents(poGross(po))
    if (gross === null || !isKrw(coin)) return null
    total += taxCents(gross, kind, (paid && po.poMoneyDay) || day)
  }
  return centsToText(total)
}

/**
 * PO 하나의 **실제 보내는 돈** (팀장님 2026-12-31) — 정산 지급액의 기본값·부분정산 기준. 인보이스 Total 과 같은 규칙.
 * IMC·MICE 는 원천징수면 공제 후, 부가세 포함(10)이면 전액. 원화 번역 PO 의 세율을 알 수 없으면 null(직접 적는다).
 */
export function payoutOf(po: InvoiceTaxPo, translatorRate: string | null | undefined, day: string | null | undefined): string | null {
  const { sub, tax, total } = invoiceAmounts([po], translatorRate, po.poCoinCode, day)
  if (tax !== null) return total
  const linguistic = po.poType !== 'IMC' && po.poType !== 'MICE'
  return linguistic && isKrw(po.poCoinCode) ? null : sub
}

/**
 * 인보이스 Tax 옆에 적는 세율 — PO 별로 그 세율을 적용한 합이 세액과 **정확히** 같은 것. 없으면 null(역산으로 적는다).
 * PO 에 저장된 세율이 아니라 금액으로 고른다(지급일에 따라 2.2/3.3 이 달라진다).
 */
export function invoiceTaxRate(pos: readonly InvoiceTaxPo[], tax: string | null | undefined, day: string | null | undefined): string | null {
  const target = toCents(tax)
  const grosses = pos.map((po) => toCents(poGross(po)))
  if (target === null || target <= 0n || grosses.length === 0 || grosses.some((g) => g === null)) return null
  const first = whtRate(day)
  const taxAt = (gross: bigint, rate: string) =>
    rate === '10' ? vatOf(gross) : rate === '8.8' ? deduct(gross, 'etc', day).tax : deduct(gross, 'wht', rate === '2.2' ? '2027-01-01' : '2026-12-31').tax
  const rates = [first, first === '2.2' ? '3.3' : '2.2', '8.8', '10']
  return rates.find((rate) => grosses.reduce<bigint>((sum, g) => sum + taxAt(g as bigint, rate), 0n) === target) ?? null
}
