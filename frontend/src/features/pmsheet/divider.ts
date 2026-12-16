/*
 * 나의 업무 시트의 구분선 (팀장님 2026-11-30).
 *
 * 별도 관리 프로젝트(라벨)를 모아 두는 구역을 시트 안에 만든다.
 *   * 구분선은 여러 개 (팀장님 2026-12-16) — 무늬 하나는 한 구분선에만. 우클릭한 행 바로 아래에 긋는다.
 *     구분선 k 의 구역은 다음 구분선 직전까지.
 *   * 행을 따로 차지하지 않는다 — 구분선 바로 아래 '빈 행'(구역의 맨 윗줄 = 관리행과 띄우는 빈 행 하나)의 위쪽 가장자리에
 *     선을 그린다. 그 빈 줄에 `divider` 표시가 붙어 자리와 함께 움직인다(PmFreeRow.divider). 칸을 합치지 않으므로
 *     필터·정렬과 부딪히지 않는다.
 *   * 구분선 아래 배치: 구분선(빈 행) → 라벨 → 빈 행 → 라벨 → … → (라벨 아닌 행은 빈 행 하나 두고 맨 아래로).
 *   * 일반 인계 행은 구분선 위로 — 빈 자리가 없으면 구분선 바로 위에 새 줄을 끼운다(라벨의 '인계 건 배치' 규칙은 예외).
 *   * 정렬·필터 중에는 선을 숨기고, 구역 안 행들에 구분선 색 테두리를 두른다.
 */
import type { LabelSpan } from './labels'
import { CAT_STRIP_H, CAT_STRIP_PNG, CAT_STRIP_W } from './catDividerImage'
import { YOGA_STRIP_H, YOGA_STRIP_PNG, YOGA_STRIP_W } from './yogaDividerImage'
import { COOLCAT_STRIP_H, COOLCAT_STRIP_PNG, COOLCAT_STRIP_W } from './coolCatDividerImage'
import { FLOWER_STRIP_PNG, FLOWER_STRIP_W } from './flowerDividerImage'
import { BLOSSOM_STRIP_PNG, BLOSSOM_STRIP_W } from './blossomDividerImage'
import { RIBBON_STRIP_PNG, RIBBON_STRIP_W } from './ribbonDividerImage'
import { TOMATO_STRIP_PNG, TOMATO_STRIP_W } from './tomatoDividerImage'
import { PHOTO_STRIPS } from './photoDividerImages'
import { isFreeRowId } from './freeRows'

/** 그림 띠 하나로 띠 전체를 채우는 무늬 (팀장님 2026-12-15, photoDividerImages.ts). */
export type PhotoDivider = keyof typeof PHOTO_STRIPS
export type DividerStyle = 'rainbow' | 'sea' | 'wind' | 'rain' | 'animals' | 'peek' | 'yoga' | 'coolcat' | 'flower' | 'blossom' | 'ribbon' | 'tomato' | PhotoDivider

/** 구분선 메뉴의 묶음 (팀장님 2026-12-15 — 무늬가 많아져 자연/동물 친구들/패턴으로 나눠 보여 준다). */
export const DIVIDER_GROUPS = ['자연', '동물 친구들', '패턴'] as const
export type DividerGroup = (typeof DIVIDER_GROUPS)[number]

