/** 고른 칸 정보 보관 (팀장님 2026-12-14) — 시트가 쓰고 탭 줄 자리(SelectionStatSlot)가 읽는다. */
let current: string | null = null
const listeners = new Set<() => void>()
export function publish(text: string | null) {
  if (text === current) return
  current = text
  listeners.forEach((f) => f())
}
export const subscribe = (f: () => void) => {
  listeners.add(f)
  return () => listeners.delete(f)
}

export const currentStat = () => current
