/**
 * 대시보드(MICE)에서 프로젝트 정보를 바로 고치기 (팀장님 2026-12-24) — 친 글 → 프로젝트·작업에 보낼 값. 화면 코드 없이 jest 가 쓴다.
 * 계약금액은 작업이 1건인 프로젝트만 그 작업의 매출액(부가세 포함가)을 바꾼다.
 */
import type { MiceDashProject } from '@/apis/miceDashboard.types'
import type { JobRow, JobUpdate, ProjectInput } from '@/apis/neotms.types'
import { centsToText, toCents } from '../imc/imc'
import { splitInclusive } from '../jobs/vat'
import { finalizeMiceRows } from '../mice/miceCalc'
import { cleanMiceRows } from '../mice/miceSubtasks'
import { normalizeDay } from '../payment/settlePaste'

export type MiceDashField = 'pm' | 'sales' | 'sday' | 'eday' | 'extra' | 'path'

export interface Person {
  id: string
  name: string
}

export type ProjectPlan = { input: Partial<ProjectInput>; prev: Partial<ProjectInput> }

/** 이름 → 한 사람. 없거나 같은 이름이 둘이면 안내 글. */
function personOf(name: string, people: readonly Person[]): Person | string {
  const hit = people.filter((p) => p.name === name)
  if (hit.length === 1) return hit[0]!
  return hit.length === 0 ? `'${name}' — MICE 담당자 목록에 없는 이름입니다.` : `'${name}' — 같은 이름이 여러 명입니다. 프로젝트 수정 창에서 골라 주세요.`
}

/** 바뀐 것이 없으면 null, 못 알아보면 안내 글. */
export function planProjectEdit(field: Exclude<MiceDashField, 'sales'>, text: string, p: MiceDashProject, people: readonly Person[]): ProjectPlan | string | null {
  const t = text.trim()
  if (field === 'path') return t === (p.path ?? '') ? null : { input: { prjPath: t || null }, prev: { prjPath: p.path } }
  if (field === 'sday' || field === 'eday') {
    const old = (field === 'sday' ? p.sday : p.eday)?.slice(0, 10) ?? null
    // 연도를 안 적으면 지금 값의 해 (없으면 올해).
    const day = t ? normalizeDay(t, Number((old ?? p.sday ?? new Date().toISOString()).slice(0, 4))) : null
    if (t && !day) return `'${t}' 은(는) 날짜로 알아볼 수 없습니다.`
    if (day === old) return null
    return field === 'sday' ? { input: { prjSday: day }, prev: { prjSday: old } } : { input: { prjEday: day }, prev: { prjEday: old } }
  }
  if (field === 'pm') {
    if (t === (p.pmName ?? '')) return null
    if (!t) return { input: { prjPmId: null }, prev: { prjPmId: p.pmId } }
    const who = personOf(t, people)
    return typeof who === 'string' ? who : { input: { prjPmId: who.id }, prev: { prjPmId: p.pmId } }
  }
  const names = t.split(',').map((x) => x.trim()).filter(Boolean)
  if (names.join(', ') === p.extraPmNames.join(', ')) return null
  const ids: string[] = []
  for (const name of names) {
    // 이미 담당인 사람은 목록(역할)에 없어도 그대로 둔다.
    const kept = p.extraPmNames.indexOf(name)
    const who = kept >= 0 ? { id: p.extraPmIds[kept]!, name } : personOf(name, people)
    if (typeof who === 'string') return who
    if (!ids.includes(who.id)) ids.push(who.id)
  }
  return { input: { prjPmExtra: ids }, prev: { prjPmExtra: p.extraPmIds } }
}

export type JobPlan = { input: Partial<JobUpdate>; prev: Partial<JobUpdate> }

/** 계약금액(부가세 포함가) → 그 작업의 금액. 영세율 원화는 적은 값이 공급가. 바뀐 것이 없으면 null. */
export function planContractEdit(job: JobRow, text: string): JobPlan | string | null {
  const t = text.trim().replace(/[,원\s]/g, '')
  if (t === '') return '계약금액을 비울 수는 없습니다. 0 원으로 하려면 0 을 입력해 주세요.'
  const typed = toCents(t)
  if (typed === null || typed < 0n) return `'${text.trim()}' 은(는) 금액으로 알아볼 수 없습니다.`
  if ((job.coinCode ?? 'KRW').trim().toUpperCase() !== 'KRW') return '외화 작업의 계약금액은 작업 수정 창에서 고쳐 주세요.'
  const zero = toCents(job.jobPriceVat) === 0n && (toCents(job.jobPriceKsum) ?? 0n) !== 0n
  const { supply, vat } = zero ? { supply: typed, vat: 0n } : splitInclusive(typed)
  if (typed === (toCents(job.jobPriceKsum) ?? 0n) + (toCents(job.jobPriceVat) ?? 0n)) return null
  const subtasks = job.jobSubtasks ?? []
  const money = (sum: string | null, ksum: string | null, v: string | null, rows: typeof subtasks): Partial<JobUpdate> => ({
    jobPriceSum: sum,
    jobPriceKsum: ksum,
    jobPriceVat: v,
    ...(rows.length > 0 ? { jobSubtasks: rows } : {}),
  })
  return {
    // 세부작업의 '매출액 맞춤 줄'이 새 금액을 따라가게 (작업 등록 창과 같은 계산).
    input: money(centsToText(supply), centsToText(supply), centsToText(vat), subtasks.length > 0 ? cleanMiceRows(finalizeMiceRows(subtasks, supply + vat, centsToText)) : subtasks),
    prev: money(job.jobPriceSum, job.jobPriceKsum, job.jobPriceVat, subtasks),
  }
}
