/**
 * MICE 프로젝트 창 도우미 (팀장님 2026-12-10) — 화면 없이 jest 로 시험한다 ('@/' 경로 금지).
 */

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
 * 총괄PM 기본값 — 등록하는 사람이 속한 팀에서 직위가 '팀장' 인 MICE 역할 사람.
 * 팀이 없거나 팀장이 없으면 null(빈칸). 여럿이면 이름 순 첫 사람(목록이 이름 순).
 */
export function teamLeadOf(
  candidates: readonly Candidate[] | undefined,
  team: string | null | undefined,
): { id: string; title: string; subtitle: string | null } | null {
  const t = (team ?? '').trim()
  if (!t || !candidates) return null
  const hit = candidates.find((c) => isMiceRole(c.roleName) && (c.team ?? '').trim() === t && (c.position ?? '').trim() === '팀장')
  return hit ? { id: hit.id, title: hit.name || hit.mgrId, subtitle: hit.name ? hit.mgrId : null } : null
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
