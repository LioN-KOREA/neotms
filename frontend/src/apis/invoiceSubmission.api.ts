/**
 * 인보이스 확인·제출 API (팀장님 2026-12-07, db/029) — 서버 `invoicesubmit/NeotmsInvoiceSubmission.ts` 와 짝.
 *
 * * 업무 > 인보이스 확인·제출: 올리기(파일은 S3 로 바로) → 분석(브라우저) → PO 찾기(match) → 저장(작성중)
 *   → 줄마다 확인 / 확인요청 → 제출(·메일).
 * * 결제 > 번역가 인보이스: 경영지원부가 제출된 것을 전체지급 / 일부지급 / 지급보류 / 취소(돌려보냄).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { neotmsApi } from './neotms.client'

export interface InvoicePoMatch {
  code: string
  poId: string
  poCode: string
  poName: string | null
  translatorName: string | null
  pmId: string | null
  pmName: string | null
  poAmount: string | null
  poTaxSum: string | null
  currency: string | null
  poState: string | null
  prjCode: string | null
  invCode: string | null
  otherSubmissionId: string | null
  otherSubmissionBy: string | null
}

export interface InvoiceLine {
  id: string
  sort: number
  rawCode: string | null
  amount: string | null
  /** 미확인 · 확인요청 · 확인 */
  confirmState: string
  confirmedName: string | null
  confirmedAt: string | null
  requestedTo: string | null
  requestedName: string | null
  requestedAt: string | null
  poId: string
  poCode: string
  poName: string | null
  translatorName: string | null
  pmId: string | null
  pmName: string | null
  poAmount: string | null
  poTaxSum: string | null
  poCurrency: string | null
  poState: string | null
  prjCode: string | null
  otherSubmissionId: string | null
}

export interface InvoiceSubmission {
  id: string
  /** 작성중 · 제출 · 지급완료 · 일부지급 · 지급보류 */
  state: string
  vendorName: string | null
  currency: string | null
  total: string | null
  fileName: string
  fileType: string | null
  fileSize: string | null
  submittedBy: string
  submittedName: string | null
  submittedAt: string | null
  createdAt: string | null
  mailSent: boolean
  paidDay: string | null
  paidAmount: string | null
  decisionNote: string | null
  decidedBy: string | null
  decidedAt: string | null
  returnReason: string | null
  returnedBy: string | null
  returnedAt: string | null
  lines: InvoiceLine[]
}

export type InvoiceBox = 'mine' | 'requested' | 'finance'

/** 상태 (거르기 단추 순서). */
export const SUBMISSION_STATES_UI = ['작성중', '제출', '지급완료', '일부지급', '지급보류'] as const

export interface InvoiceSubmitMail {
  sendMail: boolean
  hiworksId?: string
  hiworksPassword?: string
  mailSubject?: string
  mailHtml?: string
  recipients?: string[]
  cc?: string[]
  bcc?: string[]
}

export type InvoiceAction =
  | { action: 'confirm' | 'unconfirm' | 'request' | 'removeLine'; lineId: string }
  | { action: 'updateLine'; lineId: string; amount: string | null }
  | { action: 'addLine'; code: string; amount?: string | null }
  | { action: 'edit'; vendorName: string | null; currency: string | null; total: string | null }
  | ({ action: 'submit' } & InvoiceSubmitMail)
  | { action: 'discard' }
  | { action: 'pay'; day: string; note?: string | null }
  | { action: 'partial'; day: string; amount: string; note?: string | null }
  | { action: 'hold'; note?: string | null }
  | { action: 'return'; reason: string }
  | { action: 'reopen' }

export interface InvoiceActed {
  submission: InvoiceSubmission | null
  mail?: { sent: boolean; recipients: string[]; error?: string } | null
}

export const invoiceKeys = {
  all: ['invoice-submissions'] as const,
  box: (box: InvoiceBox, states: string) => ['invoice-submissions', box, states] as const,
}

const BASE = '/api/v0/invoice-submissions'

export const matchInvoicePos = (codes: string[]) => neotmsApi<{ items: InvoicePoMatch[] }>(`${BASE}/match`, { method: 'POST', body: { codes } })

/** 원본 파일을 S3 에 바로 올린다 — 서명할 때 쓴 Content-Type 과 같은 값으로 PUT. */
export async function uploadInvoiceFile(file: File): Promise<{ fileKey: string; contentType: string }> {
  const contentType = file.type || 'application/octet-stream'
  const { uploadUrl, fileKey } = await neotmsApi<{ uploadUrl: string; fileKey: string }>(`${BASE}/uploads`, {
    method: 'POST',
    body: { fileName: file.name, contentType, sizeBytes: file.size },
  })
  const res = await fetch(uploadUrl, { method: 'PUT', body: file, headers: { 'content-type': contentType } })
  if (!res.ok) throw new Error(`파일을 올리지 못했습니다 (${String(res.status)}). 잠시 후 다시 시도해 주세요.`)
  return { fileKey, contentType }
}

export interface InvoiceCreateInput {
  fileKey: string
  fileName: string
  fileType: string | null
  fileSize: number | null
  vendorName: string | null
  currency: string | null
  total: string | null
  lines: { rawCode: string | null; poId: string; amount: string | null }[]
}

export const createInvoiceSubmission = (input: InvoiceCreateInput) => neotmsApi<InvoiceSubmission>(BASE, { method: 'POST', body: input })

/** 원본 파일 보기 — 새 탭으로 연다 (1분짜리 주소). */
export const fetchInvoiceFileUrl = (id: string) => neotmsApi<{ url: string }>(`${BASE}/${encodeURIComponent(id)}/file`)

export function useInvoiceSubmissions(box: InvoiceBox, states: string[] = [], enabled = true) {
  const s = states.join(',')
  return useQuery({
    queryKey: invoiceKeys.box(box, s),
    queryFn: ({ signal }) => neotmsApi<{ items: InvoiceSubmission[] }>(`${BASE}?box=${box}${s ? `&state=${encodeURIComponent(s)}` : ''}`, { signal }),
    enabled,
    // 다른 PM 의 확인요청·경영지원부 처리를 놓치지 않게 가끔 다시 읽는다.
    refetchInterval: 60_000,
  })
}

export function useActOnInvoice() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: InvoiceAction }) =>
      neotmsApi<InvoiceActed>(`${BASE}/${encodeURIComponent(id)}`, { method: 'PATCH', body: input }),
    onSettled: () => void qc.invalidateQueries({ queryKey: invoiceKeys.all }),
  })
}

export function useCreateInvoiceSubmission() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: createInvoiceSubmission,
    onSettled: () => void qc.invalidateQueries({ queryKey: invoiceKeys.all }),
  })
}
