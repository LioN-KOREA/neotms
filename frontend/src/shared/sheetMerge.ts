/**
 * 셀 합치기 (팀장님 2026-12-16) — 값은 지우지 않고 왼쪽 위 칸이 넓어져 덮기만 한다.
 * 합친 정보는 왼쪽 위 칸에 글자 하나: `줄 수|열 키,열 키…`.
 */
export interface Merge {
  h: number
  cols: string[]
}

export function readMerge(value: unknown): Merge | null {
  if (typeof value !== 'string') return null
  const [h, cols] = value.split('|')
  const list = (cols ?? '').split(',').filter(Boolean)
  const n = Number(h)
  return Number.isInteger(n) && n >= 1 && list.length >= 1 && (n > 1 || list.length > 1) ? { h: n, cols: list } : null
}

/** 고른 칸들(줄 id·열 키)의 네모 → 왼쪽 위 칸과 저장할 글자. 한 칸뿐이면 null. */
export function mergeOfSelection(
  rowOrder: readonly string[],
  colOrder: readonly string[],
  rows: readonly string[],
  cols: readonly string[],
): { row: string; col: string; value: string; rows: string[]; cols: string[] } | null {
  const ri = rows.map((r) => rowOrder.indexOf(r)).filter((i) => i >= 0)
  const ci = cols.map((c) => colOrder.indexOf(c)).filter((i) => i >= 0)
  if (ri.length === 0 || ci.length === 0) return null
  const rs = rowOrder.slice(Math.min(...ri), Math.max(...ri) + 1)
  const cs = colOrder.slice(Math.min(...ci), Math.max(...ci) + 1)
  if (rs.length * cs.length < 2) return null
  return { row: rs[0]!, col: cs[0]!, value: `${String(rs.length)}|${cs.join(',')}`, rows: rs, cols: cs }
}

interface SpanCell {
  colspan?: number
  rowspan?: number
}

/**
 * 만든 줄에 합치기를 얹는다. `colIds[i]` 는 `cells[i]` 의 열 키. 고정 행·열 경계는 넘지 않고
 * (ReactGrid 가 제대로 못 그린다), 이미 합쳐진 칸과 겹치면 건너뛴다.
 */
export function applyMerges<C extends object, R extends { rowId: string | number; cells: C[] }>(
  rows: readonly R[],
  colIds: readonly string[],
  mergeAt: (rowId: string, colKey: string) => Merge | null,
  freeze: { rows?: number; cols?: number } = {},
): R[] {
  const fr = freeze.rows ?? 0
  const fc = freeze.cols ?? 0
  const out = rows.map((r) => ({ ...r, cells: [...r.cells] }))
  const taken = new Set<string>()
  out.forEach((row, i) => {
    row.cells.forEach((cell, j) => {
      const m = mergeAt(String(row.rowId), colIds[j] ?? '')
      if (!m || taken.has(`${String(i)}:${String(j)}`)) return
      let w = 1
      while (j + w < row.cells.length && m.cols.includes(colIds[j + w] ?? '')) w++
      let h = Math.min(m.h, out.length - i)
      if (i < fr) h = Math.min(h, fr - i)
      // cells[0] 은 행 번호 — 고정 열은 그 뒤 fc 칸.
      if (j <= fc) w = Math.min(w, fc - j + 1 > 0 && fc > 0 ? fc - j + 1 : w)
      if (w * h < 2) return
      for (let y = i; y < i + h; y++) {
        for (let x = j; x < j + w; x++) {
          const c = out[y]!.cells[x] as SpanCell | undefined
          if (!c || taken.has(`${String(y)}:${String(x)}`) || (c.colspan ?? 1) > 1 || (c.rowspan ?? 1) > 1) return
        }
      }
      for (let y = i; y < i + h; y++) for (let x = j; x < j + w; x++) taken.add(`${String(y)}:${String(x)}`)
      row.cells[j] = { ...cell, ...(w > 1 ? { colspan: w } : {}), ...(h > 1 ? { rowspan: h } : {}) }
    })
  })
  return out
}
