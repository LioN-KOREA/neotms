/**
 * MICE 원가보고서 (팀장님 2026-12-10·12-14) — 팀장님 엑셀 '(원가보고서) …_LLM참고용.xlsx' 의 '원가보고서' 시트 모양.
 * 화면을 가져오지 않는다 — jest 가 그대로 시험한다(상대 경로 import 만).
 *
 *   1  [완료보고서] {프로젝트명}
 *   2  프로젝트 코드 · 기간 · 총괄PM | 진행 상태
 *   4~10 머리 정보 (산출내역서와 같은 기본값) · 총수주금액(VAT 별도) · 총 마진 금액 · 세금계산서 발행액 · 수익률
 *   표   대항목 | 소항목 | 내용 | 협력업체 | 최종 견적 금액 | 실행가 | 이익(손실) | 결제방식 | 비고 | (내용 단추)
 *        조정금액 · 일반 관리비 · 이윤 · 소계 합계 · 부가세 · 총계(최종 견적가)
 *   결재  담당 · 팀장 · 이사 · 대표
 *
 * 줄 (팀장님 2026-12-14):
 *   - 지출상세내역의 지출 한 건 = 한 줄. '내용' 은 우선 지출내역 글이고 임시라 주황 하이라이트.
 *   - 줄 순서는 산출내역서의 대항목·소항목 순서 (같은 소항목 안은 지출일자 순).
 *   - 줄을 골라 산출내역서 '내용' 을 누르면 그 내용으로 합친다 — 최종 견적 금액 = 산출내역서 금액(원, 공급가),
 *     실행가 = 합친 지출의 합. 내용을 여러 개 고를 수 있다 (내용마다 한 줄, 협력업체·실행가·이익·결제방식은 세로로 합친 칸).
 *   - 지출이 없는 산출내역서 내용은 실행가 0 인 줄로 보인다.
 *   - 합친 묶음은 서식 칸 'mrg:<id>' 에 JSON 으로 둔다 (DB 구조 변경 없음) — 실행취소 됨.
 */
import type { ImcSheetJob, ImcSheetMiceInfo } from '../../apis/imcSheet.types'
import type { JobSubtask } from '../../apis/neotms.types'
import type { PmStyle } from '../../apis/pmsheet.types'
import { vatOf } from '../jobs/vat'
import { rowSupply, splitMiceRows } from '../mice/miceCalc'
import { isBlankSpend, miceAfterCents, type SpendRow } from './imcSheetCalc'
import { applyFreeValuesAndFormulas, labelRowCells, makeEmpty, money, spendFmtRow, type ColId, type GridCellModel, type GridRowModel } from './imcGridModel'
import { contactNameText, contactPhoneText, dotDate, miceJobTotals, miceManagerText, periodText } from './miceGridModel'

export const MICE_COST_COLS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] as const
export const MICE_COST_WIDTH: Record<string, number> = { A: 110, B: 130, C: 240, D: 150, E: 116, F: 116, G: 116, H: 100, I: 160, J: 230 }
export const MICE_COST_HEADS = ['대항목', '소항목', '내용', '협력업체', '최종 견적 금액', '실행가', '이익(손실)', '결제방식', '비고', ''] as const
/** 임시 내용(지출내역 글) 하이라이트 — 루트 지침의 하이라이트 색. */
export const TEMP_BG = '#EC9820'
/** 합친 묶음 서식 칸 열쇠 앞머리. */
export const COST_GROUP_PREFIX = 'mrg:'

const LABEL: PmStyle = { bold: true, bg: '#F2F2F2' }
const VALUE: PmStyle = { bold: true }
const HEAD: PmStyle = { bg: '#D9E7FD', bold: true, align: 'center' }
const SUM: PmStyle = { bg: '#E6E6E6', bold: true }
const BLUE: PmStyle = { bg: '#0070C0', fg: '#FFFFFF', bold: true }
const NUM: PmStyle = { align: 'right' }
const CENTER: PmStyle = { align: 'center' }
const JOB: PmStyle = { bold: true, bg: '#A6C9EB' }
const GRAY: PmStyle = { fg: '#7F7F7F', size: 11 }
const SIGN_HEAD: PmStyle = { bg: '#F2F2F2', bold: true, align: 'center' }

