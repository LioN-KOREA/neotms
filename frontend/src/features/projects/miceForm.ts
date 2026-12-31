/**
 * MICE 프로젝트 창 도우미 (팀장님 2026-12-10) — 화면 없이 jest 로 시험한다 ('@/' 경로 금지).
 */
import { splitTeams } from '../staff/teamSuggest'

/** 'MICE 역할' = 사용자 관리의 역할 이름이 'MICE' 인 사람 (팀장님 2026-12-10). */
export const MICE_ROLE_NAME = 'MICE'
/** 'IMC 역할' = 역할 이름이 'IMC' 인 사람 (팀장님 2026-12-24 — 영업담당). */
export const IMC_ROLE_NAME = 'IMC'

export function isMiceRole(roleName: string | null | undefined): boolean {
  return (roleName ?? '').trim() === MICE_ROLE_NAME
}

interface Candidate {
  id: string
  name: string | null
  mgrId: string
  roleName?: string | null
  team?: string | null
  position?: string | null
}

/**
 * 총괄PM 기본값 — 등록하는 사람과 **같은 팀**에서 직위가 '팀장' 인 MICE 역할 사람.
 * 팀이 없거나 팀장이 없으면 null(빈칸). 여럿이면 이름 순 첫 사람(목록이 이름 순).
 *
 * 한 사람이 여러 팀에 걸쳐 있을 수 있다 — staff.mgr_team 에 쉼표로 적혀 있다('MICE 1팀, MICE 2팀',
 * 팀장님 2026-12-31, 국장). 그래서 두 칸을 그대로 비교하지 않고 **같은 팀이 하나라도 있는가**를 본다.
 * 그대로 비교하면 국장이 등록할 때만 기본값이 조용히 빈칸로 남는다 — 에러도 안 나는 종류라 더 나쁘다.
 * 내 팀이 여럿이면 적은 순서대로 찾아 첫 팀의 팀장이 먼저다(첫 칸이 주 소속).
 * 한 팀뿐인 사람은 전과 완전히 같게 동작한다.
 */
export function teamLeadOf(
  candidates: readonly Candidate[] | undefined,
  team: string | null | undefined,
): { id: string; title: string; subtitle: string | null } | null {
  const mine = splitTeams(team)
  if (mine.length === 0 || !candidates) return null
  for (const t of mine) {
    const hit = candidates.find((c) => isMiceRole(c.roleName) && splitTeams(c.team).includes(t) && (c.position ?? '').trim() === '팀장')
    if (hit) return { id: hit.id, title: hit.name || hit.mgrId, subtitle: hit.name ? hit.mgrId : null }
  }
  return null
}

/**
 * 업체 담당자 회색 추천 — 친 글자로 **시작하는** 담당자 이름(대소문자 무시) 중 첫 번째.
 * 친 글이 비었거나 이미 이름과 똑같으면 null.
 */
export function contactGhost(typed: string, names: readonly (string | null | undefined)[]): string | null {
  const t = typed.trim()
  if (!t) return null
  const low = typed.toLowerCase()
  const list = names.map((n) => (n ?? '').trim()).filter(Boolean)
  if (list.some((name) => name.toLowerCase() === t.toLowerCase())) return null
  return list.find((name) => name.toLowerCase().startsWith(low)) ?? null
}
