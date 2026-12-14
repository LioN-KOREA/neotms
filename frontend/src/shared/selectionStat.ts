/**
 * 고른 칸 정보 계산 (팀장님 2026-12-14) — 화면 없이 jest 가 시험한다. 보이는 자리는 ui/SelectionStat.tsx.
 */
import { asNumber } from '../features/pmsheet/sheetFormat'

/** 고른 칸 글자들 → 보일 글 (없으면 null). */
export function selectionStatText(values: readonly string[]): string | null {
  if (values.length < 2) return null
  let sum = 0
  let nums = 0
  let filled = 0
  for (const v of values) {
    const t = v.trim()
    if (!t) continue
    filled++
    const n = asNumber(t)
    if (n !== null) {
      sum += n
      nums++
    }
  }
  if (nums > 0) {
    const r = Math.round(sum * 100) / 100
    return `합계: ${r.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}`
  }
  return filled > 0 ? `개수: ${filled.toLocaleString('ko-KR')}` : null
}

export interface StatRow {
  rowId: string | number
  cells: readonly unknown[]
}
export interface StatRange {
  rows: readonly { rowId: string | number }[]
  columns: readonly { columnId: string | number }[]
}

/** ReactGrid 행·고른 범위 → 고른 칸의 글자 (머리 칸·행 번호 칸 빼고, 겹친 칸은 한 번). */
export function selectedTexts(rows: readonly StatRow[], columnIds: readonly (string | number)[], ranges: readonly StatRange[]): string[] {
  const rowBy = new Map(rows.map((r) => [String(r.rowId), r]))
  const colAt = new Map(columnIds.map((c, i) => [String(c), i]))
  const seen = new Set<string>()
  const out: string[] = []
  for (const rg of ranges) {
    for (const r of rg.rows) {
      const row = rowBy.get(String(r.rowId))
      if (!row) continue
      for (const c of rg.columns) {
        const i = colAt.get(String(c.columnId))
        if (i === undefined) continue
        const k = `${String(r.rowId)}\u0001${String(c.columnId)}`
        if (seen.has(k)) continue
        seen.add(k)
        const cell = row.cells[i] as { type?: string; text?: unknown } | undefined
        if (!cell || cell.type !== 'sheet') continue
        out.push(typeof cell.text === 'string' ? cell.text : '')
      }
    }
  }
  return out
}

