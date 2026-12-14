/**
 * 등록창 시트 입력란의 산술 수식 (팀장님 2026-12-14) — '=1500*3', '=(120000+30000)/2', '=ROUND(100/3, 0)', '=SUM(1,2,3)'.
 * 시트 안 칸이면 칸 주소도 쓴다 ('=E3*2', '=SUM(E1:E5)' — `cell` 로 그 시트의 칸 글자를 받는다, 2026-12-14 '가').
 * 결과는 값만 남긴다(수식은 저장하지 않음). 화면 없이 jest 가 시험한다.
 */
import { evaluateImcFormula } from '../features/imcsheet/imcFormula'
import { asNumber } from '../features/pmsheet/sheetFormat'

export const isArithmetic = (text: string) => text.trimStart().startsWith('=')

/**
 * '=' 로 시작하면 계산한다 — 숫자가 나오면 소수 둘째 자리까지 반올림한 글(쉼표 없음), 아니면 이유.
 * '=' 로 시작하지 않으면 null.
 */
export function evalArithmetic(
  text: string,
  cell?: ((col: number, row: number) => string) | null,
): { ok: true; value: string } | { ok: false; reason: string } | null {
  if (!isArithmetic(text)) return null
  const res = evaluateImcFormula(text, {
    cell: (col, row) => {
      if (!cell) throw new Error('이 칸에서는 칸 주소를 쓸 수 없습니다 — 숫자와 + - * / ( ) 로 계산해 주세요.')
      const t = cell(col, row)
      if (t === '') return ''
      return asNumber(t) ?? t
    },
    named: () => {
      throw new Error('등록창 시트에서는 [열 이름] 을 쓸 수 없습니다 — 숫자와 + - * / ( ) 로 계산해 주세요.')
    },
  })
  if (!res.ok) return res
  const v = typeof res.value === 'number' ? res.value : Number(String(res.value).replace(/,/g, ''))
  if (typeof res.value === 'boolean' || !Number.isFinite(v)) return { ok: false, reason: '계산 결과가 숫자가 아닙니다.' }
  const r = Math.round(v * 100) / 100
  return { ok: true, value: String(Object.is(r, -0) ? 0 : r) }
}

/** 주소를 넣을 자리인지 — 커서 앞(공백 빼고)이 '=' 연산자 '(' ',' ':' 이면. */
export function wantsOperand(text: string, caret: number): boolean {
  const before = text.slice(0, caret).trimEnd()
  return /[=+\-*/^(,:&<>]$/.test(before)
}
