import { archiveLabelOf, labelCell, withWholeGroups } from '../frontend/src/features/pmsheet/archiveLabel'
import { freeRowOfArchive, planRestore } from '../frontend/src/features/pmsheet/archiveActions'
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
  it('keeps the label settings on the start row', () => {
    const label = { id: 'L1', monthly: true, hideDone: true }
    expect(archiveLabelOf({ xLabel: labelCell({ id: 'L1', role: 'start', color: '#f00', label }) })?.label).toEqual(label)
  })
  it('moves a whole group when one of its rows is picked', () => {
    const rows = [row('1', 'start'), row('2', 'row'), row('3', 'end'), row('4')]
    expect(withWholeGroups(rows, [rows[1]!]).map((r) => r.id)).toEqual(['1', '2', '3'])
  })
  it('lands a group on adjacent blank rows only, above the divider', () => {
    const jobs = [{ jobId: 'a', ordNo: 1 }]
    const free = [{ pos: 4, values: {}, divider: 'sea' as const }]
    // 0 빈 줄, 1 작업, 2·3 빈 줄, 4 구분선 — 3행 묶음은 들어갈 데가 없어 구분선 위에 끼운다.
    expect(planRestore(jobs, free, [3]).slots).toEqual([4, 5, 6])
    expect(planRestore(jobs, free, [2, 1]).slots).toEqual([2, 3, 0])
  })
  it('does not write the mark into the restored row', () => {
    const made = freeRowOfArchive({ ...row('1', 'row'), jobId: null, rowStyle: {} }, [], 0, null)
    expect(made.values).toEqual({})
  })
})
