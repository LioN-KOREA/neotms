/** 손으로 만든 입력 표의 떨어진 칸 고르기 — 화면과 상관없는 계산 (시험용). 칸 열쇠는 '행:열'. */
export interface PickedCell {
  r: number
  c: number
}

/** 칸 입력칸의 id('…-행-열') 또는 data-sub-cell('행:열') → '행:열'. 칸이 아니면 null. */
export function cellKeyOf(id: string, subCell: string | undefined): string | null {
  if (subCell) return subCell
  const m = /-(\d+)-(\d+)$/.exec(id)
  return m ? `${m[1]!}:${m[2]!}` : null
}

export const parseKey = (key: string): PickedCell => {
  const [r, c] = key.split(':').map(Number) as [number, number]
  return { r, c }
}

/** base 에 a~b 를 모서리로 한 사각형 칸을 더한다 (Ctrl+끌기). */
export function withRect(base: ReadonlySet<string>, a: string, b: string): Set<string> {
  const x = parseKey(a)
  const y = parseKey(b)
  const out = new Set(base)
  for (let r = Math.min(x.r, y.r); r <= Math.max(x.r, y.r); r++) for (let c = Math.min(x.c, y.c); c <= Math.max(x.c, y.c); c++) out.add(`${String(r)}:${String(c)}`)
  return out
}
