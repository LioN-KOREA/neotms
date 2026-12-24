/** 대시보드(MICE)의 프로젝트 칸 저장·되돌리기 (팀장님 2026-12-24). 서버 검사는 프로젝트·작업 수정 API 그대로. */
import { useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { fetchJob, updateJob, updateProject } from '@/apis/neotms.api'
import { miceDashKeys, type MiceDashProject } from '@/apis/miceDashboard.api'
import { useAssignableStaff, useProfile } from '@/apis/queries/neotms.query'
import { neotmsKeys } from '@/apis/queries/neotms.keys'
import { NEOTMS_PERMISSION_JOB_UPDATE, NEOTMS_PERMISSION_PROJECT_UPDATE } from '@/apis/neotms.authorities'
import { may } from '@/shared/permissions'
import { ASSIGNABLE_ATTRIBUTES } from '@/apis/neotms.types'
import type { DashApiEditor } from '../imcdash/ImcDashGrid'
import { MICE_ROLE_NAME } from '../projects/miceForm'
import { planContractEdit, planProjectEdit, type MiceDashField } from './miceDashEdit'

export function useMiceDashEditor(projects: readonly MiceDashProject[]) {
  const qc = useQueryClient()
  const profile = useProfile().data
  const staff = useAssignableStaff(ASSIGNABLE_ATTRIBUTES[1]).data?.items
  const people = useMemo(() => (staff ?? []).filter((s) => s.roleName === MICE_ROLE_NAME).map((s) => ({ id: s.id, name: s.name ?? s.id })), [staff])
  const project = may(profile, NEOTMS_PERMISSION_PROJECT_UPDATE)
  const job = may(profile, NEOTMS_PERMISSION_JOB_UPDATE)
  const rights = useMemo(() => ({ project, job, people: people.map((p) => p.name) }), [project, job, people])

  const refresh = () => Promise.all([miceDashKeys.all, neotmsKeys.projects, neotmsKeys.jobs, neotmsKeys.reports, neotmsKeys.dashboards].map((queryKey) => qc.invalidateQueries({ queryKey })))

  const apply: DashApiEditor = async (edits) => {
    const steps: { redo: () => Promise<unknown>; undo: () => Promise<unknown> }[] = []
    // 전부 알아본 다음에 저장한다 — 하나라도 틀리면 아무것도 바꾸지 않는다.
    for (const e of edits) {
      const p = projects.find((x) => `p:${x.id}` === e.rowId)
      if (!p) continue
      const field = e.field as MiceDashField
      if (field === 'sales') {
        if (!p.soleJobId) continue
        const jobId = p.soleJobId
        const plan = planContractEdit(await fetchJob(jobId), e.text)
        if (typeof plan === 'string') throw new Error(plan)
        if (plan) steps.push({ redo: () => updateJob(jobId, plan.input), undo: () => updateJob(jobId, plan.prev) })
      } else {
        const plan = planProjectEdit(field, e.text, p, people)
        if (typeof plan === 'string') throw new Error(plan)
        if (plan) steps.push({ redo: () => updateProject(p.id, plan.input), undo: () => updateProject(p.id, plan.prev) })
      }
    }
    if (steps.length === 0) return null
    const run = async (dir: 'redo' | 'undo') => {
      let done = 0
      try {
        for (const s of steps) {
          await s[dir]()
          done += 1
        }
      } catch (err) {
        // 중간에 실패하면 앞에서 바꾼 것을 되돌린다 — 일부만 바뀐 채 남지 않게.
        for (const s of steps.slice(0, done).reverse()) await s[dir === 'redo' ? 'undo' : 'redo']().catch(() => undefined)
        throw err
      } finally {
        await refresh()
      }
    }
    await run('redo')
    return { redo: () => run('redo'), undo: () => run('undo') }
  }

  return { rights, apply }
}
