/**
 * 템플릿 프로젝트 API (팀장님 2026-12-18, db/055) — 서버 `projecttemplates/NeotmsProjectTemplate.ts` 와 짝.
 * 템플릿을 보관·편집하는 API 뿐이다. 프로젝트·작업·PO 를 만드는 일은 `features/projects/templates/` 가 기존 API 로 한다.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { neotmsApi } from './neotms.client'

import type { ProjectTemplate, ProjectTemplateInput } from './projectTemplate.types'
export type { ProjectTemplate, ProjectTemplateInput, TemplateGroup, TemplatePoLine } from './projectTemplate.types'

const PATH = '/api/v0/project-templates'
export const projectTemplateKeys = { all: ['project-templates'] as const }

export const fetchProjectTemplates = (signal?: AbortSignal) => neotmsApi<{ items: ProjectTemplate[] }>(PATH, { signal })
export const createProjectTemplate = (input: ProjectTemplateInput) => neotmsApi<ProjectTemplate>(PATH, { method: 'POST', body: input })
export const updateProjectTemplate = (id: string, input: Partial<ProjectTemplateInput>) =>
  neotmsApi<ProjectTemplate>(`${PATH}/${encodeURIComponent(id)}`, { method: 'PATCH', body: input })
export const deleteProjectTemplate = (id: string) => neotmsApi<{ id: string }>(`${PATH}/${encodeURIComponent(id)}`, { method: 'DELETE' })

export function useProjectTemplates(enabled = true) {
  return useQuery({
    queryKey: projectTemplateKeys.all,
    queryFn: ({ signal }) => fetchProjectTemplates(signal),
    enabled,
    staleTime: 60 * 1000,
  })
}

export function useSaveProjectTemplate() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string | null; input: ProjectTemplateInput }) =>
      id ? updateProjectTemplate(id, input) : createProjectTemplate(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: projectTemplateKeys.all }),
  })
}

export function useDeleteProjectTemplate() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteProjectTemplate(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: projectTemplateKeys.all }),
  })
}
