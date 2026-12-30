/** fitInView 의 계산 부분 — 화면(DOM) 없이 시험한다. */
export const MARGIN = 6

export type Span = { top: number; bottom: number }

/** 아래로 펼칠지 위로 펼칠지와 쓸 수 있는 높이. 아래에 다 들어가면 아래, 아니면 넓은 쪽. */
export function dropPlacement(anchor: Span, height: number, bounds: Span, gap = 2): { up: boolean; room: number } {
  const below = bounds.bottom - anchor.bottom - gap - MARGIN
  const above = anchor.top - bounds.top - gap - MARGIN
  const up = height > below && above > below
  return { up, room: Math.max(60, up ? above : below) }
}
