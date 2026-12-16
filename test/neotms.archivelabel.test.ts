import { archiveLabelOf, labelCell, orphanBands } from '../frontend/src/features/pmsheet/archiveLabel'
import { archiveLines } from '../frontend/src/features/pmsheet/archiveModel'

const row = (id: string, role?: 'start' | 'row' | 'end') => ({
  id,
  handoverAt: '2026-12-01T00:00:00+09:00',
  archivedAt: '2026-12-10T00:00:00+09:00',
  cells: (role ? { xLabel: labelCell({ id: 'L1', role, color: '#ff0000' }) } : {}) as Record<string, { t: string }>,
})

describe('labelled group in the completed sheet', () => {
  it('reads the mark', () => {
    expect(archiveLabelOf(row('1', 'start').cells)).toEqual({ id: 'L1', role: 'start', color: '#ff0000' })
    expect(archiveLabelOf({})).toBeNull()
  })
  it('does not number or count the end band', () => {
    const lines = archiveLines([row('1', 'start'), row('2', 'row'), row('3', 'end'), row('4')], 2026, (r) => archiveLabelOf(r.cells)?.role === 'end')
    expect(lines[0]).toMatchObject({ kind: 'month', count: 3 })
    expect(lines.flatMap((l) => (l.kind === 'row' ? [l.no] : []))).toEqual([1, 2, 2, 3])
  })
  it('drops the band only when its whole group leaves', () => {
    const rows = [row('1', 'start'), row('2', 'row'), row('3', 'end')]
    expect(orphanBands(rows, new Set(['1']))).toEqual([])
    expect(orphanBands(rows, new Set(['1', '2']))).toEqual(['3'])
  })
})
