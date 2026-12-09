/** IMC·MICE 프로젝트 창의 총괄PM·담당PM (팀장님 2026-12-09). */
/** 담당PM 목록에서 총괄PM 자리 맞추기 — 옛 총괄PM 을 빼고 새 총괄PM 을 맨 앞에 (팀장님 2026-12-09). */
export function withLead<T extends { id: string }>(list: readonly T[], prev: T | null, next: T | null): T[] {
  const rest = list.filter((o) => o.id !== prev?.id && o.id !== next?.id)
  return next ? [next, ...rest] : rest
}
