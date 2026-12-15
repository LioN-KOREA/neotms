/**
 * 영업 업무 워크시트 > 데일리리스트 API (팀장님 2026-12-15) — 서버 `imcsheet/NeotmsSalesDaily.ts` 와 짝.
 * 사람마다 시트 한 장. 고치는 API(서식·수정 기록)는 대시보드(IMC)와 같은 모양이라 imcDashboard.api 의 함수에 길만 바꿔 쓴다.
 */
import { useQuery } from '@tanstack/react-query'
import { neotmsApi } from './neotms.client'
import type { ImcSheetFormat } from './imcSheet.types'

export const SALES_DAILY_BASE = '/api/v0/sales-daily'

export interface SalesDailyView {
  /** 시트 주인 staff id. */
  team: string
  year: number
  ownerName: string
  mayEdit: boolean
  format: ImcSheetFormat
  updatedAt: string | null
  updatedByName: string | null
  /** 업체명 자동완성 — 지우지 않은 고객사. */
  customers: { id: string; name: string }[]
}

export function useSalesDaily(staffId: string | null) {
  return useQuery({
    queryKey: ['sales-daily', 'view', staffId ?? 'me'] as const,
    queryFn: ({ signal }) => neotmsApi<SalesDailyView>(`${SALES_DAILY_BASE}${staffId ? `?team=${encodeURIComponent(staffId)}` : ''}`, { signal }),
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  })
}
