/**
 * 프로젝트 청구·정산 API (팀장님 2026-12-04, db/026·027) — 서버 `projects/NeotmsProjectBilling.ts`·`NeotmsBillingRequest.ts` 와 짝.
 *
 * * 청구·정산 탭: 실제로 발행·정산된 것을 적는다. 저장은 줄 전체를 통째로 바꾼다 (작업 진행상태는 바꾸지 않음 — db/046).
 * * 청구 요청: 영업담당이 [청구] 로 경영지원부에 보낸다. 경영지원부가 결제 > 청구요청에서 발행·입금·반려로 처리한다.
 * 청구상태·정산상태는 서버가 읽을 때 계산한다 — 바뀌면 프로젝트·작업·업무 시트를 모두 다시 읽는다.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { neotmsApi } from './neotms.client'
import { neotmsKeys } from './queries/neotms.keys'

export interface BillingLine {
  kind: 'bill' | 'settle'
  method: string
  /** YYYY-MM-DD */
  day: string | null
  /** 공급가 금액. null = 전액 (옛 줄). */
  amount: string | null
  /** 청구요청 처리로 생긴 줄 (db/027). */
  requestId?: string | null
  /** 첨부 (db/030) — 카드결제 정산 줄의 견적서·결제 영수증. 저장할 때 그대로 다시 보내야 이어진다. */
  files?: BillingFile[]
}

export interface BillingFile {
  /** S3 키 (billing/<project id>/…). */
  key: string
  name: string
  type: string | null
  size: number | null
}

/** 정산 첨부 올리기 (팀장님 2026-12-07, db/030) — 서버가 준 주소로 S3 에 바로 PUT. */
export async function uploadBillingFile(projectId: string, file: File): Promise<BillingFile> {
  const type = file.type || 'application/octet-stream'
  const { uploadUrl, key } = await neotmsApi<{ uploadUrl: string; key: string }>(`/api/v0/projects/${encodeURIComponent(projectId)}/billing/uploads`, {
    method: 'POST',
    body: { fileName: file.name, contentType: type, sizeBytes: file.size },
  })
  const res = await fetch(uploadUrl, { method: 'PUT', body: file, headers: { 'content-type': type } })
  if (!res.ok) throw new Error(`${file.name} 을(를) 올리지 못했습니다 (${String(res.status)}).`)
  return { key, name: file.name, type, size: file.size }
}

/** 첨부 보기 — 새 탭 (1분짜리 주소). */
export async function openBillingFile(projectId: string, key: string): Promise<void> {
  const tab = window.open('', '_blank')
  try {
    const { url } = await neotmsApi<{ url: string }>(`/api/v0/projects/${encodeURIComponent(projectId)}/billing/file?key=${encodeURIComponent(key)}`)
    if (tab) tab.location.href = url
    else window.location.href = url
  } catch (e) {
    tab?.close()
    throw e
  }
}

export interface BillingRequest {
  id: string
  /** 요청 · 발행 · 입금 · 반려 */
  state: string
  method: string
  amount: string
  vat: string
  /** 영세율 요청 (db/049) — 세액 0. */
  vatZero?: boolean
  dueDay: string | null
  memo: string | null
  requestedName: string | null
  requestedAt: string | null
  issuedDay: string | null
  issueNo: string | null
  issuedBy: string | null
  paidDay: string | null
  paidAmount: string | null
  paidBy: string | null
  rejectReason: string | null
  rejectedBy: string | null
  note: string | null
  projectId: string
  prjCode: string | null
  prjName: string | null
  customerName: string | null
  contactName: string | null
  contactEmail: string | null
  contactTel: string | null
  salesName: string | null
  pmName: string | null
  billState: string | null
  settleState: string | null
  /** 프로젝트 전체 매출(공급가) (팀장님 2026-12-07). */
  salesTotal?: string | null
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
  /** 청구 요청 합 (반려 제외). */
  requested: string
  /** 작업 세액 합 (부가세 어림용). */
  salesVat: string
  billState: string | null
  settleState: string | null
  requests: BillingRequest[]
}

