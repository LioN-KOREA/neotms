/** 인보이스 확인·제출 화면 도우미 (팀장님 2026-12-07) — 순수 함수, 시험도 쓴다. */
import type { InvoiceLine, InvoicePoMatch, InvoiceSubmission } from '@/apis/invoiceSubmission.api'
import type { InvoiceItem } from './invoiceParse'

/** 1,383.291 · 485.75 · 1,500 — 쉼표, 소수는 0 이 아닐 때만 (셋째 자리까지). 통화가 있으면 앞에. */
export function formatAmount(value: string | number | null | undefined, currency: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '-'
  const n = Number(value)
  if (!Number.isFinite(n)) return String(value)
  const text = n.toLocaleString('en-US', { maximumFractionDigits: 3 })
  return currency ? `${currency} ${text}` : text
}

/** 인보이스 금액 − PO 금액. 어느 쪽이든 모르면 null. */
export function lineDiff(l: Pick<InvoiceLine, 'amount' | 'poAmount'>): number | null {
  if (l.amount === null || l.poAmount === null) return null
  return Math.round((Number(l.amount) - Number(l.poAmount)) * 1000) / 1000
}

export function linesSum(sub: Pick<InvoiceSubmission, 'lines'>): number {
  return Math.round(sub.lines.reduce((a, l) => a + (Number(l.amount) || 0), 0) * 1000) / 1000
}

export const allConfirmed = (sub: Pick<InvoiceSubmission, 'lines'>) => sub.lines.length > 0 && sub.lines.every((l) => l.confirmState === '확인')

export interface MatchedLine {
  item: InvoiceItem
  po: InvoicePoMatch
}

export interface MatchResult {
  lines: MatchedLine[]
  /** 앞 글자가 있었는데 PO 가 없는 번호. */
  missing: string[]
  /** 번호만인데 PO 가 여럿이라 고르지 못한 것. */
  ambiguous: { code: string; poCodes: string[] }[]
}

/**
 * 읽은 번호 + 서버가 찾은 PO → 줄. 번호만(6자리)인 것은 PO 가 딱 하나일 때만 쓴다, 없으면 조용히 버린다
 * (계좌·번호 조각일 수 있으므로). 같은 PO 가 두 번 나오면 금액을 더한다.
 */
export function matchLines(items: InvoiceItem[], found: InvoicePoMatch[]): MatchResult {
  const lines: MatchedLine[] = []
  const missing: string[] = []
  const ambiguous: MatchResult['ambiguous'] = []
  for (const item of items) {
    const hits = found.filter((f) => f.code === item.code)
    if (hits.length === 0) {
      if (item.prefixed) missing.push(item.code)
      continue
    }
    if (hits.length > 1) {
      ambiguous.push({ code: item.code, poCodes: hits.map((h) => h.poCode) })
      continue
    }
    const po = hits[0]
    if (!po) continue
    const same = lines.find((l) => l.po.poId === po.poId)
    if (same) {
      if (item.amount !== null) same.item = { ...same.item, amount: (same.item.amount ?? 0) + item.amount }
      continue
    }
    lines.push({ item, po })
  }
  return { lines, missing, ambiguous }
}
