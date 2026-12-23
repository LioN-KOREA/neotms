/**
 * PM·영업 워크시트 칸에 친 '=' 수식을 계산해 값만 남긴다 (팀장님 2026-12-16: =I1+I2 치고 Enter 하면 그 칸에 결과).
 * 칸 주소(I1, SUM(I1:I3))는 화면의 열 글자·행 번호, `[열 이름]` 은 같은 행의 열.
 * 직접 추가한 열의 작업 행에서 `[열 이름]` 만 쓴 수식은 전처럼 수식째 저장한다(행이 바뀌면 따라 계산).
 * 주소는 정렬·열 옮기기로 다른 칸을 가리키게 되므로 수식을 저장하지 않는다.
 */
import { evaluateImcFormula } from '../imcsheet/imcFormula'
import { asNumber } from './sheetFormat'
import { isFormula } from './sheetFormula'

/** 따옴표 글·[열 이름] 밖에 칸 주소가 있는지. */
export function hasCellAddress(text: string): boolean {
  const bare = text.replace(/"(?:[^"]|"")*"|\[[^\]]*\]/g, ' ')
  return /(?<![A-Za-z_0-9.가-힣])\$?[A-Za-z]{1,3}\$?\d+(?![A-Za-z_0-9(])/.test(bare)
}

export interface TypedContext {
  /** 수식째 둘 수 있는 칸(추가 열의 작업 행). */
  keepLive: boolean
  /** 수식을 치는 칸 — 0부터. 자기 자신을 가리키면 거절. */
  self: { col: number; row: number; label: string } | null
  /** 화면의 (열, 행) 칸 글자 — 0부터. */
  cell: (col: number, row: number) => string
  /** 같은 행의 `[열 이름]` 글자 — 없는 열이면 null. */
  named: (label: string) => string | null
}

/** 친 글이 수식이 아니면 그대로, 수식이면 계산한 값 글 — 빈 줄은 저장한 글이 그대로 보이므로 세 자리 쉼표를 넣는다(숫자 칸은 저장할 때 뗀다). */
export function computeTyped(text: string, ctx: TypedContext): { ok: true; text: string } | { ok: false; reason: string } {
  const t = text.trim()
  if (!isFormula(t) || (ctx.keepLive && !hasCellAddress(t))) return { ok: true, text }
  const value = (s: string) => (s.trim() === '' ? '' : (asNumber(s) ?? s))
  const selfError = () => new Error('수식이 자기 칸을 가리킵니다.')
  const res = evaluateImcFormula(t, {
    cell: (col, row) => {
      if (ctx.self && ctx.self.col === col && ctx.self.row === row) throw selfError()
      return value(ctx.cell(col, row))
    },
    named: (label) => {
      if (ctx.self && ctx.self.label === label) throw selfError()
      const s = ctx.named(label)
      if (s === null) throw new Error(`열 [${label}] 이 없습니다.`)
      return value(s)
    },
  })
  return res.ok ? { ok: true, text: resultText(res.value) } : res
}

/** 계산 결과의 글 — 숫자는 세 자리 쉼표. */
export function resultText(v: number | string | boolean): string {
  if (typeof v === 'number') {
    const r = Math.round(v * 1e6) / 1e6
    return (Object.is(r, -0) ? 0 : r).toLocaleString('ko-KR', { maximumFractionDigits: 6 })
  }
  return typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : v
}
