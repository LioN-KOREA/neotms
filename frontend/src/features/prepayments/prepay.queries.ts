/*
 * 선결제 (팀장님 2026-11-30, db/018) — 조회·저장.
 *
 * 소진액·장부는 서버가 작업 금액으로 그때그때 계산하므로, 작업을 저장하면(JOB_AFFECTS 에 prepayments 가 있다)
 * 목록과 장부가 바로 새로 읽힌다.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { neotmsApi } from '@/apis/neotms.client'
import type { PrepaymentDetail, PrepaymentInput, PrepaymentRow } from '@/apis/neotms.types'
import { neotmsKeys } from '@/apis/queries/neotms.keys'

const BASE = '/api/v0/prepayments'

export const fetchPrepayments = (q: string, signal?: AbortSignal) =>
  neotmsApi<PrepaymentRow[]>(BASE, { query: q ? { q } : {}, signal })

export const fetchPrepayment = (id: string, signal?: AbortSignal) =>
  neotmsApi<PrepaymentDetail>(`${BASE}/${encodeURIComponent(id)}`, { signal })

export function usePrepayments(q: string, enabled = true) {
  return useQuery({
    queryKey: [...neotmsKeys.prepayments, 'list', q],
    queryFn: ({ signal }) => fetchPrepayments(q, signal),
    enabled,
    staleTime: 15_000,
  })
}

export function usePrepayment(id: string | null) {
  return useQuery({
    queryKey: [...neotmsKeys.prepayments, 'detail', id ?? ''],
    queryFn: ({ signal }) => fetchPrepayment(id!, signal),
    enabled: !!id,
    staleTime: 5_000,
  })
}

/** 선결제가 바뀌면 프로젝트 입금 상태(DB 트리거)와 작업의 충당·부족도 바뀐다. */
const PREPAY_AFFECTS = [neotmsKeys.prepayments, neotmsKeys.projects, neotmsKeys.jobs] as const

function useInvalidate() {
  const qc = useQueryClient()
  return () => Promise.all(PREPAY_AFFECTS.map((queryKey) => qc.invalidateQueries({ queryKey })))
}

export function useSavePrepayment() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: ({ id, input }: { id: string | null; input: PrepaymentInput }) =>
      id
        ? neotmsApi<PrepaymentRow>(`${BASE}/${encodeURIComponent(id)}`, { method: 'PATCH', body: input })
        : neotmsApi<PrepaymentRow>(BASE, { method: 'POST', body: input }),
    onSuccess: invalidate,
  })
}

export function useDeletePrepayment() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (id: string) => neotmsApi<{ id: string }>(`${BASE}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: invalidate,
  })
}
