/**
 * IMC 업무 워크시트 API (팀장님 2026-12-08, db/033) — 서버 `imcsheet/NeotmsImcSheet.ts` 와 짝.
 *
 * 프로젝트마다 시트 한 장: 위쪽은 작업의 세부작업, 아래쪽은 IMC PO + 시트에 먼저 적어 둔 줄(PO 없는 줄).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { neotmsApi } from './neotms.client'

import type { ImcSheetFormat, ImcSheetFormatPatch, ImcSheetKind, ImcSheetLine, ImcSheetLineInput, ImcSheetPerson, ImcSheetProject, ImcSheetView } from './imcSheet.types'
export type * from './imcSheet.types'

const BASE = '/api/v0/imc-sheet'

export const imcSheetKeys = {
  all: ['imc-sheet'] as const,
  people: (kind: ImcSheetKind = 'IMC') => ['imc-sheet', 'people', kind] as const,
  projects: (staffId: string, kind: ImcSheetKind = 'IMC') => ['imc-sheet', 'projects', staffId, kind] as const,
  sheet: (projectId: string) => ['imc-sheet', 'sheet', projectId] as const,
}

/** 사람 고르기 — 그 종류의 직원 (IMC / MICE, 2026-12-10). */
export function useImcSheetPeople(kind: ImcSheetKind = 'IMC') {
  return useQuery({
    queryKey: imcSheetKeys.people(kind),
    queryFn: ({ signal }) => neotmsApi<{ items: ImcSheetPerson[] }>(`${BASE}/people?kind=${kind}`, { signal }),
    staleTime: 5 * 60_000,
  })
}

/** 그 사람이 총괄PM·담당PM·작업 담당PM 인 그 종류의 프로젝트 (2026-12-10). */
export function useImcSheetProjects(staffId: string | null, kind: ImcSheetKind = 'IMC') {
  return useQuery({
    queryKey: imcSheetKeys.projects(staffId ?? '', kind),
    queryFn: ({ signal }) => neotmsApi<{ items: ImcSheetProject[] }>(`${BASE}/projects?staffId=${encodeURIComponent(staffId ?? '')}&kind=${kind}`, { signal }),
    enabled: !!staffId,
  })
}

export function useImcSheet(projectId: string | null) {
  return useQuery({
    queryKey: imcSheetKeys.sheet(projectId ?? ''),
    queryFn: ({ signal }) => neotmsApi<ImcSheetView>(`${BASE}/projects/${encodeURIComponent(projectId ?? '')}`, { signal }),
    enabled: !!projectId,
    // 칸을 고치는 중에 창을 오가며 다시 읽으면 줄이 다시 짜여 흔들린다 — 다시 읽기는 화면이 정한다.
    refetchOnWindowFocus: false,
  })
}

export const createImcSheetLine = (projectId: string, input: ImcSheetLineInput) =>
  neotmsApi<ImcSheetLine>(`${BASE}/projects/${encodeURIComponent(projectId)}/lines`, { method: 'POST', body: input })
export const updateImcSheetLine = (id: string, input: ImcSheetLineInput) =>
  neotmsApi<ImcSheetLine>(`${BASE}/lines/${encodeURIComponent(id)}`, { method: 'PATCH', body: input })
/** 서식 고치기 (db/034) — 열쇠마다 덮어쓰고, null 은 지운다. */
export const patchImcSheetFormat = (projectId: string, patch: ImcSheetFormatPatch) =>
  neotmsApi<ImcSheetFormat>(`${BASE}/projects/${encodeURIComponent(projectId)}/format`, { method: 'PATCH', body: patch })
/** 셀 수정 기록 (팀장님 2026-12-09, db/036) — 바뀐 칸들을 남긴다. 기록은 덤이라 실패해도 저장은 그대로. */
export interface ImcCellHistoryItem {
  sheet: 'project' | 'estimate'
  key: string
  addr?: string | null
  old: string | null
  new: string | null
}
export interface ImcCellHistoryEntry {
  changedAt: string
  changedBy: string | null
  changedByName: string | null
  addr: string | null
  oldValue: string | null
  newValue: string | null
}
export const postImcCellHistory = (projectId: string, entries: ImcCellHistoryItem[]) =>
  neotmsApi<void>(`${BASE}/projects/${encodeURIComponent(projectId)}/history`, { method: 'POST', body: { entries } })
export function useImcCellHistory(projectId: string, sheet: 'project' | 'estimate', key: string) {
  return useQuery({
    queryKey: ['imc-sheet', 'history', projectId, sheet, key] as const,
    queryFn: ({ signal }) =>
      neotmsApi<{ items: ImcCellHistoryEntry[] }>(
        `${BASE}/projects/${encodeURIComponent(projectId)}/history?sheet=${sheet}&key=${encodeURIComponent(key)}`,
        { signal },
      ),
    staleTime: 0,
  })
}
export const deleteImcSheetLine = (id: string) => neotmsApi<void>(`${BASE}/lines/${encodeURIComponent(id)}`, { method: 'DELETE' })

/**
 * 줄 쓰기. 칸을 고칠 때마다 시트를 다시 읽으면 입력 중인 칸이 흔들리므로, 만들기·고치기·지우기는 화면이 응답으로
 * 직접 맞추고, PO 를 잇는 때처럼 전체가 바뀔 때만 `refresh` 로 다시 읽는다.
 */
export function useImcSheetLineWrites(projectId: string | null) {
  const qc = useQueryClient()
  return {
    create: useMutation({ mutationFn: (input: ImcSheetLineInput) => createImcSheetLine(projectId ?? '', input) }),
    update: useMutation({ mutationFn: ({ id, input }: { id: string; input: ImcSheetLineInput }) => updateImcSheetLine(id, input) }),
    remove: useMutation({ mutationFn: (id: string) => deleteImcSheetLine(id) }),
    refresh: () => qc.invalidateQueries({ queryKey: imcSheetKeys.sheet(projectId ?? '') }),
  }
}
