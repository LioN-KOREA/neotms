/**
 * 수식을 치는 중에 칸을 눌러/끌어 주소 넣기 (팀장님 2026-12-23) — 순수 부분.
 */

/** 지금 커서 자리에 칸 주소가 올 수 있는가 — '=' 수식이고, 앞이 = ( , : + - * / ^ & < > 중 하나. */
export function takesRef(value: string, caret: number): boolean {
  if (!value.startsWith('=') || caret < 1) return false
  const before = value.slice(0, caret)
  // 따옴표 글 안에서는 넣지 않는다.
  if ((before.match(/"/g)?.length ?? 0) % 2 === 1) return false
  return /[=(,:+\-*/^&<>]\s*$/.test(before)
}

/** value 의 [from, to) 를 ref 로 바꾼 값과 그 뒤 커서. */
export function putRef(value: string, from: number, to: number, ref: string): { value: string; caret: number } {
  return { value: value.slice(0, from) + ref + value.slice(to), caret: from + ref.length }
}

const parts = (addr: string) => {
  const m = /^([A-Z]+)(\d+)$/.exec(addr)
  if (!m) return null
  let col = 0
  for (const ch of m[1]!) col = col * 26 + (ch.charCodeAt(0) - 64)
  return { col, row: Number(m[2]) }
}
const letters = (col: number): string => (col <= 0 ? '' : letters(Math.floor((col - 1) / 26)) + String.fromCharCode(65 + ((col - 1) % 26)))

/** 'C5' 에서 한 칸 옮긴 주소 — 왼쪽·위 끝을 넘거나 주소가 아니면 null. */
export function stepAddr(addr: string, dc: number, dr: number): string | null {
  const p = parts(addr)
  if (!p || p.col + dc < 1 || p.row + dr < 1) return null
  return `${letters(p.col + dc)}${String(p.row + dr)}`
}

/** 두 칸 → 'A1' 또는 'A1:C3' (왼쪽 위 : 오른쪽 아래). */
export function rangeRef(a: string, b: string): string {
  const x = parts(a)
  const y = parts(b)
  if (!x || !y || a === b) return a
  return `${letters(Math.min(x.col, y.col))}${String(Math.min(x.row, y.row))}:${letters(Math.max(x.col, y.col))}${String(Math.max(x.row, y.row))}`
}

/** 한 칸은 칸의 주소(추가 열의 같은 행은 [열 이름]), 끌면 A1:C3. */
export const dragRef = (start: { addr: string; a1?: string }, end: { addr: string; a1?: string }): string =>
  start.addr === end.addr ? start.addr : rangeRef(start.a1 ?? start.addr, end.a1 ?? end.addr)

/** 수식 글 속 주소 — 색 표시용 (팀장님 2026-12-24). `[열 이름]`, `C5`, `$C$5`, `C5:C10`. 따옴표 글과 함수 이름은 뺀다. */
export interface FormulaRef {
  start: number
  end: number
  text: string
}
export function formulaRefs(value: string): FormulaRef[] {
  if (!value.startsWith('=')) return []
  const out: FormulaRef[] = []
  const re = /"[^"]*"?|\[[^\]]+\]|\$?(?<![A-Za-z0-9_])[A-Za-z]{1,2}\$?\d+(?::\$?[A-Za-z]{1,2}\$?\d+)?(?![A-Za-z0-9_(])/g
  for (const m of value.matchAll(re)) {
    if (m[0].startsWith('"')) continue
    out.push({ start: m.index, end: m.index + m[0].length, text: m[0] })
  }
  return out
}

/** 'C5'·'$C$5:D7' → 0부터가 아닌 (열, 행) 네모. `[열 이름]` 은 null. */
export function refRect(ref: string): { c0: number; c1: number; r0: number; r1: number } | null {
  const [a, b] = ref.replace(/\$/g, '').toUpperCase().split(':')
  const x = parts(a ?? '')
  const y = parts(b ?? a ?? '')
  if (!x || !y) return null
  return { c0: Math.min(x.col, y.col), c1: Math.max(x.col, y.col), r0: Math.min(x.row, y.row), r1: Math.max(x.row, y.row) }
}

export const inRect = (addr: string, rect: { c0: number; c1: number; r0: number; r1: number }): boolean => {
  const p = parts(addr)
  return !!p && p.col >= rect.c0 && p.col <= rect.c1 && p.row >= rect.r0 && p.row <= rect.r1
}