export const DIVIDER_STYLES: readonly { value: DividerStyle; name: string; group: DividerGroup }[] = [
  { value: 'rainbow', name: '무지개', group: '자연' },
  { value: 'sea', name: '바다', group: '자연' },
  { value: 'wind', name: '바람', group: '자연' },
  { value: 'rain', name: '빗줄기', group: '자연' },
  { value: 'animals', name: '동물 친구들', group: '동물 친구들' },
  { value: 'peek', name: '빼꼼냥이', group: '동물 친구들' },
  { value: 'yoga', name: '요가 친구들', group: '동물 친구들' },
  { value: 'coolcat', name: '선글라스 냥이', group: '동물 친구들' },
  { value: 'flower', name: '분홍 꽃밭', group: '패턴' },
  { value: 'blossom', name: '흰 꽃 물결', group: '패턴' },
  { value: 'ribbon', name: '꽃 물결선', group: '패턴' },
  { value: 'tomato', name: '토마토 칸', group: '패턴' },
  { value: 'teal', name: '청록 꽃줄', group: '패턴' },
  { value: 'meadow', name: '초록 꽃길', group: '패턴' },
  { value: 'orangevine', name: '오렌지 넝쿨', group: '패턴' },
  { value: 'sunny', name: '노란 들꽃', group: '패턴' },
  { value: 'daisy', name: '분홍 데이지', group: '패턴' },
  { value: 'tangerine', name: '귤', group: '패턴' },
  { value: 'lemon', name: '레몬 블루베리', group: '패턴' },
]

/** 무늬가 속한 묶음 — 메뉴를 열 때 지금 무늬의 묶음을 먼저 보여 준다. 없으면 첫 묶음. */
export const dividerGroupOf = (style: DividerStyle | null): DividerGroup => DIVIDER_STYLES.find((d) => d.value === style)?.group ?? DIVIDER_GROUPS[0]

/** 정렬·필터 중 구역 행 테두리 색 — 무늬의 대표 색. */
export const DIVIDER_COLOR: Record<DividerStyle, string> = {
  rainbow: '#ff1744',
  sea: '#1e88e5',
  wind: '#7cb342',
  rain: '#5c84ad',
  animals: '#a99be0',
  peek: '#f0a04b',
  yoga: '#5f6368',
  coolcat: '#5b7be0',
  flower: '#1f9c7a',
  blossom: '#008081',
  ribbon: '#297bdf',
  tomato: '#f0491f',
  teal: '#4f6f6d',
  meadow: '#2f7a52',
  orangevine: '#1f4fbf',
  sunny: '#e0a526',
  daisy: '#e98fbf',
  tangerine: '#ef7a2a',
  lemon: '#4f7fae',
}

const isPhoto = (style: DividerStyle): style is PhotoDivider => Object.hasOwn(PHOTO_STRIPS, style)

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
 *   바람  : 끝이 크게 돌돌 말리는 짧은 연두색 바람 — 세 줄이 엇갈리며 오른쪽으로 살짝 내려간다.
 *   빗줄기: 비스듬히 떨어지는 길쭉한 물방울 — 크기가 조금씩 다르고 빽빽하게.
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
 * 바람 한 줄 (팀장님 2026-12-01): x=`from` 에서 시작해 오른쪽으로 살짝 내려가며(`fall`) 흐르다 x=`to` 에서 위로 돌돌 말린다.
 * 칸(120px) 밖으로 나간 부분은 SVG 가 잘라 내고, 같은 바람을 한 칸 앞뒤에도 그려 이어 붙여도 끊기지 않는다.
 */
const gust = (from: number, to: number, y: number, fall: number, r: number, color: string) => {
  const f = (n: number) => n.toFixed(2)
  const yAt = (x: number) => y + (fall * (x - from)) / (to - from) + 0.3 * Math.sin(((x - from) / (to - from)) * Math.PI * 2)
  const pts: string[] = []
  for (let x = from; x < to; x += 3) pts.push(`${f(x)} ${f(yAt(x))}`)
  const ye = y + fall
  pts.push(`${f(to)} ${f(ye)}`)
  const curl =
    // 바깥 반 바퀴(오른쪽으로 돌아 위로) → 안쪽 반 바퀴(왼쪽으로 돌아 아래로) → 끝을 살짝 안으로.
    ` A ${f(r)} ${f(r)} 0 0 0 ${f(to)} ${f(ye - 2 * r)}` +
    ` A ${f(r * 0.62)} ${f(r * 0.62)} 0 0 0 ${f(to)} ${f(ye - 2 * r + 1.24 * r)}` +
    ` A ${f(r * 0.3)} ${f(r * 0.3)} 0 0 0 ${f(to + 0.3 * r)} ${f(ye - 2 * r + 0.95 * r)}`
  const d = `M${pts.join(' L')}${curl}`
  return [-120, 0, 120]
    .map((dx) => `<path transform='translate(${String(dx)} 0)' d='${d}' fill='none' stroke='${color}' stroke-width='1.15' stroke-linecap='round' stroke-linejoin='round'/>`)
    .join('')
}
/*
 * 바람 세 줄 (팀장님 2026-12-01 다시): 꼬리를 짧게(38px), 말림을 크게(반지름 2.3), 선은 왼쪽에서 오른쪽으로 2.5px 내려간다.
 * 한 줄에 60px 마다 바람 하나. 세 줄의 말리는 자리를 10px 씩 엇갈려, 아래 줄은 바로 윗줄이 끊긴 틈으로 말려 올라간다.
 */
