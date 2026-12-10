/**
 * 청구 요청 창의 계산 (팀장님 2026-12-04, db/027). 가져오는 것이 없다 — 서버 쪽 테스트가 그대로 시험한다.
 *   * 청구할 금액(due) = 매출액 − 선결제 소진액 (0 아래로 내려가지 않음)
 *   * 남은 금액(left)  = due − 이미 한 요청(반려 제외) — 청구액의 기본값이자 최댓값
 *   * 부가세 어림 = 청구액 × (작업 세액 합 / 공급가 합), 작업이 없으면 10%. 원 단위 반올림 (서버 목록과 같은 식).
 */
const round2 = (n: number) => Math.round(n * 100) / 100

export function requestDefaults(b: { salesTotal: string; prepayCovered: string; requested: string }): { due: number; requested: number; left: number } {
  const due = Math.max(0, round2(Number(b.salesTotal) - Number(b.prepayCovered)))
  const requested = round2(Number(b.requested) || 0)
  return { due, requested, left: Math.max(0, round2(due - requested)) }
}

export function vatOfRequest(amount: number, b: { salesTotal: string; salesVat: string }): number {
  const sales = Number(b.salesTotal) || 0
  const ratio = sales > 0 ? (Number(b.salesVat) || 0) / sales : 0.1
  return Math.round(amount * ratio)
}

/** 청구상태·정산상태 표시 — 없으면 미청구·미정산. */
export const billStateText = (s: string | null | undefined): string => s || '미청구'
export const settleStateText = (s: string | null | undefined): string => s || '미정산'

/**
 * 프로젝트 정보란의 청구·정산 금액 (팀장님 2026-12-04) — '청구액/전체매출액', '입금액/전체매출액'.
 *   * 전체매출액 = 작업 공급가 합 (취소 제외).
 *   * 청구액 = 발행된 금액(청구 줄 + 카드결제) + 선결제 소진액 — 선결제로 받은 몫은 따로 청구하지 않으므로 청구된 것으로 본다.
 *   * 입금액 = 정산 줄 합 + 선결제 소진액.   금액 없는 옛 '전액' 줄이 있으면 전부.
 *   * 청구 유형 = 발행된 청구 줄의 방식(세금계산서·나라빌·현금영수증). 아직 발행이 없으면 요청(반려 제외)의 방식.
 */
export interface MoneyFacts {
  sales: number
  billed: number
  settled: number
  billTypes: string[]
}

type FactsInput = {
  salesTotal: string
  prepayCovered: string
  lines: { kind: string; method: string; amount: string | null }[]
  requests?: { method: string; state: string }[]
}

export function projectMoneyFacts(b: FactsInput): MoneyFacts {
  const sales = round2(Number(b.salesTotal) || 0)
  const covered = round2(Number(b.prepayCovered) || 0)
  const due = Math.max(0, round2(sales - covered))
  const sum = (pick: (l: FactsInput['lines'][number]) => boolean) => {
    const ls = b.lines.filter(pick)
    if (ls.length === 0) return 0
    return ls.some((l) => l.amount === null || l.amount === '') ? due : round2(ls.reduce((a, l) => a + (Number(l.amount) || 0), 0))
  }
  const billed = round2(covered + sum((l) => l.kind === 'bill' || (l.kind === 'settle' && l.method === '카드결제')))
  const settled = round2(covered + sum((l) => l.kind === 'settle'))
  const BILL_TYPES = ['세금계산서', '나라빌', '현금영수증']
  const issued = BILL_TYPES.filter((m) => b.lines.some((l) => l.kind === 'bill' && l.method === m))
  const asked = BILL_TYPES.filter((m) => (b.requests ?? []).some((r) => r.state !== '반려' && r.method === m))
  return { sales, billed, settled, billTypes: issued.length > 0 ? issued : asked }
}

/** 색: 다 됐으면 초록, 일부면 주황, 0 이면 원래 글자색. */
export function progressColor(done: number, sales: number): string | undefined {
  if (done <= 0) return undefined
  return sales > 0 && done >= sales - 0.001 ? '#1e8e3e' : '#EC9820'
}

/** 처리 결과 한 줄 — 표와 엑셀이 같이 쓴다. */
export function resultText(r: { state: string; method: string; rejectReason: string | null; issuedDay: string | null; issueNo: string | null; paidDay: string | null; paidAmount: string | null }): string {
  const parts: string[] = []
  if (r.state === '반려') parts.push(`반려: ${r.rejectReason ?? ''}`)
  if (r.issuedDay) parts.push(`${r.method === '카드결제' ? '결제' : '발행'} ${r.issuedDay}${r.issueNo ? ` (${r.issueNo})` : ''}`)
  if (r.paidDay && r.method !== '카드결제') parts.push(`입금 ${r.paidDay} ${Number(r.paidAmount ?? 0).toLocaleString('ko-KR', { maximumFractionDigits: 2 })}원`)
  return parts.join(' · ')
}

/** 청구 확인 상태 (팀장님 2026-12-07) — 요청 / 처리완료(발행·입금) / 반려. */
export function requestStateText(state: string): string {
  return state === '발행' || state === '입금' ? '처리완료' : state
}

/**
 * 부가세 포함 금액 → 공급가 (청구 요청 창의 부·포 입력, 팀장님 2026-12-10).
 * 세액 = 포함 금액 × 세율/(1+세율) 반올림(홈택스 방식), 공급가 = 포함 금액 − 세액. 세율은 vatOfRequest 와 같다.
 */
export function supplyOfTotal(total: number, b: { salesTotal: string; salesVat: string }): number {
  const sales = Number(b.salesTotal) || 0
  const ratio = sales > 0 ? (Number(b.salesVat) || 0) / sales : 0.1
  return total - Math.round((total * ratio) / (1 + ratio))
}
