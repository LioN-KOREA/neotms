/**
 * 시트의 '보이는 모양' 을 만드는 순수 함수들 — 칸 값, 정렬, 필터, 별도 관리 묶음, 월별 머리행, 행 통합.
 * 화면(React)과 떼어 둔 이유: 이 규칙들은 테스트로 지켜야 하는 것이고, 렌더 코드 안에 있으면
 * 브라우저를 띄우지 않고는 확인할 수 없다.
 */
import { type PmSheetCell, type PmSheetRow, type PmStyle } from '@/apis/pmsheet.api'
import { evaluateFormula, isFormula, type FormulaValue } from './sheetFormula'
import { asNumber, formatHour, formatNumber, formatSheetDate, isYmd, parseSheetDate, todayYmd, toYmd } from './sheetFormat'
import { isCustomKey, type SheetColumn } from './sheetColumns'
import { settleSheetText } from './settle'
import type { LabelRole } from './labels'
import type { CodeText } from '../../apis/neotms.codes'
import { poMark } from './poMark'

export interface CellValue {
  /** 저장된 값(편집할 때 보이는 값). 날짜 `YYYY-MM-DD`, 시각 `HH:MM`, 수식 `=...`. */
  raw: string
  /** 보이는 글자. */
  shown: string
  /** 마우스를 올리면 보이는 설명(수식 오류 등). */
  tooltip?: string
  /** 링크로 그릴 주소. */
  href?: string
  /** 앱 안 이동(프로젝트 화면)인지. */
  internal?: boolean
}

/*
 * 번역가·감수자 묶음 (팀장님 2026-11-26).
 *
 * PO 가 없을 때 적은 이름·분량·도착일·PO 칸, 그리고 발행된 PO 와 다른 사람으로 바꿔 적은 이름은 행 값
 * (`fields`) 에 둔다. 그 값은 **적을 때의 PO** (`trFor`/`rvFor`, PO 없음 = '') 가 지금도 그 PO 일 때만
 * 보인다 — PO 를 발행·교체·취소하면 PO 의 값이 다시 보이고, T·PO 칸은 '발행' 으로 덮어써진다.
 */
export type PoGroup = 'tr' | 'rv'
export const PO_GROUP_KEYS: Record<PoGroup, readonly string[]> = {
  tr: ['translator', 'trVolume', 'trPo', 'trEday', 'trTime', 'trTid'],
  rv: ['reviewer', 'rvVolume', 'rvPo', 'rvEday', 'rvTime', 'rvTid'],
}
export const poGroupOf = (key: string): PoGroup | null =>
  PO_GROUP_KEYS.tr.includes(key) ? 'tr' : PO_GROUP_KEYS.rv.includes(key) ? 'rv' : null
export const poOfGroup = (row: PmSheetRow, group: PoGroup) => (group === 'tr' ? row.tr : row.rv)

/** 지금도 유효한 행 값(적을 때의 PO 가 지금 PO 와 같을 때만). 없거나 빈 글자면 undefined. */
export function sheetOverride(row: PmSheetRow, key: string): string | undefined {
  const group = poGroupOf(key)
  if (!group) return undefined
  const value = row.fields?.[key]
  if (value === undefined || value === '') return undefined
  return (row.fields[`${group}For`] ?? '') === (poOfGroup(row, group)?.poId ?? '') ? value : undefined
}

/** 번역가 칸의 단추: PO 없음 → 발행, PO 와 다른 이름 → 변경, 그 밖 → 보기. */
export function personAction(row: PmSheetRow, group: PoGroup): 'issue' | 'change' | 'view' {
  const po = poOfGroup(row, group)
  if (!po) return 'issue'
  const typed = sheetOverride(row, group === 'tr' ? 'translator' : 'reviewer')
  return typed !== undefined && typed.trim() !== (po.tranName ?? '').trim() ? 'change' : 'view'
}

export type CellMap = Map<string, PmSheetCell>
export const cellKey = (jobId: string, colKey: string) => `${jobId}|${colKey}`

export function indexCells(cells: readonly PmSheetCell[]): CellMap {
  return new Map(cells.map((c) => [cellKey(c.jobId, c.colKey), c]))
}

