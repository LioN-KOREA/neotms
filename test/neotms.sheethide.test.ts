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
