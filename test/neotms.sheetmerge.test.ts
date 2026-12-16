import { applyMerges, mergeOfSelection, readMerge } from '../frontend/src/shared/sheetMerge'

const grid = () => ['r1', 'r2', 'r3'].map((rowId) => ({ rowId, cells: [{}, {}, {}, {}] as object[] }))
const cols = ['#', 'a', 'b', 'c']

describe('sheet cell merge', () => {
  it('turns a selection into an anchor and a value', () => {
    const m = mergeOfSelection(['r1', 'r2', 'r3'], ['a', 'b', 'c'], ['r2', 'r1'], ['c', 'b'])
    expect(m).toMatchObject({ row: 'r1', col: 'b', value: '2|b,c' })
    expect(mergeOfSelection(['r1'], ['a'], ['r1'], ['a'])).toBeNull()
    expect(readMerge(m!.value)).toEqual({ h: 2, cols: ['b', 'c'] })
    expect(readMerge('1|a')).toBeNull()
  })
  it('spans the anchor, stopping at frozen edges', () => {
    const at = (r: string, c: string) => (r === 'r1' && c === 'a' ? { h: 2, cols: ['a', 'b'] } : null)
    expect(applyMerges(grid(), cols, at)[0]!.cells[1]).toEqual({ colspan: 2, rowspan: 2 })
    expect(applyMerges(grid(), cols, at, { cols: 1 })[0]!.cells[1]).toEqual({ rowspan: 2 })
    expect(applyMerges(grid(), cols, at, { rows: 1 })[0]!.cells[1]).toEqual({ colspan: 2 })
  })
})
