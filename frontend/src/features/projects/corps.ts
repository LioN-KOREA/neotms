/**
 * 프로젝트 법인 (팀장님 2026-12-08, db/032).
 *
 * 등록·수정창의 법인 칸 목록. 고른 법인의 앞 글자가 프로젝트 코드 앞 글자가 된다(PRJ_000123, WPJ_000001 …),
 * 번호는 법인마다 따로 센다. 코드는 처음 정해지면 바뀌지 않는다 — 수정창에서 법인을 바꿔도 그대로.
 * 서버 `PROJECT_CORP_PREFIXES`(NeotmsCodes.ts)·db/032 의 corp.prj_prefix 와 같은 목록이다.
 */
export const PROJECT_CORPS = [
  { prefix: 'PRJ', name: '(주)라이온코리아' },
  { prefix: 'LPJ', name: 'LioNKOREA' },
  { prefix: 'BPJ', name: 'LION' },
  { prefix: 'WPJ', name: '(주)워드캣' },
  { prefix: 'JPJ', name: '제이제이커뮤니케이션즈' },
  { prefix: 'TRJ', name: '여행업' },
] as const

export type ProjectCorpPrefix = (typeof PROJECT_CORPS)[number]['prefix']

/** 기본 법인 — IMC·MICE 매니저는 (주)워드캣, 나머지(영업담당·PM 등)는 (주)라이온코리아. */
export function defaultCorpPrefix(imcOrMice: boolean): ProjectCorpPrefix {
  return imcOrMice ? 'WPJ' : 'PRJ'
}

/** 앞 글자 → 법인 이름. 모르는 값이면 null. */
export function corpNameOf(prefix: string | null | undefined): string | null {
  return PROJECT_CORPS.find((c) => c.prefix === prefix)?.name ?? null
}

/** L10N 역할 새 프로젝트의 기본 법인 — LioNKOREA (팀장님 2026-12-17). */
export const L10N_CORP_PREFIX: ProjectCorpPrefix = 'LPJ'
