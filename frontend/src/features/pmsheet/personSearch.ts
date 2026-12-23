/**
 * 번역가 이름 찾기 — 칸 편집기(PersonEditor)·바로 치기 목록(PersonTyping)·글자색이 함께 쓴다 (팀장님 2026-12-23).
 */
import { useEffect, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { fetchTranslators } from '@/apis/neotms.api'
import { useCodeText, useTranslators } from '@/apis/queries/neotms.query'
import { useTranslatorSuggestions } from '@/apis/pmsheet.api'
import { formatDate } from '@/shared/utils/format'

export interface PersonOption {
  id: string
  title: string
  sub: string
}

function useSettled(value: string, ms = 200): string {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const t = window.setTimeout(() => setSettled(value), ms)
    return () => window.clearTimeout(t)
  }, [value, ms])
  return settled
}

/** 조합 중인 끝의 낱자모(ㄱ·ㅏ …)는 빼고 찾는다 — '김ㅊ' 이면 '김' 으로. */
export const searchText = (text: string): string => text.trim().replace(/[ㄱ-ㅎㅏ-ㅣ]+$/, '')

/** 치는 글에 맞는 후보. 아직 고치지 않았거나 비었으면 추천 번역가. */
export function usePersonOptions(text: string, edited: boolean, jobId: string | null) {
  const typed = text.trim()
  const q = useSettled(searchText(text))
  const search = useTranslators({ limit: 12, q: q || undefined }, edited && q.length > 0)
  const suggest = useTranslatorSuggestions(jobId)
  const names = useCodeText()

  const found: PersonOption[] = (search.data?.pages.flatMap((p) => p.items) ?? []).map((r) => ({
    id: r.id,
    title: r.tranName || r.tranCode,
    sub: [
      /* 서버가 코드값으로 이어 보낸 언어쌍(`tran_langs`)을 이름으로 — `PoPickers` 의 같은 칸. */
      (r.tranLangs ?? '')
        .split(',')
        .filter(Boolean)
        .map((pair) => pair.split('>').filter(Boolean).map((c) => names.name(c)).join('→'))
        .join(', ') || '언어 미등록',
      r.tranEmail || '',
    ]
      .filter(Boolean)
      .join(' · '),
  }))
  const recommended: PersonOption[] = (suggest.data ?? []).map((s) => ({
    id: s.translatorId,
    title: s.name,
    sub: `이전 인계일 ${s.lastHandoverAt ? formatDate(s.lastHandoverAt) : '-'} · ${s.prjCode ?? ''} · ${String(s.times)}회`,
  }))
  const showRecommended = !edited || typed === ''
  const options = showRecommended ? recommended : found
  const top = options[0]
  const ghost = !showRecommended && top && top.title.toLowerCase().startsWith(text.toLowerCase()) ? top.title.slice(text.length) : ''
  return { typed, options, ghost, showRecommended, loading: showRecommended ? suggest.isLoading : search.isLoading }
}

export const nameKey = (name: string): string => name.trim().toLowerCase()

/** 동시에 4개까지만 — 시트를 열 때 이름 수만큼 한꺼번에 보내지 않는다 (서버 동시 실행 여유). */
let running = 0
const waiting: (() => void)[] = []
async function limited<T>(job: () => Promise<T>): Promise<T> {
  if (running >= 4) await new Promise<void>((go) => waiting.push(go))
  else running++
  try {
    return await job()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else running--
  }
}

/** 이름이 정확히 같은 번역가들의 id. 결과가 한 쪽을 넘어 확신할 수 없으면 null. */
export const translatorNameQuery = (name: string) => ({
  queryKey: ['translator-exact', nameKey(name)] as const,
  staleTime: 5 * 60_000,
  retry: false,
  queryFn: async ({ signal }: { signal?: AbortSignal }): Promise<string[] | null> => {
    const page = await limited(() => fetchTranslators({ limit: 50, q: name.trim() }, signal))
    const ids = page.items.filter((r) => nameKey(r.tranName || r.tranCode) === nameKey(name)).map((r) => r.id)
    return ids.length === 0 && page.cursor ? null : ids
  },
})

/** 시트에 보이는 이름들이 번역가 DB 에 있는지. 모르는 것(조회 중·실패)은 Map 에 없다. */
export function useTranslatorLookup(names: readonly string[]): ReadonlyMap<string, readonly string[]> {
  const unique = [...new Map(names.map((n) => [nameKey(n), n.trim()])).values()].filter(Boolean)
  const results = useQueries({ queries: unique.map(translatorNameQuery) })
  const out = new Map<string, readonly string[]>()
  unique.forEach((name, i) => {
    const ids = results[i]?.data
    if (ids) out.set(nameKey(name), ids)
  })
  return out
}
