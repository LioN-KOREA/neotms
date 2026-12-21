/**
 * 템플릿 프로젝트 생성의 핵심 로직 (팀장님 2026-12-18) — 옛 TMS 주간 프로젝트 생성(tms_weekly.py) 이식.
 *
 * 화면(TemplateProjectModal)과 분리해 둔 이유: 순서·중복 판단·이름 찾기가 이 일의 전부이고, 그것은 화면 없이
 * 시험할 수 있어야 한다. 서버를 부르는 함수는 `TemplateApi` 로 받는다 — 시험에서는 가짜를 넣는다.
 *
 * 순서 (옛 프로그램과 같다): 프로젝트 → 세부작업(작업) → PO 부족분만 추가 → 그 작업의 미승인 PO 전체 승인.
 * 중복 판단 (팀장님 '옛 방식 그대로'): 프로젝트는 이름이 같으면 건너뜀(있는 것을 이어서 씀), 작업은 하나라도 있으면
 * 건너뜀, PO 는 개수만 비교해 모자란 만큼만 더 만든다. 그래서 실패한 줄을 다시 돌려도 같은 것이 두 번 생기지 않는다.
 */
import type { CodeRow, CustomerRow, JobInput, JobRow, ListPage, ProjectInput, ProjectRow, PurchaseOrderInput, PurchaseOrderRow, StaffRow, TranslatorRateRow, TranslatorRow } from '../../../apis/neotms.types'
import type { ProjectTemplate, TemplatePoLine } from '../../../apis/projectTemplate.types'
import { JOB_STATE_WAITING, MONEY_STATE_UNPAID, PROJECT_STATE_ACTIVE } from '../../../apis/neotms.codes'
import { L10N_CORP_PREFIX } from '../corps'

/** 시간 단가 PO 는 원화 고정 (팀장님 2026-12-18: 14,000원). */
export const FIXED_PRICE_COIN = 'KRW'
/**
 * 템플릿 PO 줄에 단위가 없을 때 쓰는 단위 — **코드가 아니라 이름이다**.
 *
 * `project_template` 은 사람·고객사와 마찬가지로 분야·작업구분·언어·단위를 **이름 글자**로
 * 담고, 실행할 때 `codeByName()` 으로 코드를 찾는다. 그래서 이 값은 `sys_code.code_name` 과
 * 글자까지 같아야 한다 — db/002_initial_seeding.sql 의 UNIT 블록은 '단어수'(UNIT_000001)다.
 */
export const DEFAULT_PO_UNIT = '단어수'
export const L10N_FIELD_NAME = 'L10N'

/* -------------------------------------------------------------------------- */
/* 날짜                                                                        */
/* -------------------------------------------------------------------------- */

const ymdParts = (d: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d)
  if (!m) throw new Error(`날짜 모양이 아닙니다: ${d}`)
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) }
}
const pad = (n: number) => String(n).padStart(2, '0')
/** 'YYYY-MM-DD' 에 days 일을 더한다 (UTC 로 계산 — 시간대에 흔들리지 않는다). */
export function addDays(date: string, days: number): string {
  const { y, m, d } = ymdParts(date)
  const t = new Date(Date.UTC(y, m - 1, d + days))
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}
/** 0=일 … 6=토 */
export function weekdayOf(date: string): number {
  const { y, m, d } = ymdParts(date)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}
export const isWeekend = (date: string): boolean => [0, 6].includes(weekdayOf(date))
/** 다음 평일 (토·일이면 월요일로) — 옛 next_workday. */
export function nextWorkday(date: string): string {
  let d = addDays(date, 1)
  while (isWeekend(d)) d = addDays(d, 1)
  return d
}
/** 시작일부터 평일만 count 개 — 옛 get_workdays. 시작일이 주말이면 건너뛴다. */
export function workdaysFrom(start: string, count: number): string[] {
  const out: string[] = []
  let d = start
  let guard = 0
  while (out.length < count && guard++ < 1000) {
    if (!isWeekend(d)) out.push(d)
    d = addDays(d, 1)
  }
  return out
}
export const WEEKDAY_KO = ['일', '월', '화', '수', '목', '금', '토'] as const

/** 프로젝트 이름 — {ymd}=yymmdd, {ym}=yymm. */
export function projectNameOf(nameFmt: string, date: string): string {
  const { y, m, d } = ymdParts(date)
  const yy = pad(y % 100)
  return nameFmt.replaceAll('{ymd}', `${yy}${pad(m)}${pad(d)}`).replaceAll('{ym}', `${yy}${pad(m)}`)
}