/* -------------------------------------------------------------------------- */
/* 산출내역서 내용 · 합친 묶음                                                  */
/* -------------------------------------------------------------------------- */

/** 산출내역서의 '내용' 한 줄 (계산 설정·맞춤 줄 제외). */
export interface CostContent {
  /** 작업·대분류·소분류·내용·같은 글의 몇 번째 — 줄을 넣고 빼도 같은 내용을 가리킨다. */
  key: string
  jobId: string
  /** job_subtasks 안 자리. */
  index: number
  major: string
  minor: string
  content: string
  /** 금액(원) 공급가, 센트. */
  amount: bigint
}

/** 합친 묶음 — 지출 줄(서식 행 열쇠 'po:…'·'line:…')과 산출내역서 내용 열쇠. */
export interface CostGroup {
  id: string
  members: string[]
  contents: string[]
}

const SEP = '\u0001'

/** 작업들의 MICE 세부작업 → 내용 목록 (산출내역서 순서). */
export function costContents(jobs: readonly Pick<ImcSheetJob, 'id'>[], subs: Readonly<Record<string, readonly JobSubtask[]>>): CostContent[] {
  const out: CostContent[] = []
  for (const j of jobs) {
    const seen = new Map<string, number>()
    ;(subs[j.id] ?? []).forEach((r, index) => {
      if (r.kind) return
      const major = r.major.trim()
      const minor = r.minor.trim()
      const content = (r.content ?? '').trim()
      if (!major && !minor && !content && !(r.amount ?? '').trim()) return
      const base = [j.id, major, minor, content].join(SEP)
      const n = seen.get(base) ?? 0
      seen.set(base, n + 1)
      out.push({ key: `${base}${SEP}${String(n)}`, jobId: j.id, index, major, minor, content, amount: rowSupply(r) })
    })
  }
  return out
}

/** 서식 칸들에서 합친 묶음을 읽는다 — 모양이 틀린 것은 버린다. */
export function readCostGroups(cells: Readonly<Record<string, { v?: string } | undefined>> | undefined): CostGroup[] {
  const out: CostGroup[] = []
  for (const [k, cell] of Object.entries(cells ?? {})) {
    if (!k.startsWith(COST_GROUP_PREFIX) || !cell?.v) continue
    try {
      const o = JSON.parse(cell.v) as { m?: unknown; c?: unknown }
      const strs = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : [])
      out.push({ id: k.slice(COST_GROUP_PREFIX.length), members: strs(o.m), contents: strs(o.c) })
    } catch {
      /* 못 읽는 칸은 묶음이 아니다 */
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id))
}
export const costGroupCell = (g: CostGroup) => JSON.stringify({ m: g.members, c: g.contents })

/** 고른 줄 — 지출 줄 · 아직 쓰지 않은 내용 줄 · 합친 묶음. */
export interface CostPick {
  spends: string[]
  contents: string[]
  groups: string[]
}

/**
 * 합치기 — 고른 지출·내용·묶음과 더 넣을 내용(add)을 한 묶음으로. 내용은 다른 묶음에서 빼 온다(팀장님 '다': 이쪽으로 옮김).
 * 내용이 하나도 없으면 합치지 않는다(null). 내용이 다 빠진 다른 묶음은 풀린다.
 */
