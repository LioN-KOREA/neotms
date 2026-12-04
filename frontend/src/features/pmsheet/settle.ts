/**
 * 영업 업무 워크시트의 정산 칸 (팀장님 2026-12-03, 2026-12-04 청구·정산으로 바뀜).
 *
 * 정산 칸은 프로젝트 청구·정산 줄(db/026 project_billing)을 보여 주기만 한다 — 고치는 곳은 프로젝트 창의
 * [청구·정산] 탭. 첫 줄은 청구(`12/03 발행`), 둘째 줄은 정산(`12/10 계좌송금`). 일부 금액이면 금액을 붙인다.
 * 가져오는 것이 없다(서버 테스트가 그대로 시험한다).
 */

/** 청구 방식 (db/026 kind='bill'). */
export const BILL_METHODS = ['세금계산서', '나라빌', '현금영수증'] as const
/** 정산 방식 (db/026 kind='settle'). */
export const SETTLE_METHODS = ['카드결제', '계좌송금'] as const
export type BillMethod = (typeof BILL_METHODS)[number]
export type SettleMethod = (typeof SETTLE_METHODS)[number]

/** 청구·정산 탭의 '여부' 목록 글자 (팀장님 2026-12-04). */
export const BILL_LABELS: Record<BillMethod, string> = { 세금계산서: '세금계산서 발행', 나라빌: '나라빌 청구', 현금영수증: '현금영수증 발행' }
export const SETTLE_LABELS: Record<SettleMethod, string> = { 카드결제: '카드결제', 계좌송금: '계좌송금' }

/** 시트 정산 칸의 짧은 글자. */
const SHEET_WORDS: Record<string, string> = { 세금계산서: '발행', 나라빌: '나라빌 청구', 현금영수증: '현금영수증', 카드결제: '카드결제', 계좌송금: '계좌송금' }

export interface BillingLineLike {
  kind: string
  method: string
  day: string | null
  amount: string | null
}

const mmdd = (day: string | null | undefined) => {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(day ?? '')
  return m ? `${m[1]!}/${m[2]!}` : ''
}

const won = (amount: string | null) => {
  if (amount === null || amount === '') return ''
  const n = Number(amount)
  return Number.isFinite(n) ? n.toLocaleString('ko-KR', { maximumFractionDigits: 2 }) : amount
}

/** 한 줄 — `12/03 발행` (일부 금액이면 `12/03 발행 1,000,000`). */
export function billingLineText(l: BillingLineLike): string {
  return [mmdd(l.day), SHEET_WORDS[l.method] ?? l.method, won(l.amount)].filter(Boolean).join(' ')
}

/** 정산 칸 글자 — 청구 줄들(` · ` 로 이어서) + 줄바꿈 + 정산 줄들. 없으면 ''. */
export function settleCellText(lines: readonly BillingLineLike[] | undefined): string {
  const bills = (lines ?? []).filter((l) => l.kind === 'bill').map(billingLineText)
  const settles = (lines ?? []).filter((l) => l.kind === 'settle').map(billingLineText)
  return [bills.join(' · '), settles.join(' · ')].filter(Boolean).join('\n')
}

/** 정산·선결제 판단에 쓰는 행 값 (PmSheetRow 의 일부). */
export interface SettleFacts {
  billing?: readonly BillingLineLike[]
  settleLeft?: string | null
  /** 정산상태 (db/027, 서버 계산 — 선결제 소진 포함): null=미정산 · 일부 정산 · 전체 정산. */
  settleState?: string | null
  /** 마지막 정산일. */
  settleDay?: string | null
  prepays?: readonly { id: string; code: string }[]
  prjPrepayShort?: string | null
}

/**
 * 선결제 소진 모양 (팀장님 2026-12-03):
 *   * 'full'    — 선결제로 다 소진 (더 받을 금액 0)
 *   * 'partial' — 일부만 선결제, 나머지는 따로 정산해야 한다 (더 받을 금액 > 0)
 *   * null      — 선결제를 쓰지 않는 프로젝트
 */
export function prepayUse(r: SettleFacts): 'full' | 'partial' | null {
  if (!r.prepays?.length) return null
  const short = Number(r.prjPrepayShort ?? 0)
  return Number.isFinite(short) && short > 0 ? 'partial' : 'full'
}

/**
 * 영업 시트 아카이빙 범위 (팀장님 2026-12-03, 2026-12-04 정산 잔액 기준으로).
 *   * 'settled' — 정산 완료: 정산 줄이 있고 정산 잔액이 0 이하 (선결제 소진분은 정산된 것으로 본다)
 *   * 'prepay'  — 선결제로 다 소진한 프로젝트
 */
export function salesArchiveKind(r: SettleFacts): 'settled' | 'prepay' | null {
  if (prepayUse(r) === 'full') return 'prepay'
  if (r.settleState === '전체 정산') return 'settled'
  return null
}

/**
 * 영업 시트 정산 칸 글자 (팀장님 2026-12-04 2차).
 *   * 선결제 프로젝트: 칸 앞의 [선] 단추 뒤에 붙는 말 — '전체 정산' / '일부 정산' (그리는 쪽이 '·' 를 붙인다).
 *   * 그 밖: 마지막 정산일 + 정산상태 — '12/10 전체 정산', 정산이 없으면 '미정산'.
 */
export function settleSheetText(r: SettleFacts): string {
  if (r.prepays?.length) return r.settleState ?? (prepayUse(r) === 'full' ? '전체 정산' : '일부 정산')
  if (!r.settleState) return '미정산'
  return [mmdd(r.settleDay), r.settleState].filter(Boolean).join(' ')
}