/** ISO 시각 → 한국 날짜 `YYYY-MM-DD`. */
export function isoToYmd(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10)
  return todayYmd(d)
}

export interface DisplayContext {
  columns: readonly SheetColumn[]
  cells: CellMap
  /** 이 행에 통합된 다른 행들. */
  merged: readonly PmSheetRow[]
  inGroup: boolean
  rowNo: number
  /** 칸마다 덮어쓸 값(저장 중인 값). 키는 `jobId|colKey`. */
  overrides: Map<string, string>
  /**
   * 코드 → 이름. 언어 칸과 업무 칸이 `sys_code` 코드값을 들고 있다.
   *
   * 두 칸을 **다르게** 다룬다. 언어 칸은 `fixedRaw` 가 처음부터 이름으로 만든다 — 합쳐진 글자라
   * (`한국어→영어·일본어`) 저장되는 값도, 코드와 비교되는 값도 아니기 때문이다. 업무 칸은 반대로
   * `fixedRaw` 가 **코드를 그대로** 돌려주고 `cellValue` 가 보일 때만 이름으로 바꾼다: 그 값이
   * 업무 선택 메뉴의 '지금 고른 것'(`TaskMenu` 의 `current`)으로 쓰이고, 거기서는 코드끼리
   * 맞춰 보기 때문이다. 이름을 넘기면 메뉴에서 현재 값에 표시가 사라진다.
   *
   * 거르기·정렬은 둘 다 `shown` 을 보므로(`shownFor`) 어느 쪽이든 이름으로 걸러지고 정렬된다.
   */
  names: CodeText
}

/*
 * 언어 칸. **코드가 아니라 이름으로 묶는다** — 이름으로 바꾼 뒤에 중복을 없애야 화면에 보이는
 * 글자와 묶임이 일치한다.
 */
const langOf = (row: PmSheetRow, merged: readonly PmSheetRow[], names: CodeText): string => {
  const all = [row, ...merged]
  const sources = [...new Set(all.map((r) => names.name(r.slang)))]
  const targets = [...new Set(all.map((r) => names.name(r.elang)))].filter(Boolean)
  if (!row.slang && targets.length === 0) return ''
  if (sources.length === 1) return `${sources[0]}→${targets.join('·')}`
  return all.map((r) => `${names.name(r.slang)}→${names.name(r.elang)}`).join(', ')
}

