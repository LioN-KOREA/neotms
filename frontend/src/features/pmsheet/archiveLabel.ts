/**
 * 완료 업무의 별도관리 프로젝트 모양 (팀장님 2026-12-16) — DB 열을 늘리지 않고, 보관 칸 묶음에
 * `xLabel` 하나를 더해 `묶음 id|자리|색` 을 적는다. 시작 행에는 뒤에 라벨 설정(JSON)까지 붙여,
 * [내 업무 이동] 때 라벨을 그대로 다시 만든다. 열 목록에 없는 키라 화면·복사에는 보이지 않는다.
 */
import type { PmLabel } from '../../apis/pmsheet.types'

export const ARCHIVE_LABEL_KEY = 'xLabel'

export interface ArchiveLabelMark {
  id: string
  role: 'start' | 'row' | 'end'
  color: string
  label?: PmLabel
}

export const labelCell = (m: ArchiveLabelMark) => ({ t: [m.id, m.role, m.color, ...(m.label ? [JSON.stringify(m.label)] : [])].join('|') })

export function archiveLabelOf(cells: Readonly<Record<string, { t: string } | undefined>>): ArchiveLabelMark | null {
  const [id, role, color, ...rest] = (cells[ARCHIVE_LABEL_KEY]?.t ?? '').split('|')
  if (!id || (role !== 'start' && role !== 'row' && role !== 'end') || !color) return null
  if (rest.length === 0) return { id, role, color }
  try {
    return { id, role, color, label: JSON.parse(rest.join('|')) as PmLabel }
  } catch {
    return { id, role, color }
  }
}

/** 고른 보관 행에 그 묶음의 나머지 행(끝 띠 포함)까지 더한 목록. */
export function withWholeGroups<R extends { id: string; cells: Readonly<Record<string, { t: string } | undefined>> }>(rows: readonly R[], picked: readonly R[]): R[] {
  const ids = new Set(picked.map((r) => r.id))
  const groups = new Set(picked.flatMap((r) => archiveLabelOf(r.cells)?.id ?? []))
  return rows.filter((r) => {
    const m = archiveLabelOf(r.cells)
    return ids.has(r.id) || (!!m && groups.has(m.id))
  })
}
