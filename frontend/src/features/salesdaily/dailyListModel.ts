/**
 * 영업 업무 워크시트 > 데일리리스트 (팀장님 2026-12-15) — 칸 배치·값 다듬기. 화면을 가져오지 않는다 (jest 가 그대로 시험).
 *
 * 열 A~O: 의뢰일 | 회신일자 | 문의구분 | 업체명 | 담당자 | 연락처 | 메일주소 | 언어 | 업무 | 견적금액 | 예상원가 | 수익율 | 진행상태 | 상담내용 | 특이사항
 * - 1행 머리글, 아래는 적는 줄 'd1'… (적은 마지막 줄 + 20, 적어도 50줄).
 * - 의뢰일·회신일자: 어떤 날짜 모양이든 읽어 'yyyy. mm. dd(요)' 로. 새 줄에 처음 적으면 의뢰일 = 오늘.
 * - 업체명: 고객사 이름 회색 자동완성(Tab). 고객사 이름과 같으면 숨은 열쇠 '<줄>:_cid' 에 고객사 id (담당자 고르기에 씀).
 * - 견적금액·예상원가: 원화 공급가액, 세 자리 쉼표. 수익율 = (견적-원가)/견적×100, 소수 첫째 자리 + '%'.
 * - 언어: 숨은 열쇠 '<줄>:_src'(출발어 코드)·'<줄>:_tgt'(도착어 코드 쉼표) + 보이는 글.
 */
import type { PmStyle } from '../../apis/pmsheet.types'
import { applyFreeValuesAndFormulas, formatThousands, makeEmpty, type GridRowModel } from '../imcsheet/imcGridModel'
import type { DashCellModel, DashRowModel, DashSheetSpec } from '../imcdash/imcDashModel'
import { normalizeDay } from '../payment/settlePaste'

export const DAILY_COLS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O'] as const
export const DAILY_LABELS = ['의뢰일', '회신일자', '문의구분', '업체명', '담당자', '연락처', '메일주소', '언어', '업무', '견적금액', '예상원가', '수익율', '진행상태', '상담내용', '특이사항'] as const
export const DAILY_WIDTH: Record<string, number> = { A: 110, B: 110, C: 110, D: 170, E: 90, F: 120, G: 180, H: 170, I: 140, J: 100, K: 100, L: 70, M: 110, N: 260, O: 200 }
export const INQUIRY_KINDS = ['기존(메일)', '기존(유선)', '기존(홈페이지)', '신규(메신저)', '신규(메일)', '신규(유선)', '신규(홈페이지)']
export const DAILY_STATES = ['미착수(견적)', '미착수(기타)', '미착수(일정)', '착수']
const BASE_SET = new Set<string>(DAILY_COLS)
export const isDailyBaseCol = (c: string) => BASE_SET.has(c)
/** 적는 줄 수 — 적은 마지막 줄 + 20, 적어도 50. */
export const DAILY_MIN_ROWS = 50
const HEAD: PmStyle = { bg: '#F2F2F2', bold: true, align: 'center' }
const CENTER: PmStyle = { align: 'center' }
const NUM: PmStyle = { align: 'right' }
const DATE_COLS = new Set(['A', 'B'])
const MONEY_COLS = new Set(['J', 'K'])

export function normalizeDailyCols(order?: readonly string[]): string[] {
  const list = (order ?? []).filter((c, i, a) => a.indexOf(c) === i)
  const missing = DAILY_COLS.filter((c) => !list.includes(c))
  return [...list, ...missing]
}

