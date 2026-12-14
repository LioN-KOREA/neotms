/**
 * 대시보드(IMC) API (팀장님 2026-12-09, db/037) — 서버 `imcsheet/NeotmsImcDashboard.ts` 와 짝.
 *
 * 팀 하나에 시트 한 장: 프로젝트 칸은 서버가 그때그때 읽고, 사람이 적는 칸·꾸밈은 팀 문서(imc_dash_sheet)에.
 * 같은 팀 사람이 함께 고치므로 30초마다 다시 읽는다 (다른 사람이 고친 것이 보이게).
 */
import { useQuery } from '@tanstack/react-query'
import { neotmsApi } from './neotms.client'
import type { ImcSheetFormat, ImcSheetFormatPatch } from './imcSheet.types'
import type { ImcDashView } from './imcDashboard.types'
export type * from './imcDashboard.types'

const BASE = '/api/v0/imc-dashboard'

const query = (team: string, year: number | null) => {
  const q = new URLSearchParams()
  if (team) q.set('team', team)
  if (year) q.set('year', String(year))
  const s = q.toString()
  return s ? `?${s}` : ''
}

export const imcDashKeys = {
  all: ['imc-dashboard'] as const,
  view: (team: string, year: number | null) => ['imc-dashboard', 'view', team, year ?? 0] as const,
}

/** 30초마다 다시 읽는다 — 같은 팀 사람이 고친 칸이 보이게 (팀장님 2026-12-09). */
export const IMC_DASH_REFRESH_MS = 30_000

export function useImcDashboard(team: string, year: number | null) {
  return useQuery({
    queryKey: imcDashKeys.view(team, year),
    queryFn: ({ signal }) => neotmsApi<ImcDashView>(`${BASE}${query(team, year)}`, { signal }),
    refetchInterval: IMC_DASH_REFRESH_MS,
    refetchOnWindowFocus: true,
  })
}

/** 팀 문서 고치기 — 열쇠마다 덮어쓰고, null 은 지운다 (IMC 시트 서식과 같은 모양). */
export const patchImcDashFormat = (team: string, patch: ImcSheetFormatPatch, base: string = BASE) =>
  neotmsApi<ImcSheetFormat>(`${base}/format${query(team, null)}`, { method: 'PATCH', body: patch })

export interface ImcDashHistoryItem {
  key: string
  addr?: string | null
  old: string | null
  new: string | null
}
export interface ImcDashHistoryEntry {
  changedAt: string
  changedBy: string | null
  changedByName: string | null
  key: string
  addr: string | null
  oldValue: string | null
  newValue: string | null
}
export const postImcDashHistory = (team: string, entries: ImcDashHistoryItem[], base: string = BASE) =>
  neotmsApi<void>(`${base}/history${query(team, null)}`, { method: 'POST', body: { entries } })

/** 한 칸의 기록 — key 가 빈 글이면 팀 전체 최근 수정(최대 100). */
export function useImcDashHistory(team: string, key: string, base: string = BASE) {
  return useQuery({
    queryKey: ['imc-dashboard', 'history', base, team, key] as const,
    queryFn: ({ signal }) => {
      const q = new URLSearchParams()
      if (team) q.set('team', team)
      if (key) q.set('key', key)
      return neotmsApi<{ items: ImcDashHistoryEntry[] }>(`${base}/history?${q.toString()}`, { signal })
    },
    staleTime: 0,
  })
}
