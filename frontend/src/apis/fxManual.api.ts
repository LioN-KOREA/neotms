/**
 * 결제 > 환율 설정 (팀장님 2026-12-31, db/006). 환율은 1 단위당 원 (엔화도 1엔당).
 */
import { useQuery } from '@tanstack/react-query'
import { neotmsApi } from './neotms.client'
import { neotmsKeys } from './queries/neotms.keys'

export interface FxManualRow {
  currencyCode: string
  bankRate: string | null
  bankDate: string | null
  manualRate: string | null
  setBy: string | null
  setAt: string | null
}

export function useFxManual() {
  return useQuery({
    queryKey: neotmsKeys.fxManual,
    queryFn: ({ signal }) => neotmsApi<{ items: FxManualRow[] }>('/api/v0/fx-manual', { signal }),
  })
}

export const setFxManual = (code: string, rate: string) =>
  neotmsApi<{ currencyCode: string }>(`/api/v0/fx-manual/${encodeURIComponent(code)}`, { method: 'PATCH', body: { rate } })

export const releaseFxManual = (code: string) => neotmsApi<{ released: number }>(`/api/v0/fx-manual/${encodeURIComponent(code)}`, { method: 'DELETE' })
