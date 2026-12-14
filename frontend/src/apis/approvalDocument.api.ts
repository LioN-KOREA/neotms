/**
 * 품의 기안 — 품의서(지출/예산) API (팀장님 2026-12-14). 서버: hiworks/NeotmsApprovalDocument.ts.
 * 미리보기는 하이웍스에 로그인하지 않는다. 금액은 서버가 PO 에서 읽고, 화면은 글만 보낸다.
 */
import { neotmsApi } from './neotms.client'
import type { ApprovalRole } from './neotms.types'

export interface ApprovalTexts {
  task: string
  purpose: string
  rows: { poId: string; date: string; vendor: string; pay: string }[]
  /** 비고 (팀장님 2026-12-14) — 비워 두면 문서에 '비고' 제목도 없다. */
  remark?: string
  attachments: string[]
}

export interface ApprovalNumbers {
  amounts: Record<string, string>
  budget: string
  used: string
  cumulative: string
  remain: string
}

export interface ApprovalPreview {
  title: string
  today: string
  texts: ApprovalTexts
  numbers: ApprovalNumbers
  pos: { poId: string; poCode: string; jobName: string; subtask: string; name: string }[]
}

export const previewApprovalDocument = (poIds: string[]) =>
  neotmsApi<ApprovalPreview>('/api/v0/purchase-orders/approval-document/preview', { method: 'POST', body: { poIds } })

export const submitApprovalDocument = (
  input: ApprovalTexts & { title: string; poIds: string[]; approvers: { userId: string; role: ApprovalRole }[] },
) => neotmsApi<{ documentNo: number; poCodes: string[]; marked: string[] }>('/api/v0/purchase-orders/approval-document', { method: 'POST', body: input })