/** 기본 열의 저장된 값. */
export function fixedRaw(row: PmSheetRow, key: string, ctx: Pick<DisplayContext, 'merged' | 'inGroup' | 'rowNo' | 'names'>): string {
  switch (key) {
    case 'rowNo':
      return String(ctx.rowNo)
    case 'handoverAt':
      return isoToYmd(row.handoverAt)
    case 'cusCodeName':
      // 기획서: 별도 관리 묶음 안으로 옮긴 행은 업체명 자리에 JOB 명칭이 들어간다. 묶음의 시작 행은 업체명 그대로 (팀장님 2026-11-30) —
      // 부르는 쪽이 시작 행이면 inGroup 을 false 로 넘긴다.
      return ctx.inGroup ? (row.jobName ?? row.cusCodeName ?? '') : (row.cusCodeName ?? '')
    case 'cusMgrName':
      return row.cusMgrName ?? ''
    case 'prjMgrName':
      return row.prjMgrName ?? ''
    case 'lang':
      return langOf(row, ctx.merged, ctx.names)
    case 'task':
      // 직접 입력한 글자(시트에만)가 있으면 그것, 없으면 프로젝트 작업의 작업 종류 (팀장님 2026-11-26).
      return row.fields.task || row.workCode || ''
    case 'translator':
      return sheetOverride(row, key) ?? row.tr?.tranName ?? ''
    case 'trVolume':
      return sheetOverride(row, key) ?? row.tr?.volume ?? ''
    case 'trPo':
      return sheetOverride(row, key) ?? poMark(!!row.tr, row.fields.trOther === '1', sheetOverride(row, 'translator') ?? '')
    case 'trEday':
      return sheetOverride(row, key) ?? row.tr?.eday ?? ''
    case 'trTime':
      return sheetOverride(row, key) ?? row.tr?.edayTime ?? ''
    case 'reviewer':
      return sheetOverride(row, key) ?? row.rv?.tranName ?? ''
    case 'rvVolume':
      return sheetOverride(row, key) ?? row.rv?.volume ?? ''
    case 'rvPo':
      return sheetOverride(row, key) ?? poMark(!!row.rv, row.fields.rvOther === '1', sheetOverride(row, 'reviewer') ?? '')
    case 'rvEday':
      return sheetOverride(row, key) ?? row.rv?.eday ?? ''
    case 'rvTime':
      return sheetOverride(row, key) ?? row.rv?.edayTime ?? ''
    case 'jobEday':
      return row.jobEday ?? ''
    case 'jobTime':
      return row.jobEdayTime ?? ''
    case 'pmState':
      return row.pmState ?? ''
    case 'remark':
    case 'backup':
    case 'path':
      return row.fields[key] ?? ''
    case 'prjCode':
      return row.prjCode
    // 영업 업무 워크시트 (팀장님 2026-12-03)
    case 'jobGroup':
      return row.jobGroup ?? ''
    case 'jobSday':
      return row.jobSday ?? ''
    case 'jobState':
      return row.jobState ?? ''
    case 'prjPmName':
      return row.prjPmName ?? ''
    case 'prjName':
      return row.prjName ?? ''
    case 'salesCusMgr':
      return row.cusMgrName ?? ''
    case 'cusMgrEmail':
      return row.cusMgrEmail ?? ''
    case 'cusMgrTel':
      return row.cusMgrTel ?? ''
    case 'salesVolume':
      return row.jobVolume ?? ''
    case 'salesPrice':
      return row.jobPrice ?? ''
    case 'salesDis':
      return row.jobPriceDis ?? ''
    case 'salesSum':
      return row.jobPriceSum ?? ''
    case 'settle':
      return settleSheetText(row)
    case 'bill':
      // 청구상태 (db/027) — 없으면 '미청구'. 칸 오른쪽 [청구] 단추로 청구 요청.
      return row.billState || '미청구'
    case 'salesRemark':
      return row.fields.salesRemark ?? ''
    default:
      return ''
  }
}

/** 저장된 값을 보이는 글자로. `decimals` 는 이 칸에 걸린 소수 자릿수. */
export function shownOf(column: SheetColumn, raw: string, decimals: number | null | undefined): string {
  const kind = column.spec.kind
  if (kind === 'date') {
    const ymd = toYmd(raw)
    return ymd ? formatSheetDate(ymd) : raw
  }
  if (kind === 'hour') return formatHour(raw)
  if (kind === 'number') {
    const n = asNumber(raw)
    return n === null ? raw : formatNumber(n, decimals)
  }
  if (column.spec.source === 'custom') {
    if (isYmd(raw)) return formatSheetDate(raw)
    const n = asNumber(raw)
    if (n !== null) return formatNumber(n, decimals)
  }
  return raw
}

/**
 * 한 칸의 값. 추가 열의 수식은 같은 행의 `[열 이름]` 을 읽어 계산한다 —
 * 수식이 수식을 가리키면 그 수식을 먼저 계산하고, 돌고 도는 참조는 오류다.
 */