const WIND_TAIL = 38
const WIND_LANES = [
  { curlAt: 46, y: 2.8, color: '#8bc34a' },
  { curlAt: 56, y: 6.2, color: '#7cb342' },
  { curlAt: 66, y: 9.6, color: '#9ccc3c' },
] as const
const windBg = svgUrl(
  120,
  PATTERN_H,
  WIND_LANES.flatMap((lane) => [0, 60].map((k) => gust(lane.curlAt + k - WIND_TAIL, lane.curlAt + k, lane.y, 2.5, 2.3, lane.color))).join(''),
)

/**
 * 빗줄기 (팀장님 2026-12-01): 오른쪽 위에서 왼쪽 아래로 비스듬히 떨어지는 길쭉한 물방울 — 크기를 조금씩 달리해 빽빽하게.
 * 자리·크기는 고정된 씨앗의 의사난수로 정한다(매번 같은 그림). 칸 끝에 걸친 물방울은 반대쪽에 한 번 더 그려 이어 붙여도 끊기지 않는다.
 */
const RAIN_DROPS: readonly { x: number; y: number; len: number; r: number; o: number }[] = (() => {
  let seed = 20261201
  const rnd = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  const count = 26
  const out: { x: number; y: number; len: number; r: number; o: number }[] = []
  for (let i = 0; i < count; i++) {
    const len = 3 + rnd() * 2.8 // 꼬리 끝 ~ 머리 가운데
    const r = 0.7 + rnd() * 0.6 // 머리 반지름
    const yMin = len * 0.93 + 0.5
    const yMax = PATTERN_H - r - 0.4
    out.push({
      // 칸 경계를 넘어도 같은 간격 — 120/개수 씩, 조금씩 흔들어서.
      x: 2 + (i * 120) / count + (rnd() - 0.5) * 2,
      y: yMin + rnd() * (yMax - yMin),
      len,
      r,
      o: 0.7 + rnd() * 0.3,
    })
  }
  return out
})()
const drop = ({ x, y, len, r, o }: { x: number; y: number; len: number; r: number; o: number }) => {
  const f = (n: number) => n.toFixed(2)
  // 머리(둥근 아래)가 (0,0), 꼬리 끝이 (0,-len) 인 물방울을 22° 기울인다 — 꼬리가 오른쪽 위로.
  const d =
    `M0 ${f(-len)} C${f(r * 0.45)} ${f(-len * 0.55)} ${f(r)} ${f(-r * 0.9)} ${f(r)} 0 ` +
    `A${f(r)} ${f(r)} 0 0 1 ${f(-r)} 0 C${f(-r)} ${f(-r * 0.9)} ${f(-r * 0.45)} ${f(-len * 0.55)} 0 ${f(-len)}Z`
  return `<path transform='translate(${f(x)} ${f(y)}) rotate(22)' d='${d}' fill='#5c84ad' fill-opacity='${f(o)}'/>`
}
const rainBg = svgUrl(
  120,
  PATTERN_H,
  RAIN_DROPS.map((d) => drop(d) + (d.x > 114 ? drop({ ...d, x: d.x - 120 }) : '') + (d.x < 6 ? drop({ ...d, x: d.x + 120 }) : '')).join(''),
)

