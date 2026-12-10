/**
 * 발행 처리 창의 시트 모델 (팀장님 2026-12-10) — 화면 없이 jest 로 시험한다.
 * 줄 = 고른 청구 요청 하나. 칸 = PRCODE · 청구 분류 · 금액(청구금액 / 전체금액) · 발행일(YYYY-MM-DD).
 */
/** 청구 요청 중 이 창이 쓰는 칸 (billing.api 의 BillingRequest 와 같은 모양 — 루트 tsc·jest 가 화면 API 를 따라 들어가지 않게 따로 적음). */
export interface BulkIssueReq {
  id: string
  projectId: string
  prjCode: string | null
  method: string
  amount: string
  salesTotal?: string | null
}

export interface BulkIssueRow<R extends BulkIssueReq = BulkIssueReq> {
  key: string
  cells: string[]
  req: R
}

const won = (n: number) => n.toLocaleString('ko-KR', { maximumFractionDigits: 2 })
const ISO = /^\d{4}-\d{2}-\d{2}$/

/** 금액 칸 — '청구금액 / 전체금액'(원). 전체 매출을 모르면 청구금액만. */
export function amountText(r: Pick<BulkIssueReq, 'amount' | 'salesTotal'>): string {
  const amt = Number(r.amount) || 0
  const all = Number(r.salesTotal ?? '')
  return Number.isFinite(all) && all > 0 ? `${won(amt)} / ${won(all)}` : won(amt)
}

export function bulkIssueRows<R extends BulkIssueReq>(reqs: R[], day: string): BulkIssueRow<R>[] {
  return reqs.map((req) => ({ key: req.id, req, cells: [req.prjCode ?? '', req.method, amountText(req), day] }))
}

/** 발행일 읽기 — 날짜가 아닌 줄(빈 칸 포함)은 bad, 서로 다른 날짜가 몇 줄인지(custom = 가장 흔한 날짜와 다른 줄 수). */
export function readBulkIssue(rows: BulkIssueRow[]): { bad: Map<number, string>; custom: number } {
  const bad = new Map<number, string>()
  const count = new Map<string, number>()
  rows.forEach((r, i) => {
    const d = r.cells[3] ?? ''
    if (!ISO.test(d)) bad.set(i, d ? '날짜로 알아보지 못했습니다' : '발행일이 비어 있습니다')
    else count.set(d, (count.get(d) ?? 0) + 1)
  })
  const top = Math.max(0, ...count.values())
  const valid = rows.length - bad.size
  return { bad, custom: valid - top }
}
