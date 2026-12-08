/**
 * 엑셀 인보이스 → 한 장의 '쪽' 배치 (팀장님 2026-12-08) — DOM 없는 순수 함수 (jest 가 그대로 시험한다).
 *
 *   데이터가 있는 칸의 범위만 (앞뒤 빈 행·열은 자른다) 엑셀처럼 칸을 그린다: 열 폭·행 높이·칸 합치기·굵은 글씨·채우기 색·정렬.
 *   그린 쪽은 PDF 처럼 원본 보기에 쓰이고, 칸 하나가 글자 조각(Token) 하나 — PO 번호·금액 칸에 상자를 친다.
 */

export interface SheetCell {
  r: number
  c: number
  text: string
  bold?: boolean
  align?: 'left' | 'center' | 'right'
  /** '#RRGGBB' */
  fill?: string
  /** '#RRGGBB' */
  color?: string
}

export interface PlacedCell extends SheetCell {
  x: number
  y: number
  w: number
  h: number
}

export interface SheetLayout {
  width: number
  height: number
  /** 칸 경계선 (가로·세로 위치). */
  cols: number[]
  rows: number[]
  cells: PlacedCell[]
  /** 합쳐진 칸의 범위 (경계선을 지우는 데). */
  merged: { x: number; y: number; w: number; h: number }[]
}

/** 'B2:D3' → 행·열 번호 (1부터). */
export function parseRange(ref: string): { r1: number; c1: number; r2: number; c2: number } | null {
  const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/i.exec(ref.replace(/\$/g, '').trim())
  if (!m) return null
  const col = (s: string) => [...s.toUpperCase()].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0)
  const c1 = col(m[1]!)
  const r1 = Number(m[2])
  const c2 = m[3] ? col(m[3]) : c1
  const r2 = m[4] ? Number(m[4]) : r1
  return { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) }
}

/** 엑셀 열 폭(글자 수) → px. 기본 8.43 → 64px. */
export const colPx = (chars: number | undefined) => Math.round((chars ?? 8.43) * 7 + 5)
/** 엑셀 행 높이(pt) → px. 기본 15pt → 20px. */
export const rowPx = (pt: number | undefined) => Math.round(((pt ?? 15) * 4) / 3)

const MAX_ROWS = 1000
const MAX_COLS = 60

export function layoutSheet(
  cells: readonly SheetCell[],
  colWidth: (c: number) => number | undefined,
  rowHeight: (r: number) => number | undefined,
  merges: readonly string[],
): SheetLayout | null {
  const filled = cells.filter((c) => c.text.trim() !== '')
  if (filled.length === 0) return null
  let r1 = Infinity
  let c1 = Infinity
  let r2 = 0
  let c2 = 0
  for (const c of filled) {
    r1 = Math.min(r1, c.r)
    c1 = Math.min(c1, c.c)
    r2 = Math.max(r2, c.r)
    c2 = Math.max(c2, c.c)
  }
  r2 = Math.min(r2, r1 + MAX_ROWS - 1)
  c2 = Math.min(c2, c1 + MAX_COLS - 1)
  const cols = [0]
  for (let c = c1; c <= c2; c++) cols.push(cols[cols.length - 1]! + colPx(colWidth(c)))
  const rows = [0]
  for (let r = r1; r <= r2; r++) rows.push(rows[rows.length - 1]! + rowPx(rowHeight(r)))
  const xOf = (c: number) => cols[Math.max(0, Math.min(c - c1, cols.length - 1))]!
  const yOf = (r: number) => rows[Math.max(0, Math.min(r - r1, rows.length - 1))]!

  const spans = merges
    .map(parseRange)
    .filter((m): m is NonNullable<typeof m> => m !== null && m.r2 >= r1 && m.r1 <= r2 && m.c2 >= c1 && m.c1 <= c2)
  const merged = spans.map((m) => {
    const x = xOf(Math.max(m.c1, c1))
    const y = yOf(Math.max(m.r1, r1))
    return { x, y, w: xOf(Math.min(m.c2, c2) + 1) - x, h: yOf(Math.min(m.r2, r2) + 1) - y }
  })

  const placed: PlacedCell[] = []
  for (const cell of filled) {
    if (cell.r < r1 || cell.r > r2 || cell.c < c1 || cell.c > c2) continue
    const span = spans.find((m) => cell.r >= m.r1 && cell.r <= m.r2 && cell.c >= m.c1 && cell.c <= m.c2)
    if (span && (span.r1 !== cell.r || span.c1 !== cell.c)) continue // 합친 칸의 첫 칸만 글자가 보인다
    const ra = span ? span.r1 : cell.r
    const ca = span ? span.c1 : cell.c
    const rb = span ? Math.min(span.r2, r2) : cell.r
    const cb = span ? Math.min(span.c2, c2) : cell.c
    const x = xOf(ca)
    const y = yOf(ra)
    placed.push({ ...cell, x, y, w: xOf(cb + 1) - x, h: yOf(rb + 1) - y })
  }
  return { width: cols[cols.length - 1]!, height: rows[rows.length - 1]!, cols, rows, cells: placed, merged }
}

/** 엑셀 숫자 서식 흉내 — 쉼표(#,##0)와 소수 자리(0.00)만. 날짜·글자는 cellText 그대로. */
export function formatNumber(n: number, numFmt: string | undefined): string {
  const fmt = (numFmt ?? '').split(';')[0] ?? ''
  const dec = /\.(0+)/.exec(fmt)?.[1]?.length
  const comma = fmt.includes(',')
  if (dec === undefined && !comma) return String(Math.round(n * 1000) / 1000)
  return n.toLocaleString('en-US', {
    minimumFractionDigits: dec ?? 0,
    maximumFractionDigits: dec ?? 3,
    useGrouping: comma,
  })
}

/** exceljs 색 'FFRRGGBB' → '#RRGGBB' (테마 색은 모른다 → 없음). */
export function argbColor(argb: unknown): string | undefined {
  if (typeof argb !== 'string' || !/^[0-9A-F]{8}$/i.test(argb)) return undefined
  return `#${argb.slice(2).toUpperCase()}`
}
