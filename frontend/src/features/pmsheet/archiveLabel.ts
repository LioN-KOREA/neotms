/**
 * 완료 업무의 별도관리 프로젝트 모양 (팀장님 2026-12-16) — DB 열을 늘리지 않고, 보관 칸 묶음에
 * `xLabel` 하나를 더해 `묶음 id|자리|색` 을 적는다. 열 목록에 없는 키라 화면·복사에는 보이지 않는다.
 */
export const ARCHIVE_LABEL_KEY = 'xLabel'

export interface ArchiveLabelMark {
  id: string
  role: 'start' | 'row' | 'end'
  color: string
}

export const labelCell = (m: ArchiveLabelMark) => ({ t: `${m.id}|${m.role}|${m.color}` })

export function archiveLabelOf(cells: Readonly<Record<string, { t: string } | undefined>>): ArchiveLabelMark | null {
  const [id, role, color] = (cells[ARCHIVE_LABEL_KEY]?.t ?? '').split('|')
  if (!id || (role !== 'start' && role !== 'row' && role !== 'end') || !color) return null
  return { id, role, color }
}

/** 옮겨 가는 행(`leaving`)만 남아 있던 묶음의 끝 띠 — 함께 지운다. */
export function orphanBands(rows: readonly { id: string; cells: Readonly<Record<string, { t: string } | undefined>> }[], leaving: ReadonlySet<string>): string[] {
  return rows
    .filter((r) => archiveLabelOf(r.cells)?.role === 'end')
    .filter((band) => {
      const id = archiveLabelOf(band.cells)!.id
      return rows.every((r) => {
        const m = archiveLabelOf(r.cells)
        return !m || m.id !== id || m.role === 'end' || leaving.has(r.id)
      })
    })
    .map((r) => r.id)
}