/* -------------------------------------------------------------------------- */
/* 이름으로 찾기                                                                */
/* -------------------------------------------------------------------------- */

/** 이름 비교용 — 공백 제거·대소문자 무시. ('관광/역사' 와 '관광 / 역사' 가 같은 것으로 보인다.) */
export const norm = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, '').toLowerCase()

/** 코드 표에서 (상위, 이름) 으로 코드를 찾는다. 이름 또는 코드 글자가 같으면 된다. 못 찾으면 null. */
export function codeByName(codes: readonly CodeRow[] | undefined, parent: string, name: string | null | undefined): string | null {
  const want = norm(name)
  if (!want) return null
  const hit = (codes ?? []).find((c) => c.codeParent === parent && (norm(c.codeName) === want || norm(c.code) === want))
  return hit?.code ?? null
}

/** 직원 이름(한글)으로 찾기 — 같은 이름이 둘이면 못 정한다(null). */
export function staffByName(staff: readonly StaffRow[] | undefined, name: string | null | undefined): StaffRow | null {
  const want = norm(name)
  if (!want) return null
  const hits = (staff ?? []).filter((s) => norm(s.name) === want)
  return hits.length === 1 ? hits[0]! : null
}

/* -------------------------------------------------------------------------- */
/* 단가 — '기본 조회'                                                           */
/* -------------------------------------------------------------------------- */

/**
 * 번역가 단가표에서 이 PO 줄의 단가를 찾는다 (옛 PO 창의 단가 [조회] 에 해당).
 * 작업(workCode)·출발어·도착어가 같아야 하고, 단위·통화는 단가표 줄에 적혀 있으면 같아야 한다 (비어 있으면 가리지 않는다).
 * 여럿이면 단위·통화까지 맞는 줄을 먼저. 못 찾으면 null — 호출한 쪽이 비워 두고 경고한다.
 */
export function lookupRate(
  rates: readonly TranslatorRateRow[],
  want: { workCode: string | null; slang: string | null; elang: string | null; unit: string | null; coin: string | null },
): string | null {
  const same = (a: string | null | undefined, b: string | null | undefined) => norm(a) === norm(b)
  const cands = rates.filter(
    (r) =>
      (r.cost ?? '').trim() !== '' &&
      same(r.workCode, want.workCode) &&
      same(r.slang, want.slang) &&
      same(r.elang, want.elang) &&
      (!r.unit || !want.unit || same(r.unit, want.unit)) &&
      (!r.coinCode || !want.coin || same(r.coinCode, want.coin)),
  )
  if (cands.length === 0) return null
  const score = (r: TranslatorRateRow) => (r.unit && same(r.unit, want.unit) ? 1 : 0) + (r.coinCode && same(r.coinCode, want.coin) ? 1 : 0)
  return [...cands].sort((a, b) => score(b) - score(a))[0]!.cost!.replace(/,/g, '').trim()
}

/* -------------------------------------------------------------------------- */
/* 서버 호출 — 시험에서는 가짜를 넣는다                                            */
/* -------------------------------------------------------------------------- */

export interface TemplateApi {
  searchCustomers(name: string): Promise<ListPage<CustomerRow>>
  searchTranslators(name: string): Promise<ListPage<TranslatorRow>>
  translatorRates(translatorId: string): Promise<{ items: TranslatorRateRow[] }>
  findProjects(name: string): Promise<ListPage<ProjectRow>>
  createProject(input: ProjectInput): Promise<ProjectRow>
  jobsOf(projectId: string): Promise<ListPage<JobRow>>
  createJob(input: JobInput): Promise<JobRow>
  posOf(jobId: string): Promise<ListPage<PurchaseOrderRow>>
  createPo(input: PurchaseOrderInput): Promise<PurchaseOrderRow>
  approvePo(id: string): Promise<unknown>
}

/** 한 줄(날짜 × 템플릿)의 진행. 다시 돌릴 때 이 값에서 이어간다. */
export interface TaskResult {
  date: string
  templateId: string
  templateLabel: string
  projectName: string
  status: 'pending' | 'running' | 'done' | 'failed'
  /** 단계 글 — 화면 진행 표시용 */
  step: string
  projectId: string | null
  projectCode: string | null
  /** 이미 있던 프로젝트면 true ('건너뜀' 표시) */
  projectExisted: boolean
  jobId: string | null
  jobCode: string | null
  poCodes: string[]
  poCreated: number
  poExisting: number
  poApproved: number
  warnings: string[]
  error: string | null
}

