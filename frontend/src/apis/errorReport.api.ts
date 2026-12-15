/**
 * 오류 보고 API (팀장님 2026-12-15, db/047) — 서버 `errorreport/NeotmsErrorReport.ts` 와 짝.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { neotmsApi } from './neotms.client'
import type { LogItem } from '@/shared/errorReport/actionLog'

export interface ErrorReportRow {
  id: string
  createdAt: string | null
  staffName: string | null
  locationPath: string | null
  locationLabel: string | null
  message: string
  hasShot: boolean
  done: boolean
  doneAt: string | null
  doneBy: string | null
  doneNote: string | null
}
export interface ErrorReportDetail extends ErrorReportRow {
  actions: LogItem[]
  errors: LogItem[]
  env: Record<string, string | number | boolean | null>
  shotUrl: string | null
}
export interface ErrorReportInput {
  message: string
  locationPath: string | null
  locationLabel: string | null
  actions: LogItem[]
  errors: LogItem[]
  env: Record<string, string | number | boolean | null>
  shot: { contentType: 'image/jpeg' | 'image/png'; sizeBytes: number } | null
}
export type ErrorReportState = 'open' | 'done' | 'all'

export const errorReportKeys = { all: ['error-reports'] as const }

/** [전송] — 저장하고, 캡처가 있으면 받은 주소로 S3 에 바로 올린다. */
export async function sendErrorReport(input: ErrorReportInput, shot: Blob | null): Promise<{ id: string; shotFailed: boolean }> {
  const r = await neotmsApi<{ id: string; uploadUrl: string | null }>('/api/v0/error-reports', { method: 'POST', body: input })
  let shotFailed = false
  if (shot && r.uploadUrl) {
    try {
      const put = await fetch(r.uploadUrl, { method: 'PUT', body: shot, headers: { 'Content-Type': shot.type || 'image/jpeg' } })
      shotFailed = !put.ok
    } catch {
      shotFailed = true
    }
  }
  return { id: r.id, shotFailed }
}

export function useErrorReports(state: ErrorReportState) {
  return useQuery({
    queryKey: [...errorReportKeys.all, 'list', state],
    queryFn: ({ signal }) => neotmsApi<{ items: ErrorReportRow[] }>('/api/v0/error-reports', { query: { state }, signal }),
  })
}

export function useErrorReport(id: string | null) {
  return useQuery({
    queryKey: [...errorReportKeys.all, 'one', id],
    queryFn: ({ signal }) => neotmsApi<ErrorReportDetail>(`/api/v0/error-reports/${encodeURIComponent(id ?? '')}`, { signal }),
    enabled: !!id,
    // 캡처 주소는 5분짜리 — 오래 열어 두면 새로 받는다.
    staleTime: 60_000,
  })
}

export function usePatchErrorReport() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { id: string; done: boolean; note: string | null }) =>
      neotmsApi<{ id: string }>(`/api/v0/error-reports/${encodeURIComponent(v.id)}`, { method: 'PATCH', body: { done: v.done, note: v.note } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: errorReportKeys.all })
      void qc.invalidateQueries({ queryKey: ['me', 'badges'] })
    },
  })
}
