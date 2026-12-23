import { evaluateImcFormula } from '../frontend/src/features/imcsheet/imcFormula'
import { evaluateFormula } from '../frontend/src/features/pmsheet/sheetFormula'

describe('CONCATENATE', () => {
  it('칸 주소·범위·글자를 차례로 잇는다', () => {
    const cells = ['가', 1, '다']
    const res = evaluateImcFormula('=CONCATENATE(A1, "-", B1:C1)', { cell: (col) => cells[col] ?? '', named: () => '' })
    expect(res).toEqual({ ok: true, value: '가-1다' })
  })
  it('열 이름 수식 엔진에서도', () => {
    expect(evaluateFormula('=CONCATENATE("a", [열], 2)', () => 'b')).toMatchObject({ ok: true, value: 'ab2' })
  })
})