export const newTaskResult = (date: string, t: ProjectTemplate): TaskResult => ({
  date,
  templateId: t.id,
  templateLabel: t.label,
  projectName: projectNameOf(t.nameFmt, date),
  status: 'pending',
  step: '',
  projectId: null,
  projectCode: null,
  projectExisted: false,
  jobId: null,
  jobCode: null,
  poCodes: [],
  poCreated: 0,
  poExisting: 0,
  poApproved: 0,
  warnings: [],
  error: null,
})

export interface RunContext {
  api: TemplateApi
  codes: readonly CodeRow[]
  staff: readonly StaffRow[]
  /** 실행 창에서 고른 총괄 PM (직원 id). 템플릿의 이름보다 우선. */
  leadPmId: string | null
  /**
   * 템플릿에 적힌 직원 이름을 못 찾았을 때 실행 창에서 대신 고른 직원 (팀장님 2026-12-21).
   * 키는 `norm(이름)`, 값은 직원 id — 담당영업은 '' 이면 '비워 두고 진행'.
   */
  fixLead?: ReadonlyMap<string, string>
  fixSales?: ReadonlyMap<string, string>
  /** 번역가·고객사 조회를 한 번씩만 하려고 담아 둔다. */
  cache: { customers: Map<string, CustomerRow | null>; translators: Map<string, TranslatorRow | null>; rates: Map<string, TranslatorRateRow[]> }
}

export const newCache = (): RunContext['cache'] => ({ customers: new Map(), translators: new Map(), rates: new Map() })

async function customerByName(ctx: RunContext, name: string): Promise<CustomerRow | null> {
  const key = norm(name)
  if (ctx.cache.customers.has(key)) return ctx.cache.customers.get(key) ?? null
  const page = await ctx.api.searchCustomers(name)
  const hits = page.items.filter((c) => norm(c.cusName) === key)
  const row = hits.length === 1 ? hits[0]! : null
  ctx.cache.customers.set(key, row)
  return row
}
async function translatorByName(ctx: RunContext, name: string): Promise<TranslatorRow | null> {
  const key = norm(name)
  if (ctx.cache.translators.has(key)) return ctx.cache.translators.get(key) ?? null
  const page = await ctx.api.searchTranslators(name)
  const hits = page.items.filter((t) => norm(t.tranName) === key)
  const row = hits.length === 1 ? hits[0]! : null
  ctx.cache.translators.set(key, row)
  return row
}
async function ratesOf(ctx: RunContext, translatorId: string): Promise<TranslatorRateRow[]> {
  const hit = ctx.cache.rates.get(translatorId)
  if (hit) return hit
  const rows = (await ctx.api.translatorRates(translatorId)).items
  ctx.cache.rates.set(translatorId, rows)
  return rows
}

/** 템플릿이 가리키는 이름들이 neoTMS 에 있는지 — 확인 단계에서 미리 보여 주고, 실행 때 다시 확인한다. */
export interface TemplateCheck {
  ok: boolean
  /** 막는 문제 (이 줄은 만들 수 없다) */
  errors: string[]
  /** 경고 (만들되 비워 둔다) */
  warnings: string[]
  customerId: string | null
  leadPmId: string | null
  salesId: string | null
  translatorIds: (string | null)[]
  /** 직원 목록에서 못 찾아 사람이 골라 줘야 하는 이름 — 이게 있으면 오류·경고 대신 고르는 창을 띄운다. */
  missingLead: string | null
  missingSales: string | null
}