export function cellValue(
  row: PmSheetRow,
  column: SheetColumn,
  ctx: DisplayContext,
  decimals: number | null | undefined,
  visiting: Set<string> = new Set(),
): CellValue {
  const override = ctx.overrides.get(cellKey(row.jobId, column.key))
  const given =
    override ??
    (isCustomKey(column.key) ? (ctx.cells.get(cellKey(row.jobId, column.key))?.value ?? '') : fixedRaw(row, column.key, ctx))
  // 날짜 칸에 글자로 들어간 날짜(1203, 12월3일 …)도 날짜로 — 보이기·정렬·조건부 서식 모두 (팀장님 2026-12-03).
  const raw = column.spec.kind === 'date' ? (toYmd(given) ?? given) : given

  if (column.key === 'prjCode') {
    return { raw, shown: raw, href: `/projects/${row.projectId}`, internal: true }
  }

  /*
   * 업무 칸 — 저장된 값은 작업 종류 코드(`WORK_000002`)이고 보이는 글자는 이름('번역')이다.
   * `raw` 를 코드로 남기는 이유는 `DisplayContext.names` 주석에 있다.
   *
   * 시트에만 직접 적은 글(`row.fields.task`)은 코드가 아니므로 못 찾고 그대로 돌아온다 — 그게
   * 맞는 동작이다.
   */
  if (column.key === 'task') {
    return { raw, shown: ctx.names.name(raw) }
  }

  if (isCustomKey(column.key) && isFormula(raw)) {
    if (visiting.has(column.key)) return { raw, shown: '#오류', tooltip: '수식이 자기 자신을 가리킵니다.' }
    visiting.add(column.key)
    const result = evaluateFormula(raw, (name): FormulaValue => {
      // 바꾼 이름이 먼저, 없으면 원래 이름 — 이름을 바꾸기 전에 적은 수식도 계산된다.
        const target = ctx.columns.find((c) => c.label === name) ?? ctx.columns.find((c) => c.spec.label === name)
      if (!target) throw new Error(`열 [${name}] 이 없습니다.`)
      const v = cellValue(row, target, ctx, null, visiting)
      const n = asNumber(v.raw)
      return n !== null ? n : v.shown === '#오류' ? (() => { throw new Error(v.tooltip ?? '참조한 칸이 오류입니다.') })() : v.raw
    })
    visiting.delete(column.key)
    if (!result.ok) return { raw, shown: '#오류', tooltip: result.reason }
    const value = result.value
    const shown =
      typeof value === 'number'
        ? formatNumber(Math.round(value * 1e6) / 1e6, decimals)
        : typeof value === 'boolean'
          ? value ? 'TRUE' : 'FALSE'
          : isYmd(value) ? formatSheetDate(value) : value
    return { raw, shown, tooltip: raw }
  }

  const shown = shownOf(column, raw, decimals)
  const urlLike = /^(https?:\/\/|www\.)\S+$/i.test(raw.trim())
  return urlLike ? { raw, shown, href: /^www\./i.test(raw.trim()) ? `https://${raw.trim()}` : raw.trim() } : { raw, shown }
}

/* -------------------------------------------------------------------------- */
/* Order, filter, groups                                                      */
/* -------------------------------------------------------------------------- */

export type SortState = { key: string; dir: 'asc' | 'desc' } | null
export type Filters = Record<string, string[]>

export const BLANK = '(빈 칸)'

export interface DataEntry {
  kind: 'data'
  row: PmSheetRow
  merged: PmSheetRow[]
  inGroup: boolean
  groupRole: 'start' | 'end' | null
  rowNo: number
  /** 별도 관리 프로젝트 라벨 (팀장님 2026-11-30). */
  label?: { id: string; role: LabelRole }
}
export interface MonthEntry {
  kind: 'month'
  id: string
  label: string
  /** 이 머리행이 속한 별도관리 라벨 — 머리행 색을 그 라벨 ⚙ 에서 고른다. */
  labelId?: string
  /** [월별 라벨링] 의 월 줄이면 그 달 'YYYY-MM'(날짜 없음은 'none')과 펼침 상태 (monthView.ts). */
  month?: string
  open?: boolean
}
/** 빈 줄 — 작업이 아닌 행. 글을 적을 수 있다 (`values`). */
export interface FreeEntry {
  kind: 'free'
  id: string
  pos: number
  values: Record<string, string>
  /** 별도 관리 프로젝트 라벨 (팀장님 2026-11-30). */
  label?: { id: string; role: LabelRole }
  /** 임의 입력 행(업체명을 적은 빈 줄)의 자동 행ID — 프로젝트 행과 한 줄로 매긴다 (팀장님 2026-11-30). */
  rowNo?: number
}
export type Entry = DataEntry | MonthEntry | FreeEntry

export const compareValues = (a: string, b: string): number => {
  const na = asNumber(a)
  const nb = asNumber(b)
  if (na !== null && nb !== null) return na - nb
  if (a === '' && b !== '') return 1
  if (b === '' && a !== '') return -1
  return a.localeCompare(b, 'ko')
}

