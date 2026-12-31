/**
 * 번역 PO·번역가 인보이스의 원천징수 자동 계산 (팀장님 2026-12-31).
 *
 * 세율 종류는 번역가의 소득세율(`tran_ictax`)이 정하고, 사업소득(3.3%/2.2%)의 율은 **지급일**이 정한다.
 * 계산식은 IMC·MICE PO 와 같은 `deduct` 를 쓴다. 번역 PO 의 세금 칸: po_price_sum = 세전,
 * po_tax_price = 세액, po_tax_sum = 세전 − 세액.
 *
 * 10·-10·빈 값·모르는 값은 규칙이 정해지지 않아 계산하지 않는다(손으로 적는다).
 */
import { centsToText, deduct, toCents, whtRate } from '../imc/imc'

export type PoTaxKind = 'wht' | 'etc' | 'none'

export interface PoTaxValues {
  poTax: string
  poTaxPrice: string
  poTaxSum: string
}

export const BLANK_PO_TAX: PoTaxValues = { poTax: '', poTaxPrice: '', poTaxSum: '' }

/** 옛 코드(sys_code ICTAX_000001..3) — 이름이 곧 세율이다. */
const ICTAX_CODE: Record<string, PoTaxKind> = { ICTAX_000001: 'none', ICTAX_000002: 'wht', ICTAX_000003: 'etc' }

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
  return null
}

const isKrw = (coin: string | null | undefined): boolean => ['', 'KRW'].includes((coin ?? '').trim().toUpperCase())

/**
 * 세전 금액 → 번역 PO 의 세금 세 칸. 계산할 수 없으면 null
 * (세율 종류를 모름 · 금액 없음 · 외화인데 원천징수 — 서버 `whtPatch` 와 같이 원화만 뗀다).
 */
export function poTaxOf(sum: string | null | undefined, kind: PoTaxKind | null, coin: string | null | undefined, day: string | null | undefined): PoTaxValues | null {
  const gross = toCents(sum)
  if (kind === null || gross === null || gross <= 0n) return null
  if (kind !== 'none' && !isKrw(coin)) return null
  const { tax, after } = deduct(gross, kind, day)
  return {
    poTax: kind === 'wht' ? whtRate(day) : kind === 'etc' ? '8.8' : '0',
    poTaxPrice: centsToText(tax),
    poTaxSum: centsToText(after),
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
 * 지급일(day, 비면 오늘) 세율로 다시 계산한다. 부가세 공제(10)는 떼는 돈이 아니라서 계산하지 않는다.
 * PO 에 세율이 없으면 번역 PO 는 번역가의 것. 원화가 아니면 떼지 않는 경우만 계산한다.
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
    /* 10·-10 은 규칙이 정해지지 않았다 (지급된 것도). */
    if (po.poTax && poTaxKind(po.poTax) === null) return null
    const paid = po.poMoneyState === '정산완료' || po.poMoneyState === '부분정산'
    if (paid && (po.poTax || stored !== 0n || !linguistic)) {
      total += stored
      continue
    }
    const kind = poTaxKind(po.poTax || (linguistic ? translatorRate : null))
    if (kind === 'none') continue
    if (kind === null) return null
    const gross = toCents(poGross(po))
    if (gross === null || !isKrw(coin)) return null
    total += deduct(gross, kind, (paid && po.poMoneyDay) || day).tax
  }
  return centsToText(total)
}