/**
 * 동물 친구들 (팀장님 2026-12-01): 고양이 · 몽글몽글 강아지 · 달리는 토끼가 오른쪽을 보고 줄지어 간다.
 * 팀장님이 주신 그림 셋을 같은 굵기의 둥근 선(띠에서 2.8px)으로 다시 그렸고, 동물마다 파스텔 색이 다르다.
 * 그림은 2배 크기 좌표(가로 ~50, 세로 28)로 그려 0.5 배로 줄여 놓는다 — 셋의 선 굵기가 같도록 같은 배율.
 */
const ANIMAL_SW = 2.8
const animalStroke = (c: string, fill = '#fff') =>
  `fill='${fill}' stroke='${c}' stroke-width='${String(ANIMAL_SW)}' stroke-linecap='round' stroke-linejoin='round'`
const ANIMAL_COLORS = { cat: '#a99be0', dog: '#f2a39b', rabbit: '#76c9a8' } as const
const catSvg = (c: string) =>
  [
    `<path d='M9 15 C3 14 2 8 5.5 4.5' ${animalStroke(c, 'none')}/>`,
    `<path d='M12 21 L11.5 25 M17 21 L17 25 M26 21 L26.5 25 M30.5 20.5 L31.5 25' ${animalStroke(c, 'none')}/>`,
    `<path d='M31 12.5 Q20 10.5 11.5 12.5 Q7.5 14 8 17.5 Q8.5 21 12.5 21 L29 21 Q33 21 33 16.5 Z' ${animalStroke(c)}/>`,
    `<path d='M32.5 6.5 L33.2 2.2 L36.8 4.6 M39 4.4 L42.3 2.2 L42.8 6.6' ${animalStroke(c)}/>`,
    `<circle cx='37.5' cy='10.5' r='6.6' ${animalStroke(c)}/>`,
    `<circle cx='35.4' cy='10.2' r='1.15' fill='${c}'/><circle cx='40' cy='10.2' r='1.15' fill='${c}'/>`,
  ].join('')
/** 몽글몽글한 윤곽 — 타원 둘레를 n 개의 바깥으로 부푼 호로 잇는다. */
const fluff = (cx: number, cy: number, rx: number, ry: number, n: number, bulge = 0.62, from = 0) => {
  const f = (v: number) => v.toFixed(2)
  const at = (k: number): [number, number] => {
    const a = from + (k / n) * Math.PI * 2
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]
  }
  const [sx, sy] = at(0)
  let d = `M${f(sx)} ${f(sy)}`
  for (let k = 1; k <= n; k++) {
    const [x0, y0] = at(k - 1)
    const [x1, y1] = at(k)
    const r = f(Math.hypot(x1 - x0, y1 - y0) * bulge)
    d += ` A${r} ${r} 0 0 1 ${f(x1)} ${f(y1)}`
  }
  return `${d}Z`
}
/** 강아지 — 팀장님 참고 그림처럼 오른쪽으로 뛰어가는 몽글몽글한 강아지 (2026-12-01 다시). */
const dogSvg = (c: string) =>
  [
    `<path d='M13 18.5 Q8 22 3 21 M36 18 Q41.5 21.5 47 20' ${animalStroke(c, 'none')}/>`,
    `<path d='M11.5 13 Q8 10.5 9 6.5' ${animalStroke(c, 'none')}/>`,
    `<path d='${fluff(23, 15.5, 11.5, 5.4, 9, 0.7)}' ${animalStroke(c)}/>`,
    `<path d='M34 7.5 Q33 3.5 34.6 1.8 Q37 3 38.6 5.2' ${animalStroke(c)}/>`,
    `<path d='${fluff(39, 11, 6.5, 6, 7, 0.8, -Math.PI / 2)}' ${animalStroke(c)}/>`,
    `<circle cx='41' cy='10' r='1.2' fill='${c}'/><circle cx='45' cy='12.2' r='1.1' fill='${c}'/>`,
  ].join('')