/**
 * 보이는 행 목록을 만든다.
 *   1. 통합된 행(mergedInto)은 대상 행 안으로 들어간다.
 *   2. 필터를 건다(열마다 보이는 값 목록).
 *   3. 정렬이 있으면 그 열로 — 정렬 중에는 묶음·월별 머리행을 만들지 않는다(순서가 뜻을 잃으므로).
 *      정렬이 없으면 저장된 순서(ord_no → 인계일)대로, 별도 관리 묶음과 월별 머리행을 만든다.
 */
export function buildEntries(args: {
  rows: readonly PmSheetRow[]
  columns: readonly SheetColumn[]
  cells: CellMap
  sort: SortState
  filters: Filters
  overrides: Map<string, string>
  decimalsOf: (row: PmSheetRow, column: SheetColumn) => number | null | undefined
  /** 코드 → 이름. `DisplayContext.names` 주석 참고. */
  names: CodeText
  /** 작업 행의 자리 (freeRows.layoutPositions). 없으면 빈 줄 없이 받은 순서대로. */
  posOf?: Map<string, number>
  /** 글을 적은 빈 줄들. */
  freeRows?: readonly { pos: number; values: Record<string, string> }[]
  /** 맨 아래 덧붙일 빈 줄 수. */
  blankTail?: number
  /**
   * 자리 → 별도 관리 프로젝트 라벨과 역할 (labels.labelRoles). 예전의 '별도 관리 프로젝트(시작·끝)' 진행
   * 상태로 묶던 것을 대신한다 (팀장님 2026-11-30).
   */
  labelOf?: ReadonlyMap<string, { id: string; role: LabelRole }>
  /** 월별 머리행을 넣는 라벨들. */
  monthlyLabels?: ReadonlySet<string>
  /** 정렬하지 않는 행 — 구분선 아래 (팀장님 2026-12-02). 정렬 중에도 맨 아래에 자리 순서 그대로 둔다. */
  unsorted?: ReadonlySet<string>
}): Entry[] {
  const { rows, columns, cells, sort, filters, overrides, posOf } = args
  const ids = new Set(rows.map((r) => r.jobId))
  const mergedBy = new Map<string, PmSheetRow[]>()
  const visible: PmSheetRow[] = []
  for (const row of rows) {
    if (row.mergedInto && ids.has(row.mergedInto)) {
      const list = mergedBy.get(row.mergedInto) ?? []
      list.push(row)
      mergedBy.set(row.mergedInto, list)
    } else visible.push(row)
  }
  // 자리 순서로 (자리가 정해지지 않은 행은 뒤로 — 받은 순서 그대로).
  if (posOf) visible.sort((a, b) => (posOf.get(a.jobId) ?? Number.MAX_SAFE_INTEGER) - (posOf.get(b.jobId) ?? Number.MAX_SAFE_INTEGER))

  // 묶음은 라벨(자리)로 정해진다 — 정렬·필터와 상관없이.
  const labelOf = args.labelOf ?? new Map<string, { id: string; role: LabelRole }>()
  const groupInfo = new Map<string, { inGroup: boolean; role: 'start' | 'end' | null }>()
  for (const row of visible) {
    const l = labelOf.get(row.jobId)
    groupInfo.set(row.jobId, { inGroup: !!l, role: l?.role === 'start' ? 'start' : l?.role === 'end' ? 'end' : null })
  }

  const ctxOf = (row: PmSheetRow, rowNo: number): DisplayContext => ({
    columns,
    cells,
    merged: mergedBy.get(row.jobId) ?? [],
    inGroup: (groupInfo.get(row.jobId)?.inGroup ?? false) && groupInfo.get(row.jobId)?.role !== 'start',
    rowNo,
    overrides,
    names: args.names,
  })

  // 행ID = 저장된 순서의 번호. 정렬·필터해도 같은 행은 같은 번호 — 말로 가리킬 수 있게.
  // 임의 입력 행(업체명을 적은 빈 줄, 라벨의 추가·끝 행 제외)도 자리 순서대로 같은 번호 줄에 들어간다 (팀장님 2026-11-30).
  const rowNoOf = sheetRowNumbers(visible, posOf, args.freeRows ?? [], labelOf)

  const shownFor = (row: PmSheetRow, key: string): { raw: string; shown: string } => {
    const column = columns.find((c) => c.key === key)
    if (!column) return { raw: '', shown: '' }
    const v = cellValue(row, column, ctxOf(row, rowNoOf.get(row.jobId) ?? 0), args.decimalsOf(row, column))
    return { raw: v.raw, shown: v.shown }
  }

  const activeFilters = Object.entries(filters).filter(([, allowed]) => allowed.length > 0)
  let list = visible.filter((row) =>
    activeFilters.every(([key, allowed]) => {
      const s = shownFor(row, key).shown
      return allowed.includes(s === '' ? BLANK : s)
    }),
  )

  if (sort) {
    const fixed = args.unsorted
    const tail = fixed ? list.filter((r) => fixed.has(r.jobId)) : []
    list = [...(fixed ? list.filter((r) => !fixed.has(r.jobId)) : list)].sort((a, b) => {
      const va = shownFor(a, sort.key)
      const vb = shownFor(b, sort.key)
      // 날짜·숫자는 저장된 값으로, 글자는 보이는 글자로.
      const c = compareValues(isYmd(va.raw) || asNumber(va.raw) !== null ? va.raw : va.shown, isYmd(vb.raw) || asNumber(vb.raw) !== null ? vb.raw : vb.shown)
      return sort.dir === 'asc' ? c : -c
    })
    // 구분선 아래 행은 정렬하지 않고 그 아래에 자리 순서 그대로 (팀장님 2026-12-02).
    list.push(...tail)
  }

  const out: Entry[] = []
  let monthly = false
  let lastMonth = ''
  // 빈 줄은 정렬·필터가 없을 때만 보인다 — 자리 그대로의 시트.
  const withFree = Boolean(posOf) && !sort && activeFilters.length === 0
  const freeByPos = new Map((args.freeRows ?? []).map((f) => [f.pos, f.values]))
  let nextPos = 0
  const fillTo = (pos: number) => {
    for (; nextPos < pos; nextPos += 1) {
      const id = `f:${String(nextPos)}`
      const label = labelOf.get(id)
      const no = rowNoOf.get(id)
      // 별도관리 묶음 안의 임의 행도 인계일 칸의 날짜로 월별 머리행을 받는다 (팀장님 2026-12-03).
      if (monthly && label && label.role !== 'start' && label.role !== 'end') {
        const raw = (freeByPos.get(nextPos)?.handoverAt ?? '').trim()
        const parsed = raw ? parseSheetDate(raw, true) : null
        const month = parsed?.ok ? parsed.value.slice(0, 7) : ''
        if (month && month !== lastMonth) {
          lastMonth = month
          out.push({ kind: 'month', id: `m:${id}`, label: `${month.slice(2, 4)}년 ${Number(month.slice(5, 7))}월`, labelId: label.id })
        }
      }
      out.push({
        kind: 'free',
        id,
        pos: nextPos,
        values: freeByPos.get(nextPos) ?? {},
        ...(label ? { label } : {}),
        ...(no !== undefined ? { rowNo: no } : {}),
      })
      if (label?.role === 'start') {
        monthly = args.monthlyLabels?.has(label.id) ?? false
        lastMonth = ''
      } else if (label?.role === 'end') monthly = false
    }
  }
  for (const row of list) {
    if (withFree) {
      const pos = posOf!.get(row.jobId)
      if (pos !== undefined) {
        fillTo(pos)
        nextPos = pos + 1
      }
    }
    const info = groupInfo.get(row.jobId) ?? { inGroup: false, role: null }
    if (!sort) {
      if (info.role === 'start') {
        monthly = args.monthlyLabels?.has(labelOf.get(row.jobId)?.id ?? '') ?? false
        lastMonth = ''
      } else if (info.inGroup && info.role !== 'end' && monthly) {
        const ymd = isoToYmd(row.handoverAt)
        const month = ymd.slice(0, 7)
        if (month && month !== lastMonth) {
          lastMonth = month
          out.push({ kind: 'month', id: `m:${row.jobId}`, label: `${month.slice(2, 4)}년 ${Number(month.slice(5, 7))}월`, labelId: labelOf.get(row.jobId)?.id })
        }
      }
      if (info.role === 'end') monthly = false
    }
    out.push({
      kind: 'data',
      row,
      merged: mergedBy.get(row.jobId) ?? [],
      inGroup: info.inGroup,
      groupRole: info.role,
      rowNo: rowNoOf.get(row.jobId) ?? 0,
      ...(labelOf.get(row.jobId) ? { label: labelOf.get(row.jobId) } : {}),
    })
  }
  if (withFree) {
    const lastFree = Math.max(-1, ...freeByPos.keys())
    fillTo(Math.max(lastFree + 1, nextPos) + (args.blankTail ?? 0))
  }
  return out
}