export async function checkTemplate(ctx: RunContext, t: ProjectTemplate): Promise<TemplateCheck> {
  const errors: string[] = []
  const warnings: string[] = []
  const customer = await customerByName(ctx, t.customerName)
  if (!customer) errors.push(`고객사 '${t.customerName}' 을(를) 찾지 못했습니다.`)
  const lead = ctx.leadPmId ?? staffByName(ctx.staff, t.leadPmName)?.id ?? ctx.fixLead?.get(norm(t.leadPmName)) ?? null
  const missingLead = lead ? null : (t.leadPmName ?? '')
  if (!lead) errors.push(`총괄 PM '${t.leadPmName ?? ''}' 을(를) 찾지 못했습니다. 실행 창에서 직접 골라 주세요.`)
  const salesFound = t.salesName ? (staffByName(ctx.staff, t.salesName)?.id ?? null) : null
  const salesFix = t.salesName ? ctx.fixSales?.get(norm(t.salesName)) : undefined
  const sales = salesFound ?? (salesFix || null)
  const missingSales = t.salesName && !salesFound && salesFix === undefined ? t.salesName : null
  if (t.salesName && !sales && salesFix === undefined) warnings.push(`담당영업 '${t.salesName}' 을(를) 찾지 못해 비워 둡니다.`)
  if (!codeByName(ctx.codes, 'WORK', t.taskType)) errors.push(`작업구분 '${t.taskType}' 코드를 찾지 못했습니다.`)
  if (!codeByName(ctx.codes, 'LANG', t.srcLang)) errors.push(`출발어 '${t.srcLang}' 코드를 찾지 못했습니다.`)
  if (!codeByName(ctx.codes, 'LANG', t.tgtLang)) errors.push(`도착어 '${t.tgtLang}' 코드를 찾지 못했습니다.`)
  if (!codeByName(ctx.codes, 'PRJCAT', L10N_FIELD_NAME)) errors.push(`프로젝트 대분류 '${L10N_FIELD_NAME}' 코드를 찾지 못했습니다.`)
  if (t.fieldName && !codeByName(ctx.codes, 'FIELD', t.fieldName)) warnings.push(`프로젝트 분야 '${t.fieldName}' 코드를 찾지 못해 비워 둡니다.`)
  const translatorIds: (string | null)[] = []
  const missing = new Set<string>()
  for (const line of t.poLines) {
    const tr = await translatorByName(ctx, line.translator)
    translatorIds.push(tr?.id ?? null)
    if (!tr) missing.add(line.translator)
    if (!codeByName(ctx.codes, 'WORK', line.work)) errors.push(`PO 작업종류 '${line.work}' 코드를 찾지 못했습니다.`)
    if (!codeByName(ctx.codes, 'UNIT', line.unit ?? DEFAULT_PO_UNIT)) errors.push(`PO 단위 '${line.unit ?? DEFAULT_PO_UNIT}' 코드를 찾지 못했습니다.`)
  }
  for (const n of missing) errors.push(`번역가 '${n}' 을(를) 찾지 못했습니다.`)
  return { ok: errors.length === 0, errors: [...new Set(errors)], warnings, customerId: customer?.id ?? null, leadPmId: lead, salesId: sales, translatorIds, missingLead, missingSales }
}

/* -------------------------------------------------------------------------- */
/* 한 줄 만들기                                                                 */
/* -------------------------------------------------------------------------- */

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * 날짜 하나 × 템플릿 하나를 만든다. 진행은 `onUpdate` 로 알린다(같은 객체를 고쳐 계속 넘긴다).
 * 한 단계가 실패하면 거기서 멈추고 `failed` — 이미 된 것(프로젝트 등)은 결과에 남아 있고, 다시 돌리면 이어서 한다.
 */