const rabbitSvg = (c: string) =>
  [
    `<path d='M14 19.5 Q7 22.5 2.5 21.5 M37 18.5 Q43 21 48.5 20' ${animalStroke(c, 'none')}/>`,
    `<circle cx='8.8' cy='14' r='2.2' ${animalStroke(c)}/>`,
    `<path d='M10.5 18.5 Q8.5 12 18 11 Q28 9.5 35 12 Q38.5 13.5 38 16.5 Q37 20 30 20 L14 20 Q11.5 20 10.5 18.5 Z' ${animalStroke(c)}/>`,
    `<path d='M38 10 Q33 4.5 26.5 4.5 Q31 8 37 12 M40.5 9 Q37.5 3 31.5 2 Q35 6 39.5 10.5' ${animalStroke(c)}/>`,
    `<ellipse cx='41.5' cy='13.2' rx='5.4' ry='4.3' ${animalStroke(c)}/>`,
    `<circle cx='43.3' cy='12.3' r='1.1' fill='${c}'/>`,
  ].join('')
const animalAt = (x: number, body: string) => `<g transform='translate(${String(x)} 0) scale(0.5)'>${body}</g>`
/** 동물 한 벌의 폭 — 셋을 붙여 놓는다(처음 120 → 84, 팀장님 2026-12-01). */
const ANIMALS_W = 84
const animalsBg = svgUrl(
  ANIMALS_W,
  PATTERN_H,
  animalAt(3, catSvg(ANIMAL_COLORS.cat)) + animalAt(28.5, dogSvg(ANIMAL_COLORS.dog)) + animalAt(55.5, rabbitSvg(ANIMAL_COLORS.rabbit)),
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
      : style === 'peek'
        ? // 빼꼼냥이 — 아래 선에 딱 붙여 앉힌다 (팀장님 2026-12-01).
          { img: `url("${CAT_STRIP_PNG}")`, size: `${String(CAT_STRIP_W * z)}px ${String(CAT_STRIP_H * z)}px`, pos: `${String(-x)}px ${String(band - line - CAT_STRIP_H * z)}px`, rep: 'repeat-x' }
        : style === 'yoga'
          ? // 요가 친구들 (팀장님 2026-12-02) — 팀장님이 주신 그림 그대로, 발을 아래 선에 맞춰 앉힌다.
            { img: `url("${YOGA_STRIP_PNG}")`, size: `${String(YOGA_STRIP_W * z)}px ${String(YOGA_STRIP_H * z)}px`, pos: `${String(-x)}px ${String(band - line - YOGA_STRIP_H * z)}px`, rep: 'repeat-x' }
          : style === 'coolcat'
            ? // 선글라스 냥이 (팀장님 2026-12-03) — 팀장님 그림 두 마리(오른쪽 보기) + 색 바꾼 한 쌍, 네 마리 반복. 아래 선에 앉힌다.
              { img: `url("${COOLCAT_STRIP_PNG}")`, size: `${String(COOLCAT_STRIP_W * z)}px ${String(COOLCAT_STRIP_H * z)}px`, pos: `${String(-x)}px ${String(band - line - COOLCAT_STRIP_H * z)}px`, rep: 'repeat-x' }
            : style === 'flower'
              ? // 꽃밭 (팀장님 2026-12-14) — 팀장님 그림의 분홍 꽃을 초록 바탕에 불규칙하게. 띠 전체(아래 선 위까지)를 채운다.
                { img: `url("${FLOWER_STRIP_PNG}")`, size: `${String(FLOWER_STRIP_W * z)}px ${String(band - line)}px`, pos: `${String(-x)}px 0px`, rep: 'repeat-x' }
            : style === 'blossom'
              ? // 흰 꽃 물결 (팀장님 2026-12-14) — 청록 바탕·연보라 물결 위에 흰 꽃을 불규칙하게. 띠 전체를 채운다.
                { img: `url("${BLOSSOM_STRIP_PNG}")`, size: `${String(BLOSSOM_STRIP_W * z)}px ${String(band - line)}px`, pos: `${String(-x)}px 0px`, rep: 'repeat-x' }
            : style === 'ribbon'
              ? // 꽃 물결선 (팀장님 2026-12-14) — 팀장님 세로 그림을 옆으로 눕혀 가로 띠로. 띠 전체를 채운다.
                { img: `url("${RIBBON_STRIP_PNG}")`, size: `${String(RIBBON_STRIP_W * z)}px ${String(band - line)}px`, pos: `${String(-x)}px 0px`, rep: 'repeat-x' }
            : style === 'tomato'
              ? // 토마토 칸 (팀장님 2026-12-14) — 팀장님 바둑판 그림의 가로 한 줄(물결 테두리 칸 → 토마토) 반복. 띠 전체를 채운다.
                { img: `url("${TOMATO_STRIP_PNG}")`, size: `${String(TOMATO_STRIP_W * z)}px ${String(band - line)}px`, pos: `${String(-x)}px 0px`, rep: 'repeat-x' }
            : isPhoto(style)
              ? // 그림 구분선 7개 (팀장님 2026-12-15) — 팀장님 그림의 줄무늬를 눕히거나 가로 띠를 떼어 반복. 띠 전체를 채운다.
                { img: `url("${PHOTO_STRIPS[style].png}")`, size: `${String(PHOTO_STRIPS[style].w * z)}px ${String(band - line)}px`, pos: `${String(-x)}px 0px`, rep: 'repeat-x' }
            : { img: { sea: seaBg, wind: windBg, rain: rainBg, animals: animalsBg }[style as 'sea' | 'wind' | 'rain' | 'animals'], size: `${String((style === 'animals' ? ANIMALS_W : 120) * LINE_SCALE * z)}px ${String(ph)}px`, pos: `${String(-x)}px ${String(pad)}px`, rep: 'repeat-x' }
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
/** `from` 구분선 구역의 끝 — 다음 구분선 자리(없으면 끝). */
function zoneEnd(order: readonly string[], from: number, others: ReadonlySet<string>): number {
  for (let i = from + 1; i < order.length; i++) if (others.has(order[i]!)) return i
  return order.length
}

export function labelsBelow(order: readonly string[], dividerSlot: string, spans: readonly LabelSpan[], others: ReadonlySet<string> = new Set()): LabelSpan[] {
  const d = order.indexOf(dividerSlot)
  if (d < 0) return []
  const e = zoneEnd(order, d, others)
  return spans.filter((s) => order.indexOf(s.start) > d && order.indexOf(s.start) < e).sort((a, b) => order.indexOf(a.start) - order.indexOf(b.start))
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
  others: ReadonlySet<string> = new Set(),
): string[] {
  const d = order.indexOf(dividerSlot)
  if (d < 0) return [...order]
  const byId = new Map(spans.map((s) => [s.id, s]))
  const chosen = wanted.map((id) => byId.get(id)).filter((s): s is LabelSpan => !!s)
  const moving = new Set(chosen.flatMap(spanSlots))
  moving.delete(dividerSlot)
  const above = order.slice(0, d).filter((s) => !moving.has(s))
  // 구역에 있지만 고른 목록에 없는 라벨도 지키려면(목록에서 빠질 일은 없지만) 라벨 아닌 행처럼 아래에 둔다.
  const e = zoneEnd(order, d, others)
  const rest = order.slice(d + 1, e).filter((s) => !moving.has(s) && isLive(s))
  const zone: string[] = [dividerSlot]
  chosen.forEach((s, i) => {
    if (i > 0) zone.push('f:-1')
    zone.push(...spanSlots(s))
  })
  if (rest.length > 0) zone.push('f:-1', ...rest)
  // 다음 구분선부터는 그대로 — 사이에 빈 행 하나를 둔다.
  const tail = order.slice(e).filter((s) => !moving.has(s))
  return [...above, ...zone, ...(tail.length > 0 && zone.length > 1 ? ['f:-1'] : []), ...tail]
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
