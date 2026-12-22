/**
 * 시트 행 높이 — 글 줄 수에 맞춘 자동 높이와 끌어서 정한 높이 (팀장님 2026-12-22).
 *
 * 순수 함수만 둔다: window·localStorage 를 쓰지 않고(루트 빌드에는 DOM 이 없다) 가져오기는 상대 경로만 쓴다(시험이 '@/' 를 못 푼다).
 */

/** 글 한 줄 높이(px, 배율 100%). */
export const AUTO_LINE_PX = 16
/** 자동 높이 상한(px, 배율 100%). */
export const AUTO_MAX_PX = 400
/** 끌어서 줄일 수 있는 가장 낮은 높이(px, 배율 100%). */
export const MIN_ROW_PX = 14

/** 글자 폭 어림 (글자 크기 11px 기준: 한글 12.5, 그 밖 7). */
export function textWidthPx(para: string, fontPx = 11): number {
  let w = 0
  for (const ch of para) w += /[ㄱ-힝]/.test(ch) ? 12.5 : 7
  return (w * fontPx) / 11
}

/**
 * 한 칸이 보여 줄 줄 수. 줄바꿈 글자(\n)는 서식과 상관없이 센다. 자동 줄바꿈이 켜진 칸은 칸 폭(`widthPx`)에 맞게 접히는 줄도 센다.
 * `widthPx` 는 칸 안쪽 글자가 놓일 폭 — 호출하는 쪽이 칸 폭에서 좌우 여백을 뺀 값을 준다.
 */
export function visualLines(text: string, widthPx: number, wrap: boolean, fontPx = 11): number {
  if (!text) return 1
  const paras = text.split('\n')
  if (!wrap) return paras.length
  const avail = Math.max(20, widthPx)
  let total = 0
  for (const p of paras) total += Math.max(1, Math.ceil(textWidthPx(p, fontPx) / avail))
  return total
}

/** 줄 수에 맞는 높이(px, 화면 배율 z 곱함) — 한 줄이면 0(필요 없음). */
export function neededHeight(lines: number, z: number): number {
  return lines > 1 ? Math.min(Math.round((lines * AUTO_LINE_PX + 9) * z), Math.round(AUTO_MAX_PX * z)) : 0
}

/**
 * 행의 최종 높이. 끌어서 정한 높이(`manual`, 배율 100% 기준)가 있으면 그 높이, 단 글이 다 보이는 높이보다 낮아지지는 않는다(자동 높이 우선).
 * 없으면 기본 높이(`base`)와 글이 다 보이는 높이 중 큰 쪽.
 */
export function finalRowHeight(base: number, lines: number, manual: number | undefined, z: number): number {
  const need = neededHeight(lines, z)
  if (manual && manual > 0) return Math.max(need, Math.round(Math.max(MIN_ROW_PX, manual) * z))
  return Math.max(base, need)
}

/**
 * 끌어서 높이를 바꾼 행들 — ReactGrid 가 주는 '고른 행' 에 끌던 행이 들어 있으면 고른 행 모두, 아니면 끌던 행만.
 * 시트에 없는 행(머리 줄 등)과 높이를 못 바꾸는 행은 뺀다.
 */
export function resizeTargets(dragged: string, selected: readonly string[], allowed: (id: string) => boolean): string[] {
  const ids = selected.includes(dragged) ? selected : [dragged]
  return [...new Set(ids)].filter(allowed)
}

/** 끌어서 바꾼 열 폭도 같은 규칙 — 고른 열에 끌던 열이 들어 있으면 고른 열 모두. */
export const resizeColTargets = resizeTargets
