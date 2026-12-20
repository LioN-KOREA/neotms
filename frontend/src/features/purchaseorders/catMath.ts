/**
 * PO 의 'CAT 분량' 표 계산 (팀장님 2026-11-25). 화면(`CatTable.tsx`)과 시험이 같이 쓴다 —
 * 그래서 `@/` 별칭 없이 쓴다(루트 tsc 가 시험에서 읽을 때 별칭을 못 푼다).
 *
 * - 구간: 반복 / 100% / 95% / 85% / 75% / 50% / 일치없음
 * - 소계 = 단어 × 가중치(%) 를 소수 첫째 자리에서 반올림한 정수, 합계 = 소계의 합
 * - 가중치는 이 표에서 고칠 수 없다. 번역가에게 저장된 값을 쓴다(db/054, 번역가 등록 창의
 *   'CAT 가중치'). 정해 둔 것이 없으면 **전부 0** 이다 — **예외는 없다**(팀장님 2026-12-20).
 *
 * 2026-12-20 이전에는 이름이 '[거래처] Taijia' 인 번역가 하나만 코드에 박힌 가중치를 받았다.
 * 그 값은 db/056 이 `translator_cat_tool` 에 넣었고, 여기서는 지웠다. 이 파일에 이제 특정
 * 번역가를 아는 코드는 없다.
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
 *
 * 이 배열을 **그대로 돌려준다**(복사하지 않는다). `catWeightsOf` 가 저장된 값이 없을 때 주는 것이
 * 바로 이 객체이므로, 호출한 쪽에서 `=== DEFAULT_CAT_WEIGHTS` 로 "정해 둔 것이 없음" 을 알 수 있다.
 */
export const DEFAULT_CAT_WEIGHTS: readonly number[] = [0, 0, 0, 0, 0, 0, 0]

/** 가중치가 하나도 정해지지 않았는가 — PO 등록 창이 이걸로 안내문을 띄운다. */
export function catWeightsUnset(weights: readonly number[]): boolean {
  return weights.every((w) => w === 0)
}

/**
 * 이 번역가에게 쓸 가중치 — **저장된 값이 전부다**(`translator_cat_tool`, db/054 — 레거시
 * TRAN_CAT_0..6). 없으면 전부 0.
 *
 * 번역가 **이름을 받지 않는다**. 예전에는 받았다 — 저장할 곳이 없던 시절에 '[거래처] Taijia'
 * 하나를 이름으로 골라 다른 가중치를 주었기 때문이다(db/056 이 그 값을 표로 옮겼다). 이름을
 * 인자에서 없애는 것이 "이름으로 가격이 달라지는 일은 없다" 를 코드로 보증하는 방법이다 —
 * 남겨 두면 다음 예외가 또 여기로 들어온다.
 *
 * 저장된 값이 일곱 개가 아니면 쓰지 않는다. 일곱 칸은 자리로 뜻이 정해지므로, 여섯 개를 그대로
 * 쓰면 '일치없음' 자리에 '50%' 의 값이 들어간다.
 */
export function catWeightsOf(stored?: readonly number[] | null): readonly number[] {
  if (stored && stored.length === CAT_BANDS.length) return stored
  return DEFAULT_CAT_WEIGHTS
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
