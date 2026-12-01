/**
 * 견적서 API (팀장님 2026-12-01, db/020_quote.sql) — 서버 `quotes/NeotmsQuote.ts` 와 짝.
 *
 * 내용(doc)은 화면의 `QuoteDoc` 그대로 저장한다. 서버는 모양을 따지지 않는다.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { neotmsApi } from './neotms.client'
import type { QuoteDoc } from '@/features/quotes/quoteModel'

export interface QuoteSummary {
  id: string
  projectId: string
  title: string | null
  total: string | null
  confirmed: boolean
  createdAt: string | null
  createdBy: string | null
  updatedAt: string | null
  updatedBy: string | null
}
export interface QuoteRow extends QuoteSummary {
  doc: QuoteDoc
}
export interface QuoteInput {
  title?: string | null
  doc?: QuoteDoc
  total?: string | null
  confirmed?: boolean
}

export const quoteKeys = {
  all: ['quotes'] as const,
  project: (projectId: string) => ['quotes', 'project', projectId] as const,
  one: (id: string) => ['quotes', 'one', id] as const,
}

export const fetchQuotes = (projectId: string, signal?: AbortSignal) =>
  neotmsApi<QuoteSummary[]>(`/api/v0/projects/${encodeURIComponent(projectId)}/quotes`, { signal })
export const fetchQuote = (id: string, signal?: AbortSignal) =>
  neotmsApi<QuoteRow>(`/api/v0/quotes/${encodeURIComponent(id)}`, { signal })
export const createQuote = (projectId: string, input: QuoteInput) =>
  neotmsApi<QuoteRow>(`/api/v0/projects/${encodeURIComponent(projectId)}/quotes`, { method: 'POST', body: input })
export const updateQuote = (id: string, input: QuoteInput) =>
  neotmsApi<QuoteRow>(`/api/v0/quotes/${encodeURIComponent(id)}`, { method: 'PATCH', body: input })
export const deleteQuote = (id: string) => neotmsApi<{ id: string }>(`/api/v0/quotes/${encodeURIComponent(id)}`, { method: 'DELETE' })

export function useQuotes(projectId: string, enabled = true) {
  return useQuery({
    queryKey: quoteKeys.project(projectId),
    queryFn: ({ signal }) => fetchQuotes(projectId, signal),
    enabled: enabled && !!projectId,
  })
}
export function useQuote(id: string | null) {
  return useQuery({
    queryKey: quoteKeys.one(id ?? ''),
    queryFn: ({ signal }) => fetchQuote(id ?? '', signal),
    enabled: !!id,
  })
}

export function useSaveQuote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, projectId, input }: { id: string | null; projectId: string; input: QuoteInput }) =>
      id ? updateQuote(id, input) : createQuote(projectId, input),
    onSuccess: (row) => {
      qc.setQueryData(quoteKeys.one(row.id), row)
      void qc.invalidateQueries({ queryKey: quoteKeys.project(row.projectId) })
    },
  })
}
export function useDeleteQuote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteQuote(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: quoteKeys.all }),
  })
}
