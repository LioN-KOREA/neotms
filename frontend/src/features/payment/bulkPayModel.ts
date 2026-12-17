/**
 * 외부 제출 인보이스 검토 — 지급 처리 창의 시트 모델 (팀장님 2026-12-10) — 화면 없이 jest 로 시험한다.
 * 청구 요청 [발행 처리](bulkIssueModel.ts)와 같은 방식.
 * 줄 = 고른 인보이스 하나. 칸 = 제출자 · PO · 인보이스 금액 · 지급액(기본 = 전체 금액) · 지급일(YYYY-MM-DD).
 * 지급액이 인보이스 금액과 같으면 '전체지급', 적으면 '일부지급' 으로 처리한다.
 */

/** 인보이스 중 이 창이 쓰는 칸 (invoiceSubmission.api 의 InvoiceSubmission 과 같은 모양 — 루트 tsc·jest 가 화면 API 를 따라 들어가지 않게 따로 적음). */
export interface BulkPayInvoice {
  id: string
  submittedName: string | null
  currency: string | null
  total: string | null
  lines: { poCode: string | null; amount: string | null }[]
}

export interface BulkPayRow<R extends BulkPayInvoice = BulkPayInvoice> {
  key: string
  cells: string[]
  inv: R
}

export const PAY_COL = { submitter: 0, po: 1, total: 2, amount: 3, day: 4 } as const

const ISO = /^\d{4}-\d{2}-\d{2}$/

/** 숫자 → 세 자리 쉼표, 소수는 0 이 아닐 때만 (숫자 표시 규칙). */
export function commaNumber(n: number): string {
  return n.toLocaleString('ko-KR', { maximumFractionDigits: 3 })
}

/** 인보이스 금액 — total 이 있으면 그것, 없으면 PO 줄 금액 합 (서버 'pay' 와 같은 계산). */
export function invoiceTotal(inv: Pick<BulkPayInvoice, 'total' | 'lines'>): number {
  const t = Number(inv.total)
  if (inv.total !== null && inv.total !== '' && Number.isFinite(t)) return t
  const sum = inv.lines.reduce((a, l) => a + (Number(l.amount) || 0), 0)
  return Math.round(sum * 1000) / 1000
}

/** PO 칸 — 앞 두 개 + '외 n건'. */
export function poText(inv: Pick<BulkPayInvoice, 'lines'>): string {
  const codes = inv.lines.map((l) => l.poCode ?? '').filter(Boolean)
  return codes.slice(0, 2).join(', ') + (codes.length > 2 ? ` 외 ${String(codes.length - 2)}건` : '')
}

/** 지급액 칸에 친 글 → 숫자 (쉼표·통화 글자·공백 무시). 숫자가 아니면 null. */
export function readPayAmount(text: string): number | null {
  const s = text.replace(/[,\s원₩$€¥£]/g, '').replace(/^(KRW|USD|EUR|JPY|CNY|GBP)/i, '')
  if (s === '' || !/^-?\d+(\.\d+)?$/.test(s)) return null
  return Number(s)
}

/** 지급액 칸 다듬기 — 숫자면 쉼표 모양으로, 아니면 그대로(빨간 표시). */
export function normalizePayAmount(text: string): string {
  const n = readPayAmount(text)
  return n === null ? text : commaNumber(n)
}

export function bulkPayRows<R extends BulkPayInvoice>(invs: R[], day: string): BulkPayRow<R>[] {
  return invs.map((inv) => {
    const total = invoiceTotal(inv)
    const cur = inv.currency ? ` ${inv.currency}` : ''
    return { key: inv.id, inv, cells: [inv.submittedName ?? '', poText(inv), `${commaNumber(total)}${cur}`, commaNumber(total), day] }
  })
}

export type BulkPayAction = { action: 'pay'; day: string } | { action: 'partial'; day: string; amount: string }

/** 줄 하나를 서버 요청으로 — 지급액 = 전체면 전체지급, 적으면 일부지급. 문제가 있으면 그 까닭. */
export function payActionOf(row: BulkPayRow): BulkPayAction | string {
  const day = row.cells[PAY_COL.day] ?? ''
  if (!ISO.test(day)) return day ? '지급일을 날짜로 알아보지 못했습니다' : '지급일이 비어 있습니다'
  const amount = readPayAmount(row.cells[PAY_COL.amount] ?? '')
  if (amount === null) return '지급액을 숫자로 알아보지 못했습니다'
  if (amount <= 0) return '지급액은 0보다 커야 합니다'
  const total = invoiceTotal(row.inv)
  if (amount > total + 1e-9) return '지급액이 인보이스 금액보다 큽니다'
  if (Math.abs(amount - total) < 1e-9) return { action: 'pay', day }
  return { action: 'partial', day, amount: String(amount) }
}

/** 창 전체 읽기 — 문제 줄(bad), 일부지급 줄 수, 가장 흔한 지급일과 다른 줄 수(custom). */
export function readBulkPay(rows: BulkPayRow[]): { bad: Map<number, string>; partial: number; custom: number } {
  const bad = new Map<number, string>()
  const count = new Map<string, number>()
  let partial = 0
  rows.forEach((r, i) => {
    const a = payActionOf(r)
    if (typeof a === 'string') bad.set(i, a)
    else {
      if (a.action === 'partial') partial++
      count.set(a.day, (count.get(a.day) ?? 0) + 1)
    }
  })
  const top = Math.max(0, ...count.values())
  return { bad, partial, custom: rows.length - bad.size - top }
}