export function mergeCost(groups: readonly CostGroup[], pick: CostPick, add: readonly string[], newId: string): CostGroup[] | null {
  const chosen = groups.filter((g) => pick.groups.includes(g.id))
  const members = [...new Set([...chosen.flatMap((g) => g.members), ...pick.spends])]
  const contents = [...new Set([...chosen.flatMap((g) => g.contents), ...pick.contents, ...add])]
  if (contents.length === 0) return null
  const id = chosen[0]?.id ?? newId
  const rest = groups
    .filter((g) => !pick.groups.includes(g.id))
    .map((g) => ({ ...g, members: g.members.filter((m) => !members.includes(m)), contents: g.contents.filter((c) => !contents.includes(c)) }))
    .filter((g) => g.contents.length > 0)
  return [...rest, { id, members, contents }].sort((a, b) => a.id.localeCompare(b.id))
}

/** 묶음에서 내용 하나 빼기 — 내용이 다 빠지면 묶음이 풀린다. */
export function dropCostContent(groups: readonly CostGroup[], groupId: string, content: string): CostGroup[] {
  return groups.map((g) => (g.id === groupId ? { ...g, contents: g.contents.filter((c) => c !== content) } : g)).filter((g) => g.contents.length > 0)
}

/** 합치기 풀기. */
export const unmergeCost = (groups: readonly CostGroup[], ids: readonly string[]): CostGroup[] => groups.filter((g) => !ids.includes(g.id))

/** 지출 줄의 대항목·소항목에 맞는 산출내역서 내용 — 소항목이 같은 것, 없으면 대항목이 같은 것, 그래도 없으면 모두. */
export function contentOptions(all: readonly CostContent[], picks: readonly { jobId: string; major: string; minor: string }[]): CostContent[] {
  const out: CostContent[] = []
  const add = (list: readonly CostContent[]) => {
    for (const c of list) if (!out.includes(c)) out.push(c)
  }
  for (const p of picks) {
    const major = sameName(p.major)
    const minor = sameName(p.minor)
    const sameJob = all.filter((c) => c.jobId === p.jobId)
    const pool = sameJob.length > 0 ? sameJob : all
    const byMinor = minor ? pool.filter((c) => sameName(c.minor) === minor && (!major || sameName(c.major) === major)) : []
    const byMinorAny = byMinor.length === 0 && minor ? pool.filter((c) => sameName(c.minor) === minor) : byMinor
    if (byMinorAny.length > 0) {
      add(byMinorAny)
      continue
    }
    const byMajor = major ? pool.filter((c) => sameName(c.major) === major) : []
    add(byMajor.length > 0 ? byMajor : pool)
  }
  // 산출내역서 순서로
  return all.filter((c) => out.includes(c))
}

/* -------------------------------------------------------------------------- */
/* 시트                                                                        */
/* -------------------------------------------------------------------------- */

export interface CostSigners {
  staff: string
  lead: string
  director: string
  ceo: string
}

export interface MiceCostInput {
  projectName: string
  meta?: { code: string; rest: string; state: string; archiveActive?: boolean }
  info?: ImcSheetMiceInfo
  sday: string | null
  eday: string | null
  today: string
  jobs: readonly ImcSheetJob[]
  subs: Readonly<Record<string, readonly JobSubtask[]>>
  /** 지출상세내역의 모든 줄 (필터와 상관없이). */
  spend: readonly SpendRow[]
  groups: readonly CostGroup[]
  signers: CostSigners
  jobLabels?: boolean
  mayEdit: boolean
  freeValues?: Readonly<Record<string, string | undefined>>
  now?: Date
}

/** 원가보고서 줄이 무엇인가 — 화면이 합치기 단추·메뉴에 쓴다. */
export type CostRowInfo = NonNullable<GridRowModel['costInfo']>

export interface CostTotals {
  /** 최종 견적 금액 합 (내용 줄만). */
  estimate: bigint
  /** 실행가 합. */
  cost: bigint
  adjust: bigint
  mgmt: bigint
  profit: bigint
  subtotal: bigint
  vat: bigint
  final: bigint
}

/** 지출 줄 정보 — 합칠 수 있는 줄(저장된 줄·PO)만. */
interface SpendItem {
  key: string
  jobId: string
  major: string
  minor: string
  memo: string
  vendor: string
  pay: string
  day: string
  cost: bigint
}

