/**
 * 팀 이름 추천 (팀장님 2026-12-10) — 사용자 관리의 팀 칸.
 *
 * - 한 번 쓰인 팀은 같은 역할의 다른 사람을 설정할 때 드롭다운 목록에 나온다 (같은 역할 팀이 먼저,
 *   다른 역할에서 쓰인 팀은 그 아래 따로).
 * - 칠 때는 목록을 띄우지 않고, 가장 비슷한 팀 하나를 칸 안에 회색으로 미리 보인다 → Tab 으로 완성.
 *   비슷함 순서: 앞이 같음 > 띄어쓰기·대소문자 무시하고 앞이 같음 > 한글 자모까지 앞이 같음(조합 중 '티' → '팀')
 *   > 중간에 들어 있음. 같은 단계면 같은 역할 팀 → 짧은 이름 → 가나다.
 */

export interface TeamStaffLike {
  team?: string | null
  roleId?: string | null
}

export interface TeamLists {
  /** 같은 역할 사람들이 쓰는 팀 */
  sameRole: string[]
  /** 다른 역할(또는 역할 없음) 사람들만 쓰는 팀 */
  others: string[]
}

const byKo = (a: string, b: string) => a.localeCompare(b, 'ko')

export function teamLists(rows: readonly TeamStaffLike[], roleId: string | null | undefined): TeamLists {
  const same = new Set<string>()
  const all = new Set<string>()
  for (const r of rows) {
    const t = (r.team ?? '').trim()
    if (!t) continue
    all.add(t)
    if (roleId && r.roleId === roleId) same.add(t)
  }
  return {
    sameRole: [...same].sort(byKo),
    others: [...all].filter((t) => !same.has(t)).sort(byKo),
  }
}

const loose = (s: string) => s.replace(/\s+/g, '').toLowerCase()

/** 한글 음절을 자모로 풀어 쓴다 — 조합 중인 글자('티')도 '팀'의 앞부분으로 알아보게. */
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'
const JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'
const JONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ']
export function jamo(s: string): string {
  let out = ''
  for (const ch of s) {
    const c = ch.charCodeAt(0) - 0xac00
    if (c >= 0 && c < 11172) out += CHO[Math.floor(c / 588)] + JUNG[Math.floor((c % 588) / 28)] + JONG[c % 28]
    else out += ch
  }
  return out
}

export interface TeamGuess {
  team: string
  /** 칸 안에 회색으로 보일 글 — 친 글 뒤에 이어 붙는 나머지, 앞이 다르면 ' → 팀 이름'. */
  ghost: string
}

/** 친 글과 가장 비슷한 팀. 친 글이 비었거나 이미 그 팀이면 없음. */
export function bestTeam(text: string, lists: TeamLists): TeamGuess | null {
  const typed = text.trimStart()
  const q = typed.trim()
  if (!q) return null
  const ql = loose(q)
  const qj = jamo(ql)
  const cands = [...lists.sameRole.map((t) => ({ t, same: 0 })), ...lists.others.map((t) => ({ t, same: 1 }))]
  let best: { t: string; key: number[] } | null = null
  for (const { t, same } of cands) {
    if (loose(t) === ql) return null // 이미 있는 팀 이름 그대로 — 더 보일 것 없음
    let rank = -1
    if (t.startsWith(typed)) rank = 0
    else if (loose(t).startsWith(ql)) rank = 1
    else if (jamo(loose(t)).startsWith(qj)) rank = 2
    else if (loose(t).includes(ql) || jamo(loose(t)).includes(qj)) rank = 3
    if (rank < 0) continue
    const key = [rank, same, t.length]
    if (!best || key[0] < best.key[0] || (key[0] === best.key[0] && (key[1] < best.key[1] || (key[1] === best.key[1] && (key[2] < best.key[2] || (key[2] === best.key[2] && byKo(t, best.t) < 0)))))) {
      best = { t, key }
    }
  }
  if (!best) return null
  const t = best.t
  // 한글 조합 중(마지막 글자만 자모로 맞음)이면 그 뒤 나머지를 그대로 이어 보인다 — '맠' → '케팅팀'.
  const composingTail = best.key[0] === 2 && typed.length > 0 && t.startsWith(typed.slice(0, -1)) && t.length > typed.length
  return { team: t, ghost: best.key[0] === 0 || composingTail ? t.slice(typed.length) : ` → ${t}` }
}
