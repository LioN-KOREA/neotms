/**
 * 결제 > 정산 확인 (팀장님 2026-12-07, 개편 2026-12-15 db/044).
 *   GET /api/v0/settlements (업체별) · GET /api/v0/settlements/entries (등록 내역) · DELETE /api/v0/settlements/entries/:key
 *   POST /api/v0/settlements/carry (이월금 설정) · POST /api/v0/settlements/bulk (정산 등록)
 * 금액은 모두 부가세 포함가.
 */
import { useQuery } from '@tanstack/react-query'
import { neotmsApi } from './neotms.client'

export type SettleBasis = 'start' | 'end' | 'issue'
export const SETTLE_BASES: readonly { value: SettleBasis; label: string }[] = [
  { value: 'start', label: '프로젝트 시작일' },
  { value: 'end', label: '프로젝트 종료일' },
  { value: 'issue', label: '발행일' },
]
export const CUSTOMER_SETTLE_STATES = ['정산 완료', '청구 대기', '장기 미수'] as const
export type CustomerSettleState = (typeof CUSTOMER_SETTLE_STATES)[number]

export interface CustomerSettlementRow {
  customerId: string
  customerName: string
  carrySales: number
  carryIssued: number
  sales: number
  billed: number
  card: number
  transfer: number
  leftSales: number
  leftBilled: number
  state: CustomerSettleState
  salesName: string | null
  projects: number
}

export interface SettlementRange {
  basis: SettleBasis
  from: string
  to: string
}

export const settlementKeys = { list: ['settlements'] as const }

export function useCustomerSettlements(r: SettlementRange, enabled = true) {
  const qs = new URLSearchParams({ basis: r.basis })
  if (r.from) qs.set('from', r.from)
  if (r.to) qs.set('to', r.to)
  const query = qs.toString()
  return useQuery({
    queryKey: [...settlementKeys.list, 'customers', query],
    queryFn: ({ signal }) => neotmsApi<{ items: CustomerSettlementRow[] }>(`/api/v0/settlements?${query}`, { signal }),
    enabled,
  })
}

export const ENTRY_TYPES = ['카드결제', '계좌송금', '이월금'] as const
export type EntryType = (typeof ENTRY_TYPES)[number]

export interface SettlementEntry {
  key: string
  createdAt: string | null
  createdBy: string | null
  day: string | null
  customerId: string | null
  customerName: string | null
  projectId: string | null
  prjCode: string | null
  prjName: string | null
  type: EntryType
  amount: string
  memo: string | null
}

export interface EntryFilter {
  from: string
  to: string
  type: string
  q: string
}

export function useSettlementEntries(f: EntryFilter, enabled = true) {
  const qs = new URLSearchParams()
  if (f.from) qs.set('from', f.from)
  if (f.to) qs.set('to', f.to)
  if (f.type) qs.set('type', f.type)
  if (f.q.trim()) qs.set('q', f.q.trim())
  const query = qs.toString()
  return useQuery({
    queryKey: [...settlementKeys.list, 'entries', query],
    queryFn: ({ signal }) => neotmsApi<{ items: SettlementEntry[]; canDelete: boolean }>(`/api/v0/settlements/entries${query ? `?${query}` : ''}`, { signal }),
    enabled,
  })
}

export const deleteSettlementEntry = (key: string) => neotmsApi<{ deleted: true }>(`/api/v0/settlements/entries/${encodeURIComponent(key)}`, { method: 'DELETE' })

export const addCarry = (customerId: string, amount: string, memo: string | null) =>
  neotmsApi<{ id: string }>('/api/v0/settlements/carry', { method: 'POST', body: { customerId, amount, memo } })

export interface BulkInputRow {
  prjCode: string
  customerName: string
  method: '카드결제' | '계좌송금'
  day: string
  /** 부가세 포함. */
  amount: string
}

export interface BulkRowResult {
  index: number
  status: 'ok' | 'notFound' | 'noCustomer' | 'ambiguous' | 'noTarget' | 'over' | 'noAmount'
  projectId: string | null
  customerId: string | null
  name: string | null
  leftBefore: string | null
  supply: string | null
}

export interface BulkResult {
  saved: boolean
  rows: BulkRowResult[]
  savedCount: number
  projects: number
  customers: number
}

export const bulkSettlements = (rows: BulkInputRow[], dryRun: boolean) =>
  neotmsApi<BulkResult>('/api/v0/settlements/bulk', { method: 'POST', body: { rows, dryRun } })

/** 정산 등록 시트 PRCODE 추천 (팀장님 2026-12-15) — by: sales(매출액 일치) · left(정산 잔액 일치) · both. 금액은 부가세 포함. */
export interface SuggestPick {
  prjCode: string
  prjName: string | null
  left: string
  sales: string
  by: 'sales' | 'left' | 'both'
}
export const suggestSettlementCodes = (rows: { customerName: string; amount: string }[]) =>
  neotmsApi<{ rows: { index: number; picks: SuggestPick[] }[] }>('/api/v0/settlements/suggest', { method: 'POST', body: { rows } })