/** 임의 입력 행 — 업체명이 적힌 빈 줄 (라벨의 추가·끝 행은 아니다 — 그쪽은 '12-01' 처럼 따로 붙는다). */
export function isEnteredFreeRow(values: Record<string, string>, role?: LabelRole): boolean {
  return (values.cusCodeName ?? '').trim() !== '' && role !== 'item' && role !== 'end'
}

/**
 * 행ID — 프로젝트 행과 임의 입력 행을 자리 순서대로 1, 2, 3… (팀장님 2026-11-30). 키는 작업 id 또는 'f:자리'.
 * 자리(posOf)를 모르면 프로젝트 행만 받은 순서대로.
 */
export function sheetRowNumbers(
  visible: readonly { jobId: string }[],
  posOf: ReadonlyMap<string, number> | undefined,
  freeRows: readonly { pos: number; values: Record<string, string> }[],
  labelOf: ReadonlyMap<string, { role: LabelRole }>,
): Map<string, number> {
  if (!posOf) return new Map(visible.map((r, i) => [r.jobId, i + 1]))
  const items: { key: string; at: number; tie: number }[] = visible.map((r, i) => ({
    key: r.jobId,
    at: posOf.get(r.jobId) ?? Number.MAX_SAFE_INTEGER,
    tie: i,
  }))
  for (const f of freeRows) {
    const key = `f:${String(f.pos)}`
    if (isEnteredFreeRow(f.values, labelOf.get(key)?.role)) items.push({ key, at: f.pos, tie: -1 })
  }
  items.sort((a, b) => a.at - b.at || a.tie - b.tie)
  return new Map(items.map((x, i) => [x.key, i + 1]))
}