export async function runTask(ctx: RunContext, t: ProjectTemplate, res: TaskResult, onUpdate: (r: TaskResult) => void): Promise<TaskResult> {
  const r: TaskResult = { ...res, status: 'running', error: null, warnings: [], poCodes: [], poCreated: 0, poExisting: 0, poApproved: 0 }
  const push = (step: string) => {
    r.step = step
    onUpdate({ ...r })
  }
  try {
    push('이름 확인')
    const chk = await checkTemplate(ctx, t)
    r.warnings.push(...chk.warnings)
    if (!chk.ok) throw new Error(chk.errors.join(' '))
    const date = res.date
    const end = nextWorkday(date)
    const workCode = codeByName(ctx.codes, 'WORK', t.taskType)
    const slang = codeByName(ctx.codes, 'LANG', t.srcLang)
    const elang = codeByName(ctx.codes, 'LANG', t.tgtLang)

    // 1. 프로젝트 — 이름이 같으면 건너뛰고 있는 것을 쓴다.
    push('프로젝트')
    let project: ProjectRow | null = null
    const found = await ctx.api.findProjects(r.projectName)
    project = found.items.find((p) => (p.prjName ?? '').trim() === r.projectName) ?? null
    r.projectExisted = !!project
    if (!project) {
      const input: ProjectInput = {
        prjName: r.projectName,
        customerId: chk.customerId!,
        corpPrefix: L10N_CORP_PREFIX,
        coinCode: t.coinCode,
        prjField: codeByName(ctx.codes, 'PRJCAT', L10N_FIELD_NAME),
        prjField2: codeByName(ctx.codes, 'FIELD', t.fieldName),
        prjState: PROJECT_STATE_ACTIVE,
        prjMoneyState: MONEY_STATE_UNPAID,
        prjSday: date,
        prjEday: end,
        cusMgrName: t.cusMgrName,
        prjPmId: chk.leadPmId,
        prjMgrId: chk.salesId,
      }
      project = await ctx.api.createProject(input)
    }
    r.projectId = project.id
    r.projectCode = project.prjCode
    push('프로젝트')

    // 2. 세부작업(작업) — 하나라도 있으면 건너뛴다.
    push('세부작업')
    const jobs = await ctx.api.jobsOf(project.id)
    let job: JobRow | null = jobs.items[0] ?? null
    if (!job) {
      const unitCode = codeByName(ctx.codes, 'UNIT', DEFAULT_PO_UNIT)
      const price = t.jobUnitPrice
      job = await ctx.api.createJob({
        projectId: project.id,
        jobName: r.projectName,
        workCode,
        jobPmId: chk.leadPmId,
        jobSlang: slang,
        jobElang: elang,
        jobVolume: '0',
        unitCode,
        jobPriceMode: price ? 'unit' : 'fixed',
        jobPrice: price ?? '0',
        coinCode: t.coinCode,
        jobPriceSum: '0',
        jobSday: date,
        jobEday: end,
        jobState: JOB_STATE_WAITING,
      })
    }
    r.jobId = job.id
    r.jobCode = job.jobCode
    push('세부작업')

    // 3. PO — 개수만 비교해 모자란 만큼만 만든다.
    const existing = await ctx.api.posOf(job.id)
    r.poExisting = existing.items.length
    for (let i = existing.items.length; i < t.poLines.length; i++) {
      const line = t.poLines[i]!
      push(`PO ${i + 1}/${t.poLines.length}`)
      const created = await ctx.api.createPo(await poInput(ctx, t, line, chk.translatorIds[i]!, job.id, chk.leadPmId, date, end, r.warnings))
      r.poCreated += 1
      r.poCodes.push(created.poCode)
    }

    // 4. 승인 — 이 작업의 미승인 PO 를 모두 (옛 프로그램도 '있던 것까지' 승인했다).
    push('PO 승인')
    const all = await ctx.api.posOf(job.id)
    r.poCodes = all.items.map((p) => p.poCode)
    for (const p of all.items) {
      if (p.poApproved) continue
      await ctx.api.approvePo(p.id)
      r.poApproved += 1
    }
    r.status = 'done'
    r.step = '완료'
  } catch (e) {
    r.status = 'failed'
    r.error = msg(e)
  }
  onUpdate({ ...r })
  return r
}

async function poInput(
  ctx: RunContext,
  t: ProjectTemplate,
  line: TemplatePoLine,
  translatorId: string,
  jobId: string,
  pmId: string | null,
  date: string,
  end: string,
  warnings: string[],
): Promise<PurchaseOrderInput> {
  const unitName = line.unit ?? DEFAULT_PO_UNIT
  const workCode = codeByName(ctx.codes, 'WORK', line.work)
  const slang = codeByName(ctx.codes, 'LANG', t.srcLang)
  const elang = codeByName(ctx.codes, 'LANG', t.tgtLang)
  const fixed = line.price !== null && line.price !== ''
  let price: string | null = fixed ? line.price : null
  // 고정 단가는 원화, 그 밖에는 템플릿 통화로 단가표를 찾는다.
  const coin = fixed ? FIXED_PRICE_COIN : t.coinCode
  if (!fixed) {
    const found = lookupRate(await ratesOf(ctx, translatorId), { workCode, slang, elang, unit: codeByName(ctx.codes, 'UNIT', unitName), coin })
    price = found
    if (!found) warnings.push(`단가표에 단가가 없어 비워 둡니다 — ${line.translator} · ${line.work}`)
  }
  return {
    jobId,
    poWorkCode: workCode,
    poPmId: pmId,
    translatorId,
    poSlang: slang,
    poElang: elang,
    poVolume: '0',
    poUnitCode: codeByName(ctx.codes, 'UNIT', unitName),
    poPriceSel: fixed ? '고정' : '기본',
    poPrice: price,
    poCoinCode: coin,
    poPriceSum: '0',
    poSday: date,
    poEday: end,
  }
}
