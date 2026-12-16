import { computeTyped, hasCellAddress, type TypedContext } from '../frontend/src/features/pmsheet/sheetCompute'

// I열(8) 1·2행에 6,000 / 5,555 — 팀장님이 시험한 모양 (2026-12-16).
const grid: Record<string, string> = { '8:0': '6,000', '8:1': '5,555', '8:2': '' }
const ctx: TypedContext = {
  keepLive: false,
  self: { col: 8, row: 14, label: '원본 분량' },
  cell: (col, row) => grid[`${String(col)}:${String(row)}`] ?? '',
  named: (label) => (label === '감수 분량' ? '1,000' : label === '원본 분량' ? '' : null),
}

describe('PM 워크시트 칸 수식', () => {
  test('칸 주소를 더하면 값만 남는다', () => {
    expect(computeTyped('=I1+I2', ctx)).toEqual({ ok: true, text: '11,555' })
    expect(computeTyped('=SUM(I1:I3)', ctx)).toEqual({ ok: true, text: '11,555' })
    expect(computeTyped('=[감수 분량]*2', ctx)).toEqual({ ok: true, text: '2,000' })
  })
  test('수식이 아니면 그대로', () => {
    expect(computeTyped('6,000', ctx)).toEqual({ ok: true, text: '6,000' })
  })
  test('자기 칸·없는 열은 거절', () => {
    expect(computeTyped('=[원본 분량]+[원본 분량]', ctx).ok).toBe(false)
    expect(computeTyped('=I15+1', ctx).ok).toBe(false)
    expect(computeTyped('=[없는 열]', ctx).ok).toBe(false)
  })
  test('추가 열의 [열 이름] 수식은 수식째, 주소가 있으면 값', () => {
    const live = { ...ctx, keepLive: true }
    expect(computeTyped('=[감수 분량]*2', live)).toEqual({ ok: true, text: '=[감수 분량]*2' })
    expect(computeTyped('=I1*2', live)).toEqual({ ok: true, text: '12,000' })
  })
  test('따옴표·[] 안 글은 주소로 보지 않는다', () => {
    expect(hasCellAddress('=IF([A1 분량]="B2", 1, 2)')).toBe(false)
    expect(hasCellAddress('=A1+1')).toBe(true)
  })
})
