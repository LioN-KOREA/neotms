/** 주소 검색 결과를 저장할 한 줄로 (팀장님 2026-12-02) — shared/ui/AddressSearch.tsx 가 쓴다. */

/** 카카오 우편번호 서비스가 돌려주는 값 중 쓰는 것만. */
export interface PostcodeData {
  zonecode: string
  roadAddress: string
  jibunAddress: string
  autoJibunAddress?: string
  address: string
  sido: string
  sigungu: string
}

/**
 * 저장할 주소 한 줄 — 도로명 + 괄호 속 지번 (팀장님 2026-12-02).
 * 예: '서울 강남구 테헤란로 152 (역삼동 737)'. 지번의 시·도·시군구는 도로명과 겹치므로 뺀다.
 */
export function formatKrAddress(d: PostcodeData): string {
  const road = d.roadAddress.trim()
  const jibunFull = (d.jibunAddress || d.autoJibunAddress || '').trim()
  if (!road) return jibunFull || d.address.trim()
  if (!jibunFull) return road
  const prefix = [d.sido, d.sigungu].filter(Boolean).join(' ')
  const jibun = prefix && jibunFull.startsWith(prefix) ? jibunFull.slice(prefix.length).trim() : jibunFull
  return jibun ? `${road} (${jibun})` : road
}
