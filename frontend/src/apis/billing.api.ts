/**
 * 프로젝트 청구·정산 API (팀장님 2026-12-04, db/026_project_billing.sql) — 서버 `projects/NeotmsProjectBilling.ts` 와 짝.
 *
 * 저장은 프로젝트의 청구·정산 줄 전체를 통째로 바꾼다. 서버가 저장한 뒤 프로젝트 진행상태('청구·정산'/'종료')와
 * 작업 진행상태('일부청구'/'전체청구')를 맞추므로, 프로젝트·작업·업무 시트를 모두 다시 읽는다.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { neotmsApi } from './neotms.client'
import { neotmsKeys } from './queries/neotms.keys'

export interface BillingLine {
  kind: 'bill' | 'settle'
  method: string
  /** YYYY-MM-DD */
  day: string | null
  /** 공급가 금액. null = 전액. */
  amount: string | null
}

export interface ProjectBilling {
  projectId: string
  prjState: string | null
  /** 매출액 — 작업 공급가 합 (원화, 취소 제외). */
  salesTotal: string
  /** 선결제로 소진된 금액 (공급가 기준). */
  prepayCovered: string
  billLeft: string
  settleLeft: string
  lines: BillingLine[]
}

export const billingKeys = {
  project: (projectId: string) => ['billing', projectId] as const,
}

export const fetchProjectBilling = (projectId: string, signal?: AbortSignal) =>
  neotmsApi<ProjectBilling>(`/api/v0/projects/${encodeURIComponent(projectId)}/billing`, { signal })
export const saveProjectBilling = (projectId: string, lines: BillingLine[]) =>
  neotmsApi<ProjectBilling>(`/api/v0/projects/${encodeURIComponent(projectId)}/billing`, { method: 'PUT', body: { lines } })

export function useProjectBilling(projectId: string | null) {
  return useQuery({
    queryKey: billingKeys.project(projectId ?? ''),
    queryFn: ({ signal }) => fetchProjectBilling(projectId ?? '', signal),
    enabled: !!projectId,
  })
}

export function useSaveProjectBilling() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ projectId, lines }: { projectId: string; lines: BillingLine[] }) => saveProjectBilling(projectId, lines),
    onSuccess: (row) => {
      qc.setQueryData(billingKeys.project(row.projectId), row)
      for (const key of [neotmsKeys.projects, neotmsKeys.jobs, neotmsKeys.dashboards, neotmsKeys.workspace]) {
        void qc.invalidateQueries({ queryKey: key })
      }
    },
  })
}