export const REQUEST_METHODS = ['세금계산서', '나라빌', '현금영수증', '카드결제'] as const
/** 청구 요청 창의 청구 방식 드롭다운 — 카드결제는 새로 요청하지 않는다 (팀장님 2026-12-17). 이미 만든 카드결제 건은 목록·처리에서 그대로 다룬다. */
export const NEW_REQUEST_METHODS = REQUEST_METHODS.filter((m) => m !== '카드결제')
export const REQUEST_STATES = ['요청', '발행', '입금', '반려'] as const

export const billingKeys = {
  project: (projectId: string) => ['billing', projectId] as const,
  requests: ['billing', 'requests'] as const,
}

export const fetchProjectBilling = (projectId: string, signal?: AbortSignal) =>
  neotmsApi<ProjectBilling>(`/api/v0/projects/${encodeURIComponent(projectId)}/billing`, { signal })
export const saveProjectBilling = (projectId: string, lines: BillingLine[]) =>
  neotmsApi<ProjectBilling>(`/api/v0/projects/${encodeURIComponent(projectId)}/billing`, { method: 'PUT', body: { lines } })

function refreshAll(qc: QueryClient) {
  for (const key of [['billing'], neotmsKeys.projects, neotmsKeys.jobs, neotmsKeys.dashboards, neotmsKeys.workspace]) {
    void qc.invalidateQueries({ queryKey: key })
  }
}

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
      refreshAll(qc)
    },
  })
}

export interface BillingRequestInput {
  method: string
  amount: string
  dueDay: string | null
  memo: string | null
  sendMail: boolean
  hiworksId?: string
  hiworksPassword?: string
  /** 화면에서 만든(또는 미리보기에서 고친) 메일 — 있으면 서버는 이것을 그대로 보낸다 (팀장님 2026-12-07). */
  mailSubject?: string
  mailHtml?: string
  /** 받는 사람·참조·숨은 참조 (팀장님 2026-12-07). */
  recipients?: string[]
  cc?: string[]
  bcc?: string[]
  /** 영세율 청구 (팀장님 2026-12-17, db/049) — 금액은 공급가, 세액 없음. */
  vatZero?: boolean
  /** 메일 첨부 (팀장님 2026-12-17) — uploadBillingFile 이 돌려준 키·이름. */
  files?: { key: string; name: string }[]
}
export interface BillingRequestCreated {
  request: BillingRequest
  mail: { sent: boolean; recipients: string[]; error?: string } | null
}

export function useCreateBillingRequest() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ projectId, input }: { projectId: string; input: BillingRequestInput }) =>
      neotmsApi<BillingRequestCreated>(`/api/v0/projects/${encodeURIComponent(projectId)}/billing-requests`, { method: 'POST', body: input }),
    onSuccess: () => refreshAll(qc),
  })
}

export interface BillingRequestFilter {
  states: string[]
  from: string
  to: string
  method: string
  q: string
}

export function useBillingRequests(f: BillingRequestFilter, enabled = true) {
  const qs = new URLSearchParams()
  if (f.states.length > 0) qs.set('state', f.states.join(','))
  if (f.from) qs.set('from', f.from)
  if (f.to) qs.set('to', f.to)
  if (f.method) qs.set('method', f.method)
  if (f.q.trim()) qs.set('q', f.q.trim())
  const query = qs.toString()
  return useQuery({
    queryKey: [...billingKeys.requests, query],
    queryFn: ({ signal }) => neotmsApi<{ items: BillingRequest[] }>(`/api/v0/billing-requests${query ? `?${query}` : ''}`, { signal }),
    enabled,
  })
}

export type BillingRequestAction =
  | { action: 'issue'; day: string; issueNo?: string | null; note?: string | null }
  | { action: 'card'; day: string; note?: string | null }
  | { action: 'paid'; day: string; amount: string; note?: string | null }
  | { action: 'reject'; reason: string }
  | { action: 'undo' }
  | { action: 'note'; note: string | null }

export function useBillingRequestAction() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: BillingRequestAction }) =>
      neotmsApi<BillingRequest>(`/api/v0/billing-requests/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
    onSuccess: () => refreshAll(qc),
  })
}

/** 서버의 mayRequestBilling 과 같은 기준 — 영업담당 역할 또는 시스템관리자. */
export const BILLING_SALES_ROLE = 'SALES_MGR'