const spendItems = (rows: readonly SpendRow[]): SpendItem[] =>
  rows
    .filter((r) => r.po || !isBlankSpend(r))
    .map((r) => ({
      key: spendFmtRow(r),
      jobId: r.jobId,
      major: (r.ext?.major ?? '').trim(),
      minor: r.subtask.trim(),
      memo: r.memo.trim(),
      vendor: (r.ext?.vendor ?? '').trim(),
      pay: (r.ext?.pay ?? '').trim(),
      day: r.iso ?? r.day,
      cost: miceAfterCents(r) ?? 0n,
    }))

/** 같은 업체는 한 번, 다르면 줄바꿈 (팀장님 2026-12-10). */
/** 대항목·소항목 맞춰 보기 — 띄어쓰기는 무시 ('행사장조성' = '행사장 조성', 팀장님 2026-12-14 브라우저 확인). */
export const sameName = (s: string) => s.replace(/\s+/g, '')

const joinUnique = (list: readonly string[]) => [...new Set(list.map((s) => s.trim()).filter(Boolean))].join('\n')

export function buildMiceCostGrid(input: MiceCostInput): { rows: GridRowModel[]; totals: CostTotals; contents: CostContent[]; groups: CostGroup[] } {
  const cols = [...MICE_COST_COLS]
  const { mayEdit } = input
  const empty = () => makeEmpty(cols, mayEdit)
  const fixed = () => Object.fromEntries(cols.map((c) => [c, { text: '', editable: false, base: {} }])) as Record<ColId, GridCellModel>
  const rows: GridRowModel[] = []
  const push = (id: string, kind: GridRowModel['kind'], cells: Record<ColId, GridCellModel>, extra: Partial<GridRowModel> = {}) =>
    rows.push({ id, kind, fmtRow: id, cells, ...extra })

  const contents = costContents(input.jobs, input.subs)
  const contentBy = new Map(contents.map((c) => [c.key, c]))
  const items = spendItems(input.spend)
  const itemBy = new Map(items.map((s) => [s.key, s]))

  // 묶음 정리 — 없어진 지출·내용은 빼고, 한 지출·내용은 한 묶음에만.
  const usedSpend = new Set<string>()
  const usedContent = new Set<string>()
  const groups: CostGroup[] = []
  for (const g of input.groups) {
    const members = g.members.filter((m) => itemBy.has(m) && !usedSpend.has(m))
    const cs = g.contents.filter((c) => contentBy.has(c) && !usedContent.has(c))
    if (cs.length === 0) continue
    members.forEach((m) => usedSpend.add(m))
    cs.forEach((c) => usedContent.add(c))
    groups.push({ id: g.id, members, contents: cs })
  }

  // 작업별 계산 (산출내역서와 같은 계산)
  let estimate = 0n
  let adjust = 0n
  let mgmt = 0n
  let profit = 0n
  let subtotal = 0n
  let final = 0n
  for (const j of input.jobs) {
    const list = input.subs[j.id] ?? []
    const t = miceJobTotals(list, j)
    const body = splitMiceRows(list).body.reduce((a, r) => a + rowSupply(r), 0n)
    adjust += t.base - body
    mgmt += t.mgmt
    profit += t.profit
    subtotal += t.subtotal
    final += t.final
  }
  for (const c of contents) estimate += c.amount

  // 1·2 행
  const title = fixed()
  title.A = { text: `[완료보고서] ${input.projectName}`, editable: false, base: { bold: true, size: 18, align: 'center' }, colspan: cols.length - 1 }
  push('mr:title', 'title', title)
  if (input.meta) {
    const meta = fixed()
    meta.A = { text: input.meta.code, editable: false, base: { ...GRAY, align: 'center' }, role: 'code' }
    meta.B = { text: input.meta.rest, editable: false, base: GRAY, colspan: input.meta.archiveActive ? 5 : 6 }
    if (input.meta.archiveActive) meta.G = { text: '', editable: false, base: { align: 'center' }, role: 'archive' }
    meta.H = { text: '진행 상태', editable: false, base: { bold: true, align: 'right' } }
    meta.I = { text: input.meta.state, editable: false, base: { align: 'center' }, role: 'state' }
    push('mr:meta', 'meta', meta)
  }
  push('mr:gap0', 'gap', empty())

  // 실행가 합은 표를 다 만든 뒤에 머리 정보에 쓴다 — 자리만 먼저.
  const infoAt = rows.length
  push('mr:gap1', 'gap', empty())

  // 표 머리
  const head = fixed()
  MICE_COST_HEADS.forEach((t, i) => {
    head[cols[i]!] = { text: t, editable: false, base: i === cols.length - 1 ? {} : HEAD }
  })
  push('mr:head', 'head1', head)

  // 줄 순서 — 산출내역서의 대항목·소항목 순서, 같은 소항목 안은 내용 줄 먼저(산출내역서 순서) 그다음 지출일자 순.
  const jobOrder = new Map(input.jobs.map((j, i) => [j.id, i]))
  const firstPos = new Map<string, number>()
  const firstMinor = new Map<string, number>()
  const firstMajor = new Map<string, number>()
  contents.forEach((c, i) => {
    const k = [c.jobId, sameName(c.major), sameName(c.minor)].join(SEP)
    if (!firstPos.has(k)) firstPos.set(k, i)
    const km = [c.jobId, sameName(c.minor)].join(SEP)
    if (!firstMinor.has(km)) firstMinor.set(km, i)
    const kj = [c.jobId, sameName(c.major)].join(SEP)
    if (!firstMajor.has(kj)) firstMajor.set(kj, i)
  })
  const BIG = 1_000_000
  const placeOf = (jobId: string, major: string, minor: string) =>
    firstPos.get([jobId, sameName(major), sameName(minor)].join(SEP)) ??
    (minor ? firstMinor.get([jobId, sameName(minor)].join(SEP)) : undefined) ??
    (major ? firstMajor.get([jobId, sameName(major)].join(SEP)) : undefined) ??
    BIG

  interface Item {
    sort: [number, number, number, string]
    jobId: string
    lines: { id: string; info: CostRowInfo; content: string; estimate: bigint | null; temp: boolean }[]
    vendor: string
    cost: bigint
    pay: string
    major: string
    minor: string
  }
  const list: Item[] = []
  for (const g of groups) {
    const cs = g.contents.map((k) => contentBy.get(k)!).sort((a, b) => contents.indexOf(a) - contents.indexOf(b))
    const first = cs[0]!
    const ms = g.members.map((m) => itemBy.get(m)!)
    const at = contents.indexOf(first)
    list.push({
      sort: [jobOrder.get(first.jobId) ?? BIG, placeOf(first.jobId, first.major, first.minor), at, ''],
      jobId: first.jobId,
      lines: cs.map((c, i) => ({
        id: `mr:g:${g.id}:${String(i)}`,
        info: { kind: 'group', jobId: c.jobId, major: c.major, minor: c.minor, contentKey: c.key, groupId: g.id },
        content: c.content,
        estimate: c.amount,
        temp: false,
      })),
      vendor: joinUnique(ms.map((m) => m.vendor)),
      cost: ms.reduce((a, m) => a + m.cost, 0n),
      pay: joinUnique(ms.map((m) => m.pay)),
      major: first.major,
      minor: first.minor,
    })
  }
  contents.forEach((c, i) => {
    if (usedContent.has(c.key)) return
    list.push({
      sort: [jobOrder.get(c.jobId) ?? BIG, placeOf(c.jobId, c.major, c.minor), i, ''],
      jobId: c.jobId,
      lines: [{ id: `mr:c:${c.jobId}:${String(c.index)}`, info: { kind: 'content', jobId: c.jobId, major: c.major, minor: c.minor, contentKey: c.key }, content: c.content, estimate: c.amount, temp: false }],
      vendor: '',
      cost: 0n,
      pay: '',
      major: c.major,
      minor: c.minor,
    })
  })
  for (const s of items) {
    if (usedSpend.has(s.key)) continue
    list.push({
      sort: [jobOrder.get(s.jobId) ?? BIG, placeOf(s.jobId, s.major, s.minor), BIG, s.day],
      jobId: s.jobId,
      lines: [{ id: `mr:s:${s.key}`, info: { kind: 'spend', jobId: s.jobId, major: s.major, minor: s.minor, spendKey: s.key }, content: s.memo, estimate: null, temp: true }],
      vendor: s.vendor,
      cost: s.cost,
      pay: s.pay,
      major: s.major,
      minor: s.minor,
    })
  }
  list.sort((a, b) => a.sort[0] - b.sort[0] || a.sort[1] - b.sort[1] || a.sort[2] - b.sort[2] || a.sort[3].localeCompare(b.sort[3]))

  let costSum = 0n
  const labels = input.jobs.length > 1 && (input.jobLabels ?? true)
  const groupsOf = labels && input.jobs.length > 0 ? [...input.jobs.map((j) => ({ id: j.id, title: `${j.jobName || j.jobCode || ''}` })), { id: '', title: '작업 미지정' }] : [{ id: null as string | null, title: '' }]
  const known = new Set(input.jobs.map((j) => j.id))
  for (const jg of groupsOf) {
    const mine = jg.id === null ? list : list.filter((it) => (jg.id ? it.jobId === jg.id : !known.has(it.jobId)))
    if (jg.id !== null) {
      if (mine.length === 0 && jg.id === '') continue
      const h = labelRowCells(cols.slice(0, -1), jg.title, JOB)
      h.J = { text: '', editable: false, base: {} }
      push(`mr:job:${jg.id || '-'}`, 'job', h, jg.id ? { jobId: jg.id } : {})
    }
    // 대항목·소항목 세로 묶음 — 이어지는 같은 값.
    const flat = mine.flatMap((it) => it.lines.map((ln, li) => ({ it, ln, li })))
    const span = (keyOf: (x: (typeof flat)[number]) => string) => {
      const keys = flat.map(keyOf)
      return keys.map((k, i) => {
        let s = i
        while (s > 0 && keys[s - 1] === k && k !== '') s--
        let e = i
        while (e < keys.length - 1 && keys[e + 1] === k && k !== '') e++
        return { first: i === s, last: i === e, label: i === s + Math.floor((e - s) / 2) }
      })
    }
    const gA = span((x) => sameName(x.it.major))
    const gB = span((x) => (x.it.minor ? `${sameName(x.it.major)}${SEP}${sameName(x.it.minor)}` : ''))
    flat.forEach(({ it, ln, li }, k) => {
      const c = fixed()
      const n = it.lines.length
      const mid = Math.floor((n - 1) / 2)
      const joinTop = li > 0
      const joinBottom = li < n - 1
      const shared = (text: string, base: PmStyle): GridCellModel => ({ text: li === mid ? text : '', editable: false, base, joinTop, joinBottom })
      const est = ln.estimate
      const profitV = li === mid ? it.lines.reduce((a, l) => a + (l.estimate ?? 0n), 0n) - it.cost : null
      c.A = { text: gA[k]!.label ? it.major : '', editable: false, base: CENTER, joinTop: !gA[k]!.first, joinBottom: !gA[k]!.last }
      c.B = { text: gB[k]!.label ? it.minor : '', editable: false, base: CENTER, joinTop: !gB[k]!.first, joinBottom: !gB[k]!.last }
      c.C = {
        text: ln.content,
        editable: false,
        base: ln.temp ? { bg: TEMP_BG } : {},
        ...(ln.temp ? { tip: '임시 내용 (지출내역) — 줄을 고르고 오른쪽 산출내역서 내용 단추를 누르면 그 내용으로 합쳐집니다' } : {}),
      }
      // 협력업체 — 같은 업체는 한 번, 다르면 줄바꿈 (팀장님 2026-12-10). 줄이 여럿인 묶음은 한 줄에 하나씩,
      // 업체가 줄보다 많으면 첫 줄에 남는 업체를 모아 그 줄을 높인다.
      const vs = it.vendor ? it.vendor.split('\n') : []
      const extra = Math.max(0, vs.length - n)
      const mine = li === 0 ? vs.slice(0, extra + 1) : vs.slice(extra + li, extra + li + 1)
      c.D = { text: mine.join('\n'), editable: false, base: {}, joinTop, joinBottom, ...(mine.length > 1 ? { multiline: true, tip: it.vendor } : {}) }
      const lines = li === 0 && mine.length > 1 ? mine.length : 1
      c.E = { text: est === null ? '' : money(est), editable: false, base: NUM }
      c.F = shared(money(it.cost), NUM)
      c.G = { ...shared(profitV === null ? '' : money(profitV), NUM), bad: profitV !== null && profitV < 0n }
      c.H = shared(it.pay.replace(/\n/g, ' / '), CENTER)
      c.I = { text: '', editable: mayEdit, free: true, base: {} }
      c.J = { text: '', editable: false, base: {} }
      push(ln.id, 'cost', c, { costInfo: ln.info, ...(lines > 1 ? { lines } : {}) })
    })
    for (const it of mine) costSum += it.cost
  }
  if (list.length === 0) {
    const c = fixed()
    c.A = { text: '산출내역서 내용과 지출이 없습니다 — 산출내역서·지출상세내역을 먼저 채우면 여기에 줄이 생깁니다.', editable: false, base: { fg: '#7F7F7F' }, colspan: cols.length - 1 }
    push('mr:empty', 'topEmpty', c)
  }

  // 아래 합계 — 조정금액 · 일반 관리비 · 이윤 · 소계 합계 · 부가세 · 총계(최종 견적가)
  const vatE = final - subtotal
  const vatF = vatOf(costSum)
  const sumLine = (id: string, label: string, e: bigint | null, f: bigint | null, g: bigint | null, st: PmStyle) => {
    const c = fixed()
    c.A = { text: label, editable: false, base: { ...st, bold: true, align: 'center' }, colspan: 4 }
    c.E = { text: e === null ? '' : money(e), editable: false, base: { ...st, ...NUM } }
    c.F = { text: f === null ? '' : money(f), editable: false, base: { ...st, ...NUM } }
    c.G = { text: g === null ? '' : money(g), editable: false, base: { ...st, ...NUM }, bad: g !== null && g < 0n }
    c.H = { text: '', editable: false, base: st }
    c.I = { text: '', editable: mayEdit, free: true, base: st }
    push(id, 'mcalc', c)
  }
  if (adjust !== 0n) sumLine('mr:sum:adjust', '조정금액', adjust, null, adjust, {})
  if (mgmt !== 0n) sumLine('mr:sum:mgmt', '일반 관리비', mgmt, null, mgmt, {})
  if (profit !== 0n) sumLine('mr:sum:profit', '이윤', profit, null, profit, {})
  sumLine('mr:sum:sub', '소계 합계', subtotal, costSum, subtotal - costSum, SUM)
  sumLine('mr:sum:vat', '부가세', vatE, vatF, null, {})
  sumLine('mr:sum:total', '총계(최종 견적가)', final, costSum + vatF, null, BLUE)

  // 머리 정보 (자리에 끼운다)
  // 총수주금액(VAT 별도) 은 위에서 이미 센 공급가 합(subtotal = ① + ② + ③) 그대로다 — 총계를 ÷1.1 하지 않는다.
  // 바로 위 `vatE = final - subtotal` 와 같은 기준이고, 세액이 10% 가 아닌 작업(영세율)에서도 맞는다.
  // 마진·수익률이 이 값에서 나오므로, ÷1.1 로 깎으면 마진까지 같이 틀어진다.
  const supplyTotal = subtotal
  const margin = supplyTotal - costSum
  const rate = supplyTotal > 0n ? `${(Number((margin * 10000n) / supplyTotal) / 100).toFixed(2).replace(/\.?0+$/, '')}%` : ''
  const free = (text: string): GridCellModel => ({ text, raw: text, editable: mayEdit, free: true, base: VALUE })
  const calc = (text: string, bad = false): GridCellModel => ({ text, editable: false, base: { ...VALUE, ...NUM }, bad })
  const info = input.info
  const infoRows: GridRowModel[] = []
  const pairs: [string, GridCellModel | null, string, GridCellModel | null][] = [
    ['담당 PM', free(miceManagerText(info)), '작성일시', free(dotDate(input.today))],
    ['고객사명', free(info?.customer ?? ''), '담 당 자', free(contactNameText(info))],
    ['행사명', free(input.projectName), '담당자 부서', free(info?.contactDept ?? '')],
    ['', null, '전화번호', free(contactPhoneText(info))],
    ['계약 기간', free(periodText(input.sday, input.eday)), '이메일', free(info?.contactEmail ?? '')],
  ]
  pairs.forEach(([l1, v1, l2, v2], i) => {
    const c = fixed()
    c.A = { text: l1, editable: false, base: LABEL }
    c.B = v1 ? { ...v1, colspan: 3 } : { text: '', editable: false, base: {}, colspan: 3 }
    c.E = { text: l2, editable: false, base: LABEL }
    c.F = v2 ? { ...v2, colspan: 2 } : { text: '', editable: false, base: {}, colspan: 2 }
    const id = `mr:info${String(i + 1)}`
    infoRows.push({ id, kind: 'info', fmtRow: id, cells: c })
  })
  const money2: [string, GridCellModel, string, GridCellModel][] = [
    ['총수주금액(VAT 별도)', calc(money(supplyTotal)), '총 마진 금액', calc(money(margin), margin < 0n)],
    ['세금계산서 발행액(VAT 포함)', calc(money(final)), '수익률', calc(rate, margin < 0n)],
  ]
  money2.forEach(([l1, v1, l2, v2], i) => {
    const c = fixed()
    c.A = { text: l1, editable: false, base: LABEL, colspan: 3 }
    c.D = v1
    c.E = { text: l2, editable: false, base: LABEL, colspan: 2 }
    c.G = v2
    const id = `mr:info${String(i + 6)}`
    infoRows.push({ id, kind: 'info', fmtRow: id, cells: c })
  })
  rows.splice(infoAt, 0, ...infoRows)

  // 결재 (담당 · 팀장 · 이사 · 대표) — 이름은 기본값이 들어간 자유 칸
  push('mr:gap2', 'gap', empty())
  const s1 = fixed()
  // '결재' 는 두 줄(D 두 칸)을 합친 모양으로 상하·좌우 가운데 (팀장님 2026-12-14). 이름 줄은 다른 줄의 3배 높이.
  s1.D = { text: '결재', editable: false, base: { ...SIGN_HEAD, align: 'center' }, joinBottom: true, down: 2 }
  ;['담당', '팀장', '이사', '대표'].forEach((t, i) => {
    s1[cols[4 + i]!] = { text: t, editable: false, base: SIGN_HEAD }
  })
  push('mr:sign1', 'sign', s1)
  const names = [input.signers.staff, input.signers.lead, input.signers.director, input.signers.ceo]
  const s2 = fixed()
  s2.D = { text: '', editable: false, base: SIGN_HEAD, joinTop: true }
  names.forEach((n, i) => {
    s2[cols[4 + i]!] = { text: n, raw: n, editable: mayEdit, free: true, base: { align: 'center' } }
  })
  push('mr:sign2', 'sign', s2, { lines: 3 })

  applyFreeValuesAndFormulas(rows, cols, input.freeValues, input.now ?? new Date())
  return {
    rows,
    totals: { estimate, cost: costSum, adjust, mgmt, profit, subtotal, vat: vatE, final },
    contents,
    groups,
  }
}
