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
  /** 언어 PO 품의서만 (팀장님 2026-12-14): 제목의 품의 항목(기본 '공증')·1. 품의 요청 배경 글. */
  subject?: string
  background?: string
}

/** 언어 및 통번역 PO 한 건의 품의서(하이웍스 '품의서' 1431) — 서버가 PO 에서 읽은 값. */
export interface LingApprovalFacts {
  customerName: string
  worker: string
  /** PO 납기일 yyyy-mm-dd */
  due: string
  projectCode: string
  priceKsum: string | null
  /** 지급 비용 (합계 + 부가세 10%) */
  amount: string
  subject: string
  background: string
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
  /** 있으면 언어 PO 품의서 모양으로 그린다. */
  ling?: LingApprovalFacts
}

/** 서버 lingTitle 과 같은 규칙 — 화면 미리보기용 (제출 때 서버가 다시 만든다). */
export const lingTitle = (f: Pick<LingApprovalFacts, 'customerName' | 'worker'>, subject: string): string => {
  const head = [f.customerName.trim(), subject.trim()].filter((x) => x.length > 0).join(' ')
  const worker = f.worker.trim()
  return `${head ? `${head} ` : ''}비용 지급 요청 건${worker ? ` (${worker})` : ''}`
}

export const previewApprovalDocument = (poIds: string[]) =>
  neotmsApi<ApprovalPreview>('/api/v0/purchase-orders/approval-document/preview', { method: 'POST', body: { poIds } })

export const submitApprovalDocument = (
  /* `attachmentTokens` 는 진짜 파일이고, `ApprovalTexts.attachments` 는 문서에 찍히는 붙임 목록 글이다. 서로 다른 것이다. */
  input: ApprovalTexts & {
    title: string
    poIds: string[]
    approvers: { userId: string; role: ApprovalRole }[]
    attachmentTokens?: string[]
  },
) => neotmsApi<{ documentNo: number; poCodes: string[]; marked: string[] }>('/api/v0/purchase-orders/approval-document', { method: 'POST', body: input })
