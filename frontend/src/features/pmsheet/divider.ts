/*
 * 나의 업무 시트의 구분선 (팀장님 2026-11-30).
 *
 * 별도 관리 프로젝트(라벨)를 모아 두는 구역을 시트 안에 만든다.
 *   * 구분선은 시트에 하나. 우클릭한 행 바로 아래에 긋는다.
 *   * 행을 따로 차지하지 않는다 — 구분선 바로 아래 '빈 행'(구역의 맨 윗줄 = 관리행과 띄우는 빈 행 하나)의 위쪽 가장자리에
 *     선을 그린다. 그 빈 줄에 `divider` 표시가 붙어 자리와 함께 움직인다(PmFreeRow.divider). 칸을 합치지 않으므로
 *     필터·정렬과 부딪히지 않는다.
 *   * 구분선 아래 배치: 구분선(빈 행) → 라벨 → 빈 행 → 라벨 → … → (라벨 아닌 행은 빈 행 하나 두고 맨 아래로).
 *   * 일반 인계 행은 구분선 위로 — 빈 자리가 없으면 구분선 바로 위에 새 줄을 끼운다(라벨의 '인계 건 배치' 규칙은 예외).
 *   * 정렬·필터 중에는 선을 숨기고, 구역 안 행들에 구분선 색 테두리를 두른다.
 */
import type { LabelSpan } from './labels'
import { isFreeRowId } from './freeRows'

export type DividerStyle = 'rainbow' | 'sea' | 'wind' | 'rain'

export const DIVIDER_STYLES: readonly { value: DividerStyle; name: string }[] = [
  { value: 'rainbow', name: '무지개' },
  { value: 'sea', name: '바다' },
  { value: 'wind', name: '바람' },
  { value: 'rain', name: '빗줄기' },
]

/** 정렬·필터 중 구역 행 테두리 색 — 무늬의 대표 색. */
export const DIVIDER_COLOR: Record<DividerStyle, string> = {
  rainbow: '#ff1744',
  sea: '#1e88e5',
  wind: '#7cb342',
  rain: '#5c84ad',
}

/** 무늬 그림의 높이(px) — 아래 SVG 들의 viewBox 높이. */
const PATTERN_H = 14
/** 무늬를 키우는 배율 — 처음보다 두 배 굵게 (팀장님 2026-11-30). */
const LINE_SCALE = 2
/** 띠 위아래 여백, 띠 아래 경계선 굵기(px, 확대 1배). */
const BAND_PAD = 4
const BAND_LINE = 1
/**
 * 구분선 띠 전체 높이(px, 확대 1배) — 여백 + 무늬 + 여백 + 아래 선. 구분선 줄은 이만큼 높아지고, 글은 띠 아래에 놓인다.
 * 띠 아래에 행 사이 선 정도의 얇은 선을 그어 아래 행과 나뉘어 보이게 한다 (팀장님 2026-11-30 — 진한 선은 말고).
 */
export const DIVIDER_H = BAND_PAD * 2 + PATTERN_H * LINE_SCALE + BAND_LINE
const BAND_EDGE = '#d0d4d9'

