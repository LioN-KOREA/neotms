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

export type DividerStyle = 'rainbow' | 'sea' | 'wind'

export const DIVIDER_STYLES: readonly { value: DividerStyle; name: string }[] = [
  { value: 'rainbow', name: '무지개' },
  { value: 'sea', name: '바다' },
  { value: 'wind', name: '바람' },
]

/** 정렬·필터 중 구역 행 테두리 색 — 무늬의 대표 색. */
export const DIVIDER_COLOR: Record<DividerStyle, string> = {
  rainbow: '#f4511e',
  sea: '#1e88e5',
  wind: '#7cb342',
}

/** 선 높이(px, 확대 1배). 너무 두껍지 않게. */
export const DIVIDER_H = 14

const svgUrl = (w: number, h: number, body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'>${body}</svg>`)}")`

/*
 * 무늬. 바다·바람은 가로로 이어 붙여도 끊기지 않게(양 끝의 높이·기울기가 같게) 그렸다.
 *   무지개: 일곱 색 가는 줄무늬.
 *   바다  : 둥글게 출렁이는 파란 물결선 세 줄(위상을 조금씩 어긋나게).
 *   바람  : 흐르는 연두색 선 끝이 돌돌 말리는 무늬.
 */
const RAINBOW = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#3949ab', '#8e24aa']
const rainbowBg = `linear-gradient(to bottom, ${RAINBOW.map((c, i) => `${c} ${((i / 7) * 100).toFixed(2)}% ${(((i + 1) / 7) * 100).toFixed(2)}%`).join(', ')})`

const wave = (y: number, amp: number, shift: number, color: string, width: number) => {
  // 한 주기 120px. shift 만큼 옆으로 민 사인 모양 — 0·120 에서 같은 높이·기울기.
  const pts: string[] = []
  for (let x = 0; x <= 120; x += 4) pts.push(`${x},${(y + amp * Math.sin(((x + shift) / 120) * 2 * Math.PI)).toFixed(2)}`)
  return `<polyline points='${pts.join(' ')}' fill='none' stroke='${color}' stroke-width='${width}' stroke-linecap='round' stroke-linejoin='round'/>`
}
const seaBg = svgUrl(
  120,
  DIVIDER_H,
  wave(4, 2.6, 0, '#1e88e5', 1.4) + wave(7.5, 2.6, 14, '#29b6f6', 1.3) + wave(11, 2.4, 28, '#81d4fa', 1.2),
)

const windBg = svgUrl(
  120,
  DIVIDER_H,
  [
    // 낮게 흐르다 위로 돌돌 말리는 바람 하나, 높게 흐르다 아래로 말리는 바람 하나 — 한 칸(120px)에 반복.
    `<path d='M2 11.2 C16 11.6 30 12.2 42 10.8 C50 9.9 53 6.4 50.6 3.6 C48.4 1.2 44 2 43.8 5 C43.6 7.4 46.8 8.2 48 6.2' fill='none' stroke='#8bc34a' stroke-width='1.3' stroke-linecap='round' stroke-linejoin='round'/>`,
    `<path d='M60 3.4 C74 2.8 88 4.4 100 4.2 C108 4.1 112 7.4 110.2 10.4 C108.4 13.2 103.8 12.8 103.4 9.8 C103.1 7.6 106 6.6 107.4 8.4' fill='none' stroke='#9ccc3c' stroke-width='1.3' stroke-linecap='round' stroke-linejoin='round'/>`,
    `<path d='M62 11.6 C72 12.4 82 11.8 90 12.2' fill='none' stroke='#aed581' stroke-width='1.1' stroke-linecap='round'/>`,
  ].join(''),
)

/**
 * 칸 하나에 그릴 무늬 — `x` 는 시트 왼쪽 끝에서 이 칸까지의 거리(px). 칸마다 그 만큼 밀어 그려 선이 이어진다.
 * `z` 는 확대 배율.
 */
export function dividerBackground(style: DividerStyle, x: number, z = 1): { backgroundImage: string; backgroundSize: string; backgroundPosition: string; backgroundRepeat: string } {
  const h = DIVIDER_H * z
  if (style === 'rainbow') return { backgroundImage: rainbowBg, backgroundSize: `100% ${h}px`, backgroundPosition: '0 0', backgroundRepeat: 'no-repeat' }
  const w = 120 * z
  return { backgroundImage: style === 'sea' ? seaBg : windBg, backgroundSize: `${w}px ${h}px`, backgroundPosition: `${-x}px 0`, backgroundRepeat: 'repeat-x' }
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
