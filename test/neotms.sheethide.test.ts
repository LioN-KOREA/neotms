import { hiddenGaps } from '../frontend/src/shared/sheetHide'

describe('hidden row/column gaps', () => {
  const all = ['a', 'b', 'c', 'd', 'e']
  it('marks both neighbours of a hidden run', () => {
    const g = hiddenGaps(all, (x) => x === 'b' || x === 'c')
    expect(g.before.get('d')).toEqual(['b', 'c'])
    expect(g.after.get('a')).toEqual(['b', 'c'])
  })
  it('handles runs at both ends', () => {
    const g = hiddenGaps(all, (x) => x === 'a' || x === 'e')
    expect(g.before.get('b')).toEqual(['a'])
    expect(g.after.get('d')).toEqual(['e'])
    expect(g.before.has('a')).toBe(false)
  })
})

import { applyRowHide } from '../frontend/src/shared/sheetHideRows'

describe('applyRowHide', () => {
  it('drops hidden rows, shrinks merged cells and marks the neighbours', () => {
    const rows = ['a', 'b', 'c'].map((rowId) => ({ rowId, height: 24, cells: [{}, rowId === 'a' ? { rowspan: 3 } : {}] as object[] }))
    const out = applyRowHide(rows, new Set(['b']), () => {})
    expect(out.map((r) => r.rowId)).toEqual(['a', 'c'])
    expect((out[0]!.cells[1] as { rowspan: number }).rowspan).toBe(2)
    expect(out[0]!.cells[0]).toHaveProperty('gapBelow')
    expect(out[1]!.cells[0]).toHaveProperty('gapAbove')
  })
})
