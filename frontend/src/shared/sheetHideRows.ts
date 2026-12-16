/**
 * ReactGrid 시트의 행 숨기기 (팀장님 2026-12-16) — 만든 줄에서 숨긴 줄을 빼고, 세로로 합친 칸의 줄 수·높이를 줄이고,
 * 숨긴 자리 앞뒤의 행 번호 칸에 펼치기 화살표를 붙인다.
 */
import { hiddenGaps } from './sheetHide'

interface HideCell {
  rowspan?: number
  inner?: { height?: unknown }
  gapAbove?: () => void
  gapBelow?: () => void
}
interface HideRow {
  rowId: string | number
  height?: number
}

export function applyRowHide<C extends object, R extends HideRow & { cells: C[] }>(rows: readonly R[], hidden: ReadonlySet<string>,
  show: (ids: string[]) => void,
  /** 숨기되 화살표를 남기지 않을 줄 (라벨의 완료 행처럼 따로 펼치는 단추가 있는 것). */
  quiet: ReadonlySet<string> = new Set(),
): R[] {
  const ids = rows.map((r) => String(r.rowId))
  if (!ids.some((id) => hidden.has(id) || quiet.has(id))) return [...rows]
  const gaps = hiddenGaps(ids, (id) => hidden.has(id) || quiet.has(id))
  return rows.flatMap((row, i) => {
    const id = ids[i]!
    if (hidden.has(id) || quiet.has(id)) return []
    const cells = row.cells.map((cell) => {
      const c = cell as HideCell
      if (!c.rowspan || c.rowspan <= 1) return cell
      const block = rows.slice(i, i + c.rowspan).filter((r) => !hidden.has(String(r.rowId)) && !quiet.has(String(r.rowId)))
      if (block.length === c.rowspan) return cell
      const height = block.reduce((n, r) => n + (r.height ?? 0), 0) - 1
      return { ...cell, rowspan: block.length, ...(typeof c.inner?.height === 'number' ? { inner: { ...c.inner, height } } : {}) }
    })
    const manual = (list: string[] | undefined) => {
      const own = list?.filter((x) => hidden.has(x))
      return own && own.length > 0 ? own : undefined
    }
    const above = manual(gaps.before.get(id))
    const below = manual(gaps.after.get(id))
    if (above || below) cells[0] = { ...cells[0]!, gapAbove: above ? () => show(above) : undefined, gapBelow: below ? () => show(below) : undefined }
    return [{ ...row, cells }]
  })
}
