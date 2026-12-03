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