/** 'YYYY-MM-DD' → 'yyyy. mm. dd(요)'. */
export function dailyDayLabel(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return iso
  const wd = '일월화수목금토'[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()]!
  return `${m[1]!}. ${m[2]!}. ${m[3]!}(${wd})`
}
/** 오늘(서울) 'YYYY-MM-DD'. */
export const seoulToday = (now: Date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(now)

/** 숫자 글 → 정수/소수 (쉼표·원·공백 무시), 못 읽으면 null. */
export function readAmount(text: string | undefined): number | null {
  const t = (text ?? '').replace(/[,\s원₩]/g, '')
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null
  return Number(t)
}
/** 수익율 — (견적-원가)/견적×100, 소수 첫째 자리 + '%'. 견적이 없거나 0, 원가가 없으면 빈 글. */
export function profitRate(quote: string | undefined, cost: string | undefined): string {
  const q = readAmount(quote)
  const c = readAmount(cost)
  if (q === null || c === null || q === 0) return ''
  const r = Math.round(((q - c) / q) * 1000) / 10
  return `${r.toFixed(1)}%`
}

export const isExisting = (kind: string | undefined) => (kind ?? '').startsWith('기존')
/** 줄 id → 숨은 열쇠. */
export const cidKey = (rowId: string) => `${rowId}:_cid`
export const srcKey = (rowId: string) => `${rowId}:_src`
export const tgtKey = (rowId: string) => `${rowId}:_tgt`

export interface DailyCustomer {
  id: string
  name: string
}

export function buildDailyGrid(input: {
  mayEdit: boolean
  colOrder?: readonly string[]
  extraRows?: readonly { id: string; after: string }[]
  hiddenRows?: readonly string[]
  values?: Readonly<Record<string, string | undefined>>
  customers: readonly DailyCustomer[]
  now?: Date
}): DashRowModel[] {
  const cols = normalizeDailyCols(input.colOrder)
  const { mayEdit } = input
  const values = input.values ?? {}
  const empty = () => makeEmpty(cols, mayEdit) as Record<string, DashCellModel>
  const rows: DashRowModel[] = []

  const head = empty()
  DAILY_COLS.forEach((c, i) => (head[c] = { text: DAILY_LABELS[i]!, editable: false, base: HEAD }))
  for (const c of cols) if (!isDailyBaseCol(c)) head[c] = { text: '', editable: mayEdit, free: true, base: HEAD }
  rows.push({ id: 'h', kind: 'head', fmtRow: 'h', cells: head })

  let last = 0
  for (const k of Object.keys(values)) {
    const m = /^d(\d+):/.exec(k)
    if (m && values[k]) last = Math.max(last, Number(m[1]))
  }
  const count = Math.max(DAILY_MIN_ROWS, last + 20)
  const names = input.customers.map((c) => c.name)
  const lineCells = () => {
    const c = empty()
    c.A!.base = CENTER
    c.B!.base = CENTER
    c.C = { ...c.C!, base: CENTER, choices: INQUIRY_KINDS }
    c.D = { ...c.D!, complete: names }
    c.H = { ...c.H!, button: { action: 'lang', label: '입력' } }
    c.J!.base = NUM
    c.K!.base = NUM
    c.L = { text: '', editable: false, base: { ...NUM, bg: '#F8F9FA' } }
    c.M = { ...c.M!, base: CENTER, choices: DAILY_STATES }
    c.N!.base = { wrap: 'wrap' }
    return c
  }
  for (let i = 1; i <= count; i++) rows.push({ id: `d${String(i)}`, kind: 'line', fmtRow: `d${String(i)}`, cells: lineCells() })
  for (const ex of input.extraRows ?? []) {
    const row: DashRowModel = { id: ex.id, kind: 'line', fmtRow: ex.id, cells: lineCells() }
    const at = rows.findIndex((r) => r.id === ex.after)
    if (at >= 0) rows.splice(at + 1, 0, row)
    else rows.push(row)
  }
  const hidden = new Set(input.hiddenRows ?? [])
  const shown = rows.filter((r) => !hidden.has(r.id))
  applyFreeValuesAndFormulas(shown as unknown as GridRowModel[], cols, values, input.now ?? new Date())

  for (const r of shown) {
    if (r.kind !== 'line') continue
    const cells = r.cells
    for (const c of MONEY_COLS) {
      const cell = cells[c]
      if (cell && cell.text && !cell.text.startsWith('=') && readAmount(cell.text) !== null) cell.text = formatThousands(cell.text.replace(/[,\s원₩]/g, ''))
    }
    cells.L!.text = profitRate(cells.J?.text, cells.K?.text)
    for (const c of DATE_COLS) {
      const cell = cells[c]
      if (cell?.text && !normalizeDay(cell.text, 2000)) cell.bad = true
    }
    // 기존 고객사면 업체명은 한 번 누르면 고객사 찾기, 담당자는 그 고객사 담당자 목록 (팀장님 2026-12-15).
    if (isExisting(cells.C?.text)) {
      cells.D = { ...cells.D!, quick: 'customer' }
      if (values[cidKey(r.id)]) cells.E = { ...cells.E!, quick: 'contact' }
    }
  }
  return shown
}

type Edit = { rowId: string; col: string; text: string }

/** 고친 값 다듬기 — 날짜 모양·금액 쉼표 빼기·의뢰일 자동·업체명 ↔ 고객사 id. */
export function fixDailyEdits(edits: Edit[], values: Readonly<Record<string, string>>, customers: readonly DailyCustomer[], now: Date = new Date()): { edits: Edit[]; keys: Record<string, string> } {
  const today = seoulToday(now)
  const year = Number(today.slice(0, 4))
  const keys: Record<string, string> = {}
  const byName = new Map(customers.map((c) => [c.name.trim(), c.id]))
  const out: Edit[] = []
  const touched = new Set<string>()
  for (const e of edits) {
    let text = e.text
    if (!e.rowId.startsWith('h')) {
      if (DATE_COLS.has(e.col) && text.trim()) {
        const iso = normalizeDay(text, year)
        if (iso) text = dailyDayLabel(iso)
      }
      if (MONEY_COLS.has(e.col) && readAmount(text) !== null) text = text.replace(/[,\s원₩]/g, '')
      if (e.col === 'D') keys[cidKey(e.rowId)] = byName.get(text.trim()) ?? ''
      if (text.trim()) touched.add(e.rowId)
    }
    out.push({ ...e, text })
  }
  // 새 줄에 처음 적으면 의뢰일 = 오늘 (팀장님 2026-12-15).
  for (const rowId of touched) {
    const hasA = !!values[`${rowId}:A`] || out.some((e) => e.rowId === rowId && e.col === 'A')
    const filled = Object.keys(values).some((k) => k.startsWith(`${rowId}:`) && !k.includes(':_') && values[k])
    if (!hasA && !filled) out.push({ rowId, col: 'A', text: dailyDayLabel(today) })
  }
  return { edits: out, keys }
}

export function dailyListSpec(data: { owner: string; ownerName: string; customers: readonly DailyCustomer[] }): DashSheetSpec {
  return {
    id: 'salesDaily',
    apiBase: '/api/v0/sales-daily',
    queryKey: ['sales-daily'],
    xlsxTitle: '데일리리스트',
    teamLabel: data.ownerName || '데일리리스트',
    xlsxSheetName: '데일리리스트',
    defaultFreezeCols: 4,
    defaultFreezeRows: 1,
    width: DAILY_WIDTH,
    isBaseCol: isDailyBaseCol,
    normalizeCols: normalizeDailyCols,
    build: (o) => buildDailyGrid({ ...o, customers: data.customers }),
    fixEdits: (edits, values) => fixDailyEdits(edits, values, data.customers),
  }
}