const svgUrl = (w: number, h: number, body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'>${body}</svg>`)}")`

/*
 * 무늬. 바다·바람은 가로로 이어 붙여도 끊기지 않게(양 끝의 높이·기울기가 같게) 그렸다.
 *   무지개: 일곱 색 가는 줄무늬.
 *   바다  : 둥글게 출렁이는 파란 물결선 세 줄(같은 색·같은 시작, 나란히).
 *   바람  : 끝이 돌돌 말리는 연두색 바람 세 줄 — 말리는 자리가 줄마다 엇갈리며 끝없이 이어진다.
 *   빗줄기: 사선으로 내리는 가는 빗줄기.
 */
// 채도를 끝까지 올린 선명한 일곱 색 — 예전 색은 빛바래 보였다 (팀장님 2026-12-01).
const RAINBOW = ['#ff1744', '#ff8000', '#ffe100', '#00d14a', '#0094ff', '#2f3dff', '#b000ff']
const rainbowBg = `linear-gradient(to bottom, ${RAINBOW.map((c, i) => `${c} ${((i / 7) * 100).toFixed(2)}% ${(((i + 1) / 7) * 100).toFixed(2)}%`).join(', ')})`

const wave = (y: number, amp: number, shift: number, color: string, width: number) => {
  // 한 주기 120px. shift 만큼 옆으로 민 사인 모양 — 0·120 에서 같은 높이·기울기.
  const pts: string[] = []
  for (let x = 0; x <= 120; x += 4) pts.push(`${x},${(y + amp * Math.sin(((x + shift) / 120) * 2 * Math.PI)).toFixed(2)}`)
  return `<polyline points='${pts.join(' ')}' fill='none' stroke='${color}' stroke-width='${width}' stroke-linecap='round' stroke-linejoin='round'/>`
}
const seaBg = svgUrl(
  120,
  PATTERN_H,
  // 같은 색·같은 시작(위상)의 나란한 물결 세 줄 — 줄 사이가 늘 같아 겹치지 않는다 (팀장님 2026-11-30).
  wave(3.5, 2.2, 0, '#1e88e5', 1.2) + wave(7, 2.2, 0, '#1e88e5', 1.2) + wave(10.5, 2.2, 0, '#1e88e5', 1.2),
)

/**
 * 바람 한 줄 (팀장님 2026-12-01): x=`from` 에서 시작해 살짝 출렁이며 흐르다 x=`to` 에서 위로 돌돌 말린다.
 * 120px 칸을 넘어가는 부분은 한 칸 왼쪽에 한 번 더 그려(잘려 보이는 곳이 맞물려) 이어 붙여도 끊기지 않는다.
 */
const gust = (from: number, to: number, y: number, r: number, color: string) => {
  const pts: string[] = []
  for (let x = from; x <= to; x += 4) pts.push(`${x.toFixed(1)} ${(y + 0.45 * Math.sin(((x - from) / (to - from)) * Math.PI * 2)).toFixed(2)}`)
  pts.push(`${to.toFixed(1)} ${y.toFixed(2)}`)
  const f = (n: number) => n.toFixed(2)
  const curl =
    // 바깥 반 바퀴(오른쪽으로 돌아 위로) → 안쪽 반 바퀴(왼쪽으로 돌아 아래로) → 끝을 살짝 안으로.
    ` A ${f(r)} ${f(r)} 0 0 0 ${f(to)} ${f(y - 2 * r)}` +
    ` A ${f(r * 0.62)} ${f(r * 0.62)} 0 0 0 ${f(to)} ${f(y - 2 * r + 1.24 * r)}` +
    ` A ${f(r * 0.3)} ${f(r * 0.3)} 0 0 0 ${f(to + 0.3 * r)} ${f(y - 2 * r + 0.95 * r)}`
  const d = `M${pts.join(' L')}${curl}`
  const path = (dx: number) =>
    `<path transform='translate(${String(dx)} 0)' d='${d}' fill='none' stroke='${color}' stroke-width='1.15' stroke-linecap='round' stroke-linejoin='round'/>`
  return path(0) + (to + r > 120 ? path(-120) : '')
}
const windBg = svgUrl(
  120,
  PATTERN_H,
  // 세 줄이 계단처럼 엇갈려 말린다 — 아래 줄은 바로 윗줄이 끊긴 틈으로 말려 올라가 서로 닿지 않는다.
  // 말리는 자리 x = 30 · 52 · 74, 각 줄은 거기서 끊겼다가 다음 칸 같은 자리까지 이어진다.
  gust(56.8, 150, 4.5, 1.8, '#8bc34a') + gust(78.8, 172, 8, 1.8, '#7cb342') + gust(86, 194, 11.5, 1.8, '#9ccc3c'),
)

/** 빗줄기 (팀장님 2026-12-01): 오른쪽 위에서 왼쪽 아래로 비스듬히 내리는 가는 줄 — 길이·자리를 조금씩 달리해 자연스럽게. */
const RAIN: readonly [number, number, number][] = [
  // [x, y, 길이]
  [6, 1, 5], [17, 6, 6], [27, 2, 4.5], [37, 7.5, 5], [46, 1.5, 6], [56, 5.5, 4.5], [66, 1, 5.5], [75, 7, 5],
  [85, 2.5, 5], [95, 6.5, 5.5], [104, 1, 4.5], [113, 5, 6],
]
const rainBg = svgUrl(
  120,
  PATTERN_H,
  RAIN.map(([x, y, len]) => {
    const dx = len * 0.45
    const dy = len
    return `<line x1='${String(x + dx)}' y1='${String(y)}' x2='${String(x)}' y2='${String(Math.min(y + dy, PATTERN_H - 0.6))}' stroke='#5c84ad' stroke-width='1.1' stroke-linecap='round'/>`
  }).join(''),
)

/**
 * 칸 하나에 그릴 띠 — `x` 는 시트 왼쪽 끝에서 이 칸까지의 거리(px). 칸마다 그 만큼 밀어 그려 선이 이어진다.
 * `z` 는 확대 배율. 겹: 아래 얇은 선 → 무늬.
 */
export function dividerBackground(style: DividerStyle, x: number, z = 1): { backgroundImage: string; backgroundSize: string; backgroundPosition: string; backgroundRepeat: string } {
  const band = DIVIDER_H * z
  const pad = BAND_PAD * z
  const ph = PATTERN_H * LINE_SCALE * z
  const line = BAND_LINE * z
  const solid = (c: string) => `linear-gradient(${c}, ${c})`
  const pattern =
    style === 'rainbow'
      ? { img: rainbowBg, size: `100% ${String(ph)}px`, pos: `0 ${String(pad)}px`, rep: 'no-repeat' }
      : { img: style === 'sea' ? seaBg : style === 'wind' ? windBg : rainBg, size: `${String(120 * LINE_SCALE * z)}px ${String(ph)}px`, pos: `${String(-x)}px ${String(pad)}px`, rep: 'repeat-x' }
  return {
    backgroundImage: [solid(BAND_EDGE), pattern.img].join(', '),
    backgroundSize: [`100% ${String(line)}px`, pattern.size].join(', '),
    backgroundPosition: [`0 ${String(band - line)}px`, pattern.pos].join(', '),
    backgroundRepeat: ['no-repeat', pattern.rep].join(', '),
  }
}

/* -------------------------------------------------------------------------- */
/* 배치                                                                        */
/* -------------------------------------------------------------------------- */

/** 라벨 한 묶음의 자리들 (시작 → 사이 → 끝). */
export const spanSlots = (s: LabelSpan): string[] => [s.start, ...s.members, s.end]

/** 구분선 아래(구역)에 있는 라벨 — 시작 행이 구분선 줄보다 아래. 화면 순서. */
export function labelsBelow(order: readonly string[], dividerSlot: string, spans: readonly LabelSpan[]): LabelSpan[] {
  const d = order.indexOf(dividerSlot)
  if (d < 0) return []
  return spans.filter((s) => order.indexOf(s.start) > d).sort((a, b) => order.indexOf(a.start) - order.indexOf(b.start))
}

/**
 * 구역을 다시 놓는다: 구분선 줄(빈 행) → 라벨 → 빈 행 → 라벨 … → (빈 행 → 라벨 아닌 행들).
 *
 *   * `wanted` 는 구역에 둘 라벨 id 를 원하는 순서대로 — 위쪽에 있던 라벨을 넣으면 위에서 빠져 구역으로 온다.
 *   * 구역 안의 빈 자리(글 없는 빈 줄)는 버리고 새로 띄운다 ('f:-1' = 새 빈 자리).
 *   * `isLive(slot)` — 작업이거나 글·꾸밈이 있는 빈 줄. 구역의 라벨 아닌 그런 행은 맨 아래로 모은다.
 */
export function relayoutZone(
  order: readonly string[],
  dividerSlot: string,
  spans: readonly LabelSpan[],
  wanted: readonly string[],
  isLive: (slot: string) => boolean,
): string[] {
  const d = order.indexOf(dividerSlot)
  if (d < 0) return [...order]
  const byId = new Map(spans.map((s) => [s.id, s]))
  const chosen = wanted.map((id) => byId.get(id)).filter((s): s is LabelSpan => !!s)
  const moving = new Set(chosen.flatMap(spanSlots))
  moving.delete(dividerSlot)
  const above = order.slice(0, d).filter((s) => !moving.has(s))
  // 구역에 있지만 고른 목록에 없는 라벨도 지키려면(목록에서 빠질 일은 없지만) 라벨 아닌 행처럼 아래에 둔다.
  const rest = order.slice(d + 1).filter((s) => !moving.has(s) && isLive(s))
  const zone: string[] = [dividerSlot]
  chosen.forEach((s, i) => {
    if (i > 0) zone.push('f:-1')
    zone.push(...spanSlots(s))
  })
  if (rest.length > 0) zone.push('f:-1', ...rest)
  return [...above, ...zone]
}

/**
 * 새 인계 행을 구분선 위로 (팀장님 2026-11-30). 구분선 아래로 들어간 `jobIds` 를 구분선 위 첫 빈 자리로 옮기고,
 * 빈 자리가 없으면 구분선 줄 바로 위에 끼운다. 빠진 자리는 빈 자리로 남긴다(구역의 띄움 줄이 그대로 있게).
 * `isFree(slot)` — 아무것도 없는 빈 자리인지(글 없는 빈 줄이고 라벨에도 속하지 않음).
 */
export function placeAboveDivider(
  order: readonly string[],
  dividerSlot: string,
  jobIds: readonly string[],
  isFree: (slot: string) => boolean,
): { order: string[]; moved: boolean } {
  const out = [...order]
  let moved = false
  for (const jobId of jobIds) {
    const d = out.indexOf(dividerSlot)
    const at = out.indexOf(jobId)
    if (d < 0 || at < 0 || at < d) continue
    out[at] = 'f:-1'
    const gap = out.slice(0, d).findIndex((s) => isFreeRowId(s) && isFree(s))
    if (gap >= 0) out[gap] = jobId
    else out.splice(d, 0, jobId)
    moved = true
  }
  return { order: out, moved }
}
