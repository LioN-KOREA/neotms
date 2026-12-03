/**
 * 영업 업무 워크시트의 정산 칸 (팀장님 2026-12-03) — 프로젝트의 결제 방식·정산일 ↔ `MM/DD 발행` 글자.
 * 가져오는 것이 없다(서버 테스트가 그대로 시험한다).
 */
export type PayMethod = '세금계산서' | '카드결제' | '나라빌'
/** 정산 결제 방식 → 시트 글자 (팀장님 2026-12-03). */
export const PAY_WORDS: Record<string, string> = { 세금계산서: '발행', 카드결제: '카드결제', 나라빌: '나라빌 청구' }
/** 정산 칸 고르기 목록 (날짜 앞은 사람이 적는다). */
export const SETTLE_OPTIONS = ['발행', '카드결제', '나라빌 청구']

/** 정산 칸 글자 — `MM/DD 발행` (날짜만·방식만도 그대로). */
export function settleText(method: string | null | undefined, day: string | null | undefined): string {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(day ?? '')
  const d = m ? `${m[1]!}/${m[2]!}` : ''
  const w = method ? (PAY_WORDS[method] ?? method) : ''
  return [d, w].filter(Boolean).join(' ')
}

/**
 * 정산 칸에 적은 글자 → 결제 방식·정산일. 날짜는 `parseDate`(시트 날짜 읽기)로.
 * '발행'·'세금계산서' → 세금계산서, '카드'·'카드결제' → 카드결제, '나라빌'·'나라빌 청구' → 나라빌.
 */
export function parseSettle(
  text: string,
  parseDate: (t: string) => { ok: true; value: string } | { ok: false; reason: string },
): { ok: true; method: PayMethod | null; day: string | null } | { ok: false; reason: string } {
  const t = text.trim()
  if (t === '') return { ok: true, method: null, day: null }
  const m = /^([0-9][0-9./-]*(?:\([^)]*\))?)?\s*(.*)$/.exec(t)
  const datePart = (m?.[1] ?? '').trim()
  const word = (m?.[2] ?? '').replace(/\s+/g, '')
  let method: PayMethod | null = null
  if (word === '') method = null
  else if (word === '발행' || word.startsWith('세금계산서')) method = '세금계산서'
  else if (word.startsWith('카드')) method = '카드결제'
  else if (word.startsWith('나라빌')) method = '나라빌'
  else return { ok: false, reason: `'${text}' — 정산은 '12/03 발행', '12/03 카드결제', '12/03 나라빌 청구' 처럼 적어 주세요.` }
  let day: string | null = null
  if (datePart) {
    const d = parseDate(datePart)
    if (!d.ok) return d
    day = d.value || null
  }
  return { ok: true, method, day }
}

/** 정산·선결제 판단에 쓰는 행 값 (PmSheetRow 의 일부). */
export interface SettleFacts {
  prjPayMethod?: string | null
  prjPayDay?: string | null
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
 * 영업 시트 아카이빙 범위 (팀장님 2026-12-03).
 *   * 'settled' — 정산 완료: 계산서 발행·카드 결제·나라빌 청구에 날짜까지 적힌 프로젝트 (선결제 일부 소진이면 나머지를 이렇게 정산한 것)
 *   * 'prepay'  — 선결제로 다 소진한 프로젝트
 */
export function salesArchiveKind(r: SettleFacts): 'settled' | 'prepay' | null {
  if (prepayUse(r) === 'full') return 'prepay'
  if ((r.prjPayMethod === '세금계산서' || r.prjPayMethod === '카드결제' || r.prjPayMethod === '나라빌') && !!r.prjPayDay) return 'settled'
  return null
}
