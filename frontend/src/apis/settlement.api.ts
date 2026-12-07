/**
 * 결제 > 정산 확인 (팀장님 2026-12-07) — GET /api/v0/settlements, POST /api/v0/settlements/bulk. DB 변경 없음.
 */
import { useQuery } from '@tanstack/react-query'
import { neotmsApi } from './neotms.client'

export const ISSUED_METHODS = ['세금계산서', '나라빌'] as const
export const SETTLE_FILTERS = ['미정산', '일부 정산', '전체 정산'] as const

export interface SettlementRow {
  projectId: string
  prjCode: string
  prjName: string | null
  customerName: string | null
  salesName: string | null
  pmName: string | null
  prjState: string | null
  methods: string
  firstIssued: string | null
  lastIssued: string | null
  issuedCount: number
  issuedAmount: string
  due: string
  settledAmount: string
  settleLeft: string
  settleState: string | null
  lastSettled: string | null
  settleMethods: string
}

export interface SettlementFilter {
  from: string
  to: string
  method: string
  settle: string
  q: string
}

export const settlementKeys = { list: ['settlements'] as const }

export function useSettlements(f: SettlementFilter, enabled = true) {
  const qs = new URLSearchParams()
  if (f.from) qs.set('from', f.from)
  if (f.to) qs.set('to', f.to)
  if (f.method) qs.set('method', f.method)
  if (f.settle) qs.set('settle', f.settle)
  if (f.q.trim()) qs.set('q', f.q.trim())
  const query = qs.toString()
  return useQuery({
    queryKey: [...settlementKeys.list, query],
    queryFn: ({ signal }) => neotmsApi<{ items: SettlementRow[] }>(`/api/v0/settlements${query ? `?${query}` : ''}`, { signal }),
    enabled,
  })
}

export interface BulkInputRow {
  prjCode: string
  method: '카드결제' | '계좌송금'
  day: string
  amount: string
}

export interface BulkRowResult {
  index: number
  status: 'ok' | 'notFound' | 'over' | 'noAmount'
  projectId: string | null
  prjName: string | null
  leftBefore: string | null
}

export interface BulkResult {
  saved: boolean
  rows: BulkRowResult[]
  savedCount: number
  projects: number
}

export const bulkSettlements = (rows: BulkInputRow[], dryRun: boolean) =>
  neotmsApi<BulkResult>('/api/v0/settlements/bulk', { method: 'POST', body: { rows, dryRun } })
