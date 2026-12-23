/**
 * 시트 칸의 하이퍼링크 (팀장님 2026-12-23) — 화면을 가져오지 않는다 (jest 가 그대로 시험).
 *
 * 저장은 칸 서식의 `link` 한 글자값:
 *   * 'https://…'   : 사람이 넣은 링크 — 칸 글 전체에 걸린다. 넣을 때의 글(`linkText`)을 함께 저장해,
 *                     글을 바꾸면 링크가 저절로 떨어진다 (구글 스프레드시트처럼).
 *   * '!https://…'  : 자동으로 걸린 그 주소를 사람이 지웠다 — 다른 주소를 적으면 다시 걸린다.
 *   * 없음          : 글 속의 주소에 자동으로 걸린다.
 */

/** http(s) 주소만 (javascript: 따위는 걸지 않는다). */
export const safeUrl = (url: string | null | undefined): string | undefined => (url && /^https?:\/\/[^\s]+$/i.test(url.trim()) ? url.trim() : undefined)

/** 사람이 적은 주소 — 'www.…'·'docs.google.com/…' 처럼 앞이 빠진 것은 https 를 붙인다. 주소가 아니면 null. */
export function normalizeUrl(input: string): string | null {
  const t = input.trim()
  if (!t || /\s/.test(t)) return null
  if (/^https?:\/\//i.test(t)) return t
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(t)) return null
  return /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]|$)/i.test(t) ? `https://${t}` : null
}

export interface FoundLink {
  url: string
  /** 링크 모양으로 그릴 글자 범위. */
  start: number
  end: number
}

const STRICT = /https?:\/\/[^\s<>"']+|(?<![\w@.\\/-])www\.[^\s<>"']+/i
/** 카카오 아지트·구글닥스 — 'docs.google.com/…' 처럼 경로가 붙은 도메인도. */
const LOOSE = /https?:\/\/[^\s<>"']+|(?<![\w@.\\/-])(?:www\.[^\s<>"']+|(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s<>"']*)/i

/** 글 속의 첫 주소. */
export function findUrl(text: string, loose = false): FoundLink | null {
  const m = (loose ? LOOSE : STRICT).exec(text)
  if (!m) return null
  const shown = m[0].replace(/[.,;:)\]}]+$/, '')
  const url = /^https?:\/\//i.test(shown) ? shown : `https://${shown}`
  return safeUrl(url) ? { url, start: m.index, end: m.index + shown.length } : null
}

/** 그 칸에 걸 링크. */
export function cellLink(text: string, stored: string | null | undefined, loose = false, storedText?: string | null): FoundLink | null {
  if (stored && !stored.startsWith('!') && (storedText == null || storedText === text)) {
    const url = safeUrl(stored)
    if (url) return text ? { url, start: 0, end: text.length } : null
  }
  const found = findUrl(text, loose)
  return found && stored !== `!${found.url}` ? found : null
}

/** 서버가 받는 길이를 넘는 글은 묶지 않는다 (글이 바뀌어도 링크가 남는다). */
export const boundLinkText = (text: string): string | undefined => (text.length <= 500 ? text : undefined)
