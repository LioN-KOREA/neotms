/**
 * 대시보드(MICE) API (팀장님 2026-12-14, db/043) — 서버 `imcsheet/NeotmsMiceDashboard.ts` 와 짝.
 *
 * 모든 MICE 프로젝트를 시트 한 장으로: 프로젝트 칸은 서버가 그때그때 읽고, 사람이 적는 칸·꾸밈은 MICE 문서 한 장에.
 * 고치는 API(서식·수정 기록)는 대시보드(IMC)와 같은 모양이라 imcDashboard.api 의 함수에 길만 바꿔 쓴다.
 */
import { useQuery } from '@tanstack/react-query'
import { neotmsApi } from './neotms.client'
import { MICE_DASH_BASE, type MiceDashView } from './miceDashboard.types'
export * from './miceDashboard.types'

export const miceDashKeys = {
  all: ['mice-dashboard'] as const,
  view: (year: number | null) => ['mice-dashboard', 'view', year ?? 0] as const,
}

/** 30초마다 다시 읽는다 — 다른 사람이 고친 칸이 보이게 (대시보드(IMC)와 같음). */
export function useMiceDashboard(year: number | null) {
  return useQuery({
    queryKey: miceDashKeys.view(year),
    queryFn: ({ signal }) => neotmsApi<MiceDashView>(`${MICE_DASH_BASE}${year ? `?year=${String(year)}` : ''}`, { signal }),
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  })
}