/** 필터 팝업에 보일 값 목록(보이는 글자, 빈 칸은 `(빈 칸)`). */
export function distinctValues(
  rows: readonly PmSheetRow[],
  column: SheetColumn,
  columns: readonly SheetColumn[],
  cells: CellMap,
  overrides: Map<string, string>,
  names: CodeText,
): string[] {
  const set = new Set<string>()
  rows.forEach((row, i) => {
    const v = cellValue(row, column, { columns, cells, merged: [], inGroup: false, rowNo: i + 1, overrides, names }, null)
    set.add(v.shown === '' ? BLANK : v.shown)
  })
  return [...set].sort((a, b) => (a === BLANK ? 1 : b === BLANK ? -1 : compareValues(a, b)))
}

/** 행 통합 조건 — 같은 프로젝트, 같은 납기. 맞지 않으면 이유를 돌려준다. */
export function mergeProblem(rows: readonly PmSheetRow[]): string | null {
  // 팀장님 2026-11-25: 같은 프로젝트(업체도 같다)이고 납기가 같으면 통합. 경로 등은 대표(맨 위) 행의 값.
  if (rows.length < 2) return '통합할 행을 두 개 이상 골라 주세요.'
  const first = rows[0]!
  for (const row of rows.slice(1)) {
    if (row.projectId !== first.projectId) return '같은 프로젝트의 작업만 통합할 수 있습니다.'
    if ((row.jobEday ?? '') !== (first.jobEday ?? '') || (row.jobEdayTime ?? '') !== (first.jobEdayTime ?? '')) {
      return '납기가 다른 행이 있습니다. 납기가 같은 작업만 통합할 수 있습니다.'
    }
  }
  return null
}

/** 칸 꾸밈 맵에서 한 칸의 꾸밈. */
export const cellStyleOf = (cells: CellMap, jobId: string, colKey: string): PmStyle =>
  cells.get(cellKey(jobId, colKey))?.style ?? {}
