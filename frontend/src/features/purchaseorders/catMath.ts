/**
 * PO 의 'CAT 분량' 표 계산 (팀장님 2026-11-25). 화면(`CatTable.tsx`)과 시험이 같이 쓴다 —
 * 그래서 `@/` 별칭 없이 쓴다(루트 tsc 가 시험에서 읽을 때 별칭을 못 푼다).
 *
 * - 구간: 반복 / 100% / 95% / 85% / 75% / 50% / 일치없음
 * - 소계 = 단어 × 가중치(%) 를 소수 첫째 자리에서 반올림한 정수, 합계 = 소계의 합
 * - 가중치는 이 표에서 고칠 수 없다. 번역가에게 저장된 값을 쓴다(db/054, 번역가 등록 창의
 *   'CAT 가중치'). 정해 둔 것이 없으면 **전부 0** 이다 — '[거래처] Taijia' 만 예외다.
 */

export const CAT_BANDS = ['반복', '100%', '95%', '85%', '75%', '50%', '일치없음'] as const

/**
 * 가중치를 정해 두지 않은 번역가의 값 — **전부 0** (팀장님 2026-12-18).
 *
 * 한동안 `[10, 0, 30, 30, 30, 30, 100]` 이 여기 박혀 있었고, 그건 기본값이 아니라 **번역가 한
 * 명의 설정**이었다. 레거시를 조회했을 때 그 숫자를 가진 행이 보였던 것은 그 사람의 값이기
 * 때문이고, 그걸 모두의 기본값으로 읽은 것이 잘못이었다.
 *
 * 0 이면 CAT 합계가 0 이 된다. 그게 맞다 — 가중치를 정하지 않은 번역가에게 남의 할인표를 조용히
 * 적용하는 것보다, 물량이 0 으로 나와서 "이 번역가의 가중치를 먼저 정하라" 고 드러나는 쪽이 낫다.
 * PO 등록 창이 그 상태를 글로도 알려 준다.
 */
export const DEFAULT_CAT_WEIGHTS: readonly number[] = [0, 0, 0, 0, 0, 0, 0]

/**
 * 번역가 '[거래처] Taijia' 의 가중치.
 *
 * 이것도 **한 사람의 설정이 코드에 박혀 있는 것**이고, 위와 같은 잘못이다. 제자리는
 * `translator_cat_tool` 이다(db/054). 지금 지우지 않는 이유는 지우는 순간 이 거래처의 PO 물량이
 * 0 이 되기 때문이고, 그 값을 DB 에 넣은 뒤에 지워야 한다.
 */
export const TAIJIA_CAT_WEIGHTS: readonly number[] = [10, 0, 30, 60, 60, 100, 100]

/** 가중치가 하나도 정해지지 않았는가 — PO 등록 창이 이걸로 안내문을 띄운다. */
export function catWeightsUnset(weights: readonly number[]): boolean {
  return weights.every((w) => w === 0)
}

/**
 * 이 번역가에게 쓸 가중치.
 *
 * **번역가에게 저장된 값이 먼저다**(`translator_cat_tool`, db/054 — 레거시 TRAN_CAT_0..6).
 * 그 전에는 저장할 곳이 없어서 이름으로 구분했고, 그래서 Taijia 한 곳만 예외로 박혀 있었다.
 * 이제는 번역가 등록 창에서 정할 수 있으므로 저장된 값이 있으면 그것을 쓴다.
 *
 * 이름으로 고르는 길은 `[거래처] Taijia` 하나 때문에 남아 있다 — `TAIJIA_CAT_WEIGHTS` 주석 참고.
 *
 * 저장된 값이 일곱 개가 아니면 쓰지 않는다. 일곱 칸은 자리로 뜻이 정해지므로, 여섯 개를 그대로
 * 쓰면 '일치없음' 자리에 '50%' 의 값이 들어간다.
 */
export function catWeightsFor(
  translatorName: string | null | undefined,
  stored?: readonly number[] | null,
): readonly number[] {
  if (stored && stored.length === CAT_BANDS.length) return stored
  const key = (translatorName ?? '').replace(/\s+/g, '').toLowerCase()
  return key === '[거래처]taijia' ? TAIJIA_CAT_WEIGHTS : DEFAULT_CAT_WEIGHTS
}

/** 칸의 글 → 단어 수. 빈 칸·숫자 아닌 글은 null. 쉼표(1,234)는 뺀다. */
export function readWords(text: string): number | null {
  const t = text.replace(/[,\s]/g, '')
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? n : null
}

export function catSubtotal(words: number | null, weight: number): number {
  if (words === null) return 0
  // 부동소수 오차(예: 0.35 → 0.34999…) 때문에 반올림이 한 칸 내려가지 않게 아주 작은 값을 더한다.
  return Math.round((words * weight) / 100 + 1e-9)
}

export function catTotal(words: readonly (number | null)[], weights: readonly number[]): number {
  return words.reduce<number>((sum, w, i) => sum + catSubtotal(w, weights[i] ?? 0), 0)
}

/**
 * 스프레드시트에서 복사한 글 → 칸들. 한 줄을 가로로 복사했으면 탭으로, 한 열을 세로로 복사했으면
 * 줄로 나눈다. 여러 줄 × 여러 열이면 숫자가 가장 많은 줄을 쓴다(머리글 줄이 같이 와도 되게).
 */
export function parseCatPaste(text: string): string[] {
  const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim() !== '')
  if (lines.length === 0) return []
  const rows = lines.map((l) => l.split('\t').map((c) => c.trim()))
  if (rows.every((r) => r.length === 1)) return rows.map((r) => r[0] ?? '')
  const numeric = (r: string[]) => r.filter((c) => readWords(c) !== null).length
  return rows.reduce((best, r) => (numeric(r) > numeric(best) ? r : best), rows[0] ?? [])
}

/** 저장할 값. 단어가 하나도 없으면 null (표를 쓰지 않은 것). */
export function catDetail(words: readonly string[], weights: readonly number[]) {
  const nums = CAT_BANDS.map((_, i) => readWords(words[i] ?? ''))
  if (nums.every((n) => n === null)) return null
  const total = catTotal(nums, weights)
  const mid = [2, 3, 4, 5].reduce((s, i) => s + (nums[i] ?? 0), 0)
  return {
    detail: { words: nums, weights: [...weights] },
    total,
    /** 기존 칸에도 채운다: 일치없음 단어 / 95~50% 단어 합 / 가중 합계. */
    newWords: nums[6] ?? 0,
    midWords: mid,
  }
}
