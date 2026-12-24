/**
 * IMC 업무 워크시트 — 엑셀 모양 한 장의 칸 배치 (팀장님 2026-12-08). 화면을 가져오지 않는다 — jest 가 그대로 시험한다.
 *
 * 팀장님이 쓰던 엑셀과 같은 배치 (기본 열 A~I + 중간 열 추가·행 추가·빈 셀 자유 입력·수식 지원):
 *
 *   1  제목 (프로젝트명, A~E) + [산출내역서 생성] (F) + '매출액 합계 (부가세 포함)' (G~H, 오른쪽 정렬) + 액수 (I, 오른쪽 정렬)
 *   2  프로젝트 코드 (A) · 기간 · 총괄PM (B~F) | 빈 셀 (G) | 진행 상태 (H) | 상태 (I)
 *   3  [프로젝트 수익 관리 현황 (A~E)]                         F 총 예산        G 값   H~I 빈 셀(완료/종료 시 I 아카이빙)
 *   4  대분류 | 소분류 | 액면 예산 | 실 예산 | 잔액              F 누적 사용 금액 G 값   H~I 빈 셀
 *   5… 세부작업 줄 (작업이 여럿이면 작업 이름 줄)                F 잔여 금액      G 값 (첫 줄, 이후 F~I 빈 셀)
 *      합계
 *      (빈 줄 — 모든 칸 자유 입력)
 *      [예산 사용내역 (A~I)]
 *      순번 | 소분류 | 지출일자 | 지출내역 | 지출금액 | 공제 분류 | 공제 후 금액 | TMS 등록 | 품의(PO 줄 [품의 기안]·완료 표시)
 *      사용내역 줄 (IMC PO + PO 없는 줄) · 빈 줄
 *      합계
 *
 * - 세부작업 자동 빈 줄(옛 11행)은 두지 않는다(팀장님 가) 선택) — 우클릭 '위에/아래에 행 넣기'로 추가한다.
 * - 중간에 추가된 열과 자유 행, 그리고 3~13행 등의 빈 셀은 모두 '프로젝트 미연동 자유 셀'로 취급해
 *   무엇이든(글·숫자·'=' 수식) 적고 imc_sheet_format.data.cells[key].v 에 저장한다.
 */
import type { ImcDeduct, ImcExtraRow, ImcSheetJob } from '../../apis/imcSheet.types'
import type { PmStyle } from '../../apis/pmsheet.types'
import { MICE_DEDUCT_KINDS, centsToText } from '../imc/imc'
import { asNumber, formatNumber } from '../pmsheet/sheetFormat'
import { decodeRowRefs, evaluateImcFormula, isFormula, type FormulaValue } from './imcFormula'
import { afterCents, poLocked, shownMoney, spendCents, summary, topRows, topTotals, type SpendRow } from './imcSheetCalc'

export const COLS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] as const
export type BaseColId = (typeof COLS)[number]
export type ColId = string
const BASE_SET = new Set<string>(COLS)
export const isBaseCol = (col: string): col is BaseColId => BASE_SET.has(col)

export const DEFAULT_WIDTH: Record<string, number> = { A: 110, B: 180, C: 110, D: 320, E: 120, F: 130, G: 120, H: 110, I: 90 }
export const EXTRA_COL_WIDTH = 110

/** 저장된 열 순서를 안전하게 정리한다 — 기본 열 A~I 가 빠지지 않게 보장. */
export function normalizeColOrder(colOrder?: readonly string[]): string[] {
  if (!colOrder || colOrder.length === 0) return [...COLS]
  const seen = new Set<string>()
  const out: string[] = []
  for (const c of colOrder) {
    if (!c || seen.has(c)) continue
    seen.add(c)
    out.push(c)
  }
  for (const b of COLS) {
    if (!seen.has(b)) out.push(b)
  }
  return out
}

/** 두 열 사이의 물리 칸 수 (중간에 추가된 열이 있으면 합친 칸이 자연스럽게 늘어난다). */
export function spanBetween(cols: readonly string[], start: string, end: string): number {
  const a = cols.indexOf(start)
  const b = cols.indexOf(end)
  if (a < 0 || b < a) return 1
  return b - a + 1
}

/** 사용내역 열 → 줄 값. */
export const SPEND_FIELD: Partial<Record<BaseColId, 'subtask' | 'day' | 'memo' | 'amount' | 'kind'>> = { B: 'subtask', C: 'day', D: 'memo', E: 'amount', F: 'kind' }
/** 세부작업 열 → 세부작업 값. */
export const TOP_FIELD: Partial<Record<BaseColId, 'major' | 'minor' | 'face' | 'real'>> = { A: 'major', B: 'minor', C: 'face', D: 'real' }

export const DEDUCT_BG: Record<ImcDeduct, string> = { vat: '#FFC8AA', wht: '#FFE5A0', etc: '#D9D2E9', none: '#E8EAED' }
export const deductLabel = (k: ImcDeduct) => MICE_DEDUCT_KINDS.find((d) => d.value === k)?.label ?? ''

const BAND: PmStyle = { bg: '#3F3F3F', fg: '#FFFFFF', bold: true, align: 'center' }
const HEAD: PmStyle = { bg: '#0070C0', fg: '#FFFFFF', bold: true, align: 'center' }
const SUM: PmStyle = { bg: '#F2F2F2', bold: true }
const NUM: PmStyle = { align: 'right' }
const CENTER: PmStyle = { align: 'center' }

export type RowKind =
  | 'title'
  | 'meta'
  | 'band1'
  | 'head1'
  | 'job'
  | 'top'
  | 'topEmpty'
  | 'tsum'
  | 'gap'
  | 'band2'
  | 'head2'
  | 'spendJob'
  | 'spend'
  | 'ssum'
  | 'extra'
  | 'est'
  /** MICE 시트 (2026-12-10) — 머리 정보 줄 · 작업 계산 칸 줄. */
  | 'info'
  | 'mcalc'
  /** MICE 산출내역서 세부작업 줄 (job_subtasks 와 이어짐). */
  | 'mtop'
  /** MICE 원가보고서 줄 (지출 소항목·합친 묶음·견적만 있는 내용). */
  | 'cost'
  | 'sign'

/** 산출내역서 시트(estimateGridModel.ts)의 사람이 고치는 칸 — 무엇을 고치는지. */
export type EstField = 'mid' | 'price' | 'qty' | 'unit' | 'qty2' | 'unit2' | 'note' | 'issued' | 'adminRate' | 'profitRate' | 'roundUnit' | 'budget'

export interface GridCellModel {
  text: string
  /** 고칠 때 입력란의 글 (없으면 text). 수식이면 '=' 원문. */
  raw?: string
  editable: boolean
  /** 프로젝트 미연동 자유 셀인가 (빈 셀 · 추가된 열 · 자유 행). */
  free?: boolean
  /** 기본 꾸밈 — 사용자가 고친 서식이 그 위에 덮인다. */
  base: PmStyle
  colspan?: number
  /** 이 칸의 할 일 (화면이 붙인다). */
  role?: 'subtask' | 'day' | 'kind' | 'register' | 'major' | 'minor' | 'code' | 'state' | 'archive' | 'estimate' | 'pay' | 'approval'
  /** 빨간 글씨 (못 읽은 날짜·금액, 마이너스 잔액, 수식 오류). */
  bad?: boolean
  /** 수식 오류 이유 (칸 툴팁으로 보인다). */
  formulaError?: string
  /** 마우스를 올리면 보이는 설명 (예: 소액부징수). */
  tip?: string
  /** 글자 뒤 작은 꼬리표 (예: '소액부징수'). */
  tag?: { text: string; title: string }
  /** 산출내역서 칸 — 고치면 산출내역서 값으로 간다. */
  est?: EstField
  /** 위·아래 칸과 합친 것처럼 (사이 가로선을 칸 색으로 덮는다). */
  joinTop?: boolean
  joinBottom?: boolean
  /**
   * 이어진 칸이지만 '=' 수식을 둘 수 있다 (MICE 산출내역서 세부작업 칸, 팀장님 2026-12-14) — 수식은 서식 칸 v 에 두고,
   * 계산한 값을 화면이 세부작업에 저장한다.
   */
  fx?: boolean
  /** 글자 안 줄바꿈을 그대로 (원가보고서 협력업체 여럿). */
  multiline?: boolean  /**
   * 엑셀 '선택 영역의 가운데로' (팀장님 2026-12-14, 작업 라벨 줄) — 칸을 합치지 않고, 이 칸부터 n 열 폭 가운데에 글자를 보인다.
   */
  across?: number
  /** 세로로 합친 것처럼 — 칸은 그대로 두고 이 칸부터 n 줄 높이 가운데에 글자를 보인다 (아래 칸은 joinTop). */
  down?: number
}

export interface GridRowModel {
  /** ReactGrid 행 id. */
  id: string
  kind: RowKind
  /** 서식 열쇠의 행 부분. */
  fmtRow: string
  cells: Record<ColId, GridCellModel>
  /** 세부작업 줄: 작업 id·그 작업 안 순서. */
  jobId?: string
  index?: number
  /** 사용내역 줄. */
  spend?: SpendRow
  /** 같은 대분류 묶음의 첫 줄·마지막 줄 — 안쪽 가로선을 지워 합친 것처럼 보인다. */
  groupFirst?: boolean
  groupLast?: boolean
  /** 산출내역서 줄 — est.lines 안 순서. */
  estIndex?: number
  /** 줄 높이 배수 (원가보고서 협력업체 여럿, 없으면 1). */
  lines?: number
  /** MICE 원가보고서 줄 (2026-12-14) — 지출 줄·아직 쓰지 않은 내용 줄·합친 묶음의 내용 줄 (costGridModel.ts). */
  costInfo?: {
    kind: 'spend' | 'content' | 'group'
    jobId: string
    major: string
    minor: string
    /** 지출 줄: 서식 행 열쇠 ('po:…'·'line:…'). */
    spendKey?: string
    /** 내용 줄: 산출내역서 내용 열쇠. */
    contentKey?: string
    groupId?: string
  }
}

export const money = (c: bigint | null) => (c === null ? '' : formatThousands(centsToText(c)))

/** '1234567.5' → '1,234,567.5' (소수는 0 이 아닐 때만). */
export function formatThousands(t: string): string {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(t.trim())
  if (!m) return t
  const int = m[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const frac = (m[3] ?? '').replace(/0+$/, '')
  return `${m[1]!}${int}${frac ? `.${frac}` : ''}`
}

/** 작업 라벨 줄 (팀장님 2026-12-14) — 칸은 합치지 않고 모든 열에 같은 음영, 글자는 모든 열의 가운데. */
export function labelRowCells(cols: readonly string[], text: string, base: PmStyle): Record<ColId, GridCellModel> {
  const out = Object.fromEntries(cols.map((c) => [c, { text: '', editable: false, base }])) as Record<ColId, GridCellModel>
  out[cols[0]!] = { text, editable: false, base: { ...base, align: 'center' }, across: cols.length }
  return out
}

export const makeEmpty = (cols: readonly string[], mayEdit: boolean): Record<ColId, GridCellModel> =>
  Object.fromEntries(cols.map((c) => [c, { text: '', editable: mayEdit, free: true, base: {} }])) as Record<ColId, GridCellModel>

export interface BuildInput {
  title: string
  /** 제목 아래 회색 줄 (팀장님 2026-12-08): 프로젝트 코드(누르면 그 프로젝트) · 기간 · 총괄PM, 오른쪽 진행 상태. */
  meta?: { code: string; rest: string; state: string; archiveActive?: boolean }
  /** 1행 오른쪽 — 작업 매출액 합계(부가세 포함). */
  salesText?: string
  /**
   * 작업별 라벨링 (팀장님 2026-12-09, 도구모음 토글) — 켜면 세부작업과 예산 사용내역 모두 작업마다 하늘색 '작업 ○○○'
   * 줄 아래로 묶는다. 끄면 제목 줄 없이 섞어서. 주지 않으면 작업이 둘 이상일 때 켠 것으로 본다.
   */
  jobLabels?: boolean
  jobs: readonly ImcSheetJob[]
  spend: readonly SpendRow[]
  /** 요약(누적 사용·잔여)에 쓰는 모든 줄 — 필터로 숨긴 줄도 센다. 없으면 spend. */
  allSpend?: readonly SpendRow[]
  viewIncl: boolean
  mayEdit: boolean
  readAmount: (t: string) => string | null
  readDay: (t: string) => string | null
  /** 열 순서 (중간에 추가된 열 포함). 없으면 기본 A~I. */
  colOrder?: readonly string[]
  /** 미연동 자유 행 목록. */
  extraRows?: readonly ImcExtraRow[]
  /** 미연동 자유 셀 값 맵 ('<fmtRow>:<colId>' → 원문/수식). */
  freeValues?: Readonly<Record<string, string | undefined>>
  /** 수식 TODAY/NOW 기준 시각 (테스트용). */
  now?: Date
  /** 지운 빈 줄 행 id (표 사이 빈 줄 'gap' 등, 팀장님 2026-12-09). */
  hiddenRows?: readonly string[]
}

/** 화면 줄 열쇠 → 서식 행 열쇠 (저장된 줄·PO 는 id 로). */
export const spendFmtRow = (r: SpendRow) => (r.po ? `po:${r.po.id}` : r.lineId ? `line:${r.lineId}` : r.key)

/** 칸 열쇠 — 서식(db/034) 저장 열쇠. */
export const fmtKey = (row: Pick<GridRowModel, 'fmtRow'>, col: ColId) => `${row.fmtRow}:${col}`

/** 자유 행을 기준 행(after) 바로 아래에 끼워 넣는다. */
function spliceExtraRows(base: GridRowModel[], extras: readonly ImcExtraRow[], cols: readonly string[], mayEdit: boolean): GridRowModel[] {
  if (extras.length === 0) return base
  const rows = [...base]
  for (const ex of extras) {
    const row: GridRowModel = { id: ex.id, kind: 'extra', fmtRow: ex.id, cells: makeEmpty(cols, mayEdit) }
    const at = rows.findIndex((r) => r.id === ex.after)
    if (at >= 0) rows.splice(at + 1, 0, row)
    else rows.push(row)
  }
  return rows
}

/** 병합(colspan)에 덮인 칸 집합을 구한다. */
function coveredCols(row: GridRowModel, cols: readonly string[]): Set<string> {
  const out = new Set<string>()
  let skip = 0
  for (const c of cols) {
    if (skip > 0) {
      out.add(c)
      skip--
      continue
    }
    const span = row.cells[c]?.colspan ?? 1
    if (span > 1) skip = span - 1
  }
  return out
}

/** 자유 셀에 저장된 값과 '=' 수식을 적용한다 (순환 참조 방지·메모이제이션). */
export function applyFreeValuesAndFormulas(
  rows: GridRowModel[],
  cols: readonly string[],
  freeValues: Readonly<Record<string, string | undefined>> | undefined,
  now: Date,
) {
  // 1) 자유 셀에 저장된 원문 채우기 — 행 ID 로 적힌 주소(⟦id⟧, 대시보드)는 지금 줄 번호로 되돌린다.
  if (freeValues) {
    const numOfId = new Map(rows.map((r, i) => [r.id, i + 1]))
    const decode = (v: string | undefined) => (v !== undefined && v.includes('⟦') ? decodeRowRefs(v, (id) => numOfId.get(id)) : v)
    for (const row of rows) {
      const covered = coveredCols(row, cols)
      for (const col of cols) {
        if (covered.has(col)) continue
        const cell = row.cells[col]
        if (!cell) continue
        const val = decode(freeValues[fmtKey(row, col)])
        if (cell.fx && !cell.free) {
          if (val !== undefined && isFormula(val)) cell.raw = val
          continue
        }
        if (!cell.free) continue
        if (val !== undefined && val !== '') {
          cell.text = val
          cell.raw = val
        }
      }
    }
  }

  // 2) [열 이름] → colId 맵 (위쪽 표 head1, 아래쪽 표 head2)
  const head1Idx = rows.findIndex((r) => r.kind === 'head1')
  const head2Idx = rows.findIndex((r) => r.kind === 'head2')
  const mapHeaders = (idx: number): Map<string, string> => {
    const m = new Map<string, string>()
    if (idx < 0) return m
    const r = rows[idx]!
    for (const c of cols) {
      const label = r.cells[c]?.text.trim()
      if (label && !m.has(label)) m.set(label, c)
    }
    return m
  }
  const topHeaders = mapHeaders(head1Idx)
  const botHeaders = mapHeaders(head2Idx)
  const coveredByRow = rows.map((r) => coveredCols(r, cols))

  // 3) 수식 계산 (지연 평가 + 캐시 + 순환 참조 체크)
  type EvalState = { ok: true; value: FormulaValue } | { ok: false; reason: string }
  const cache = new Map<string, EvalState>()
  const visiting = new Set<string>()

  const cellValueAt = (colIdx: number, rowIdx: number): FormulaValue => {
    if (rowIdx < 0 || rowIdx >= rows.length || colIdx < 0 || colIdx >= cols.length) return ''
    const row = rows[rowIdx]!
    const col = cols[colIdx]!
    if (coveredByRow[rowIdx]!.has(col)) return ''
    const cell = row.cells[col]
    if (!cell) return ''
    const raw = cell.raw ?? cell.text
    if ((cell.free || cell.fx) && isFormula(raw)) {
      const res = evalCell(rowIdx, colIdx, raw)
      if (!res.ok) throw new Error(res.reason)
      return res.value
    }
    const text = cell.text
    const n = asNumber(text)
    return n !== null ? n : text
  }

  const evalCell = (rowIdx: number, colIdx: number, expr: string): EvalState => {
    const key = `${String(rowIdx)}:${String(colIdx)}`
    const cached = cache.get(key)
    if (cached) return cached
    if (visiting.has(key)) return { ok: false, reason: '순환 참조입니다.' }
    visiting.add(key)
    const primaryHeaders = head2Idx >= 0 && rowIdx >= head2Idx ? botHeaders : topHeaders
    const secondaryHeaders = primaryHeaders === botHeaders ? topHeaders : botHeaders
    const res = evaluateImcFormula(
      expr,
      {
        cell: (c, r) => cellValueAt(c, r),
        named: (name) => {
          const targetCol = primaryHeaders.get(name) ?? secondaryHeaders.get(name)
          if (!targetCol) throw new Error(`열 [${name}] 을(를) 찾을 수 없습니다.`)
          const cIdx = cols.indexOf(targetCol)
          if (cIdx < 0) throw new Error(`열 [${name}] 을(를) 찾을 수 없습니다.`)
          return cellValueAt(cIdx, rowIdx)
        },
      },
      now,
    )
    visiting.delete(key)
    cache.set(key, res)
    return res
  }

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!
    for (let c = 0; c < cols.length; c++) {
      const col = cols[c]!
      if (coveredByRow[r]!.has(col)) continue
      const cell = row.cells[col]
      if (!cell || !(cell.free || cell.fx)) continue
      const raw = cell.raw ?? cell.text
      if (!isFormula(raw)) continue
      const res = evalCell(r, c, raw)
      if (res.ok) {
        if (typeof res.value === 'number') {
          cell.text = formatNumber(res.value, null)
          if (!cell.base.align) cell.base = { ...cell.base, align: 'right' }
        } else if (typeof res.value === 'boolean') {
          cell.text = res.value ? 'TRUE' : 'FALSE'
        } else {
          cell.text = res.value
        }
        cell.raw = raw
      } else {
        cell.text = '#오류'
        cell.raw = raw
        cell.bad = true
        cell.formulaError = res.reason
      }
    }
  }
}

export function buildGrid(input: BuildInput): GridRowModel[] {
  const { jobs, spend, viewIncl, mayEdit } = input
  const cols = normalizeColOrder(input.colOrder)
  const empty = () => makeEmpty(cols, mayEdit)
  const rows: GridRowModel[] = []
  const sum = summary(jobs, input.allSpend ?? spend)
  const basis = viewIncl ? '부·포' : '공급가'

  const title = empty()
  if (input.salesText !== undefined) {
    title.A = { text: input.title, editable: false, base: { bold: true, size: 18, align: 'center' }, colspan: spanBetween(cols, 'A', 'E') }
    // F1 — [산출내역서 생성] 단추 (팀장님 2026-12-09)
    title.F = { text: '', editable: false, base: { align: 'center' }, role: 'estimate' }
    // 글은 H1 오른쪽 정렬로 G 까지 넘쳐 보이게(G~H 병합), 액수는 I1 오른쪽 정렬 (팀장님 2026-12-09).
    title.G = { text: '매출액 합계 (부가세 포함)', editable: false, base: { bold: true, align: 'right' }, colspan: spanBetween(cols, 'G', 'H') }
    title.I = { text: input.salesText, editable: false, base: { bold: true, align: 'right' } }
  } else {
    title.A = { text: input.title, editable: false, base: { bold: true, size: 18, align: 'center' }, colspan: spanBetween(cols, 'A', 'I') }
  }
  rows.push({ id: 'title', kind: 'title', fmtRow: 'title', cells: title })

  if (input.meta) {
    const GRAY: PmStyle = { fg: '#7F7F7F', size: 11 }
    const meta = empty()
    meta.A = { text: input.meta.code, editable: false, base: { ...GRAY, align: 'center' }, role: 'code' }
    meta.B = { text: input.meta.rest, editable: false, base: GRAY, colspan: spanBetween(cols, 'B', 'F') }
    // H2 '진행 상태', I2 상태 값(▾ 로 고르기) — 팀장님 2026-12-08
    meta.H = { text: '진행 상태', editable: false, base: { bold: true, align: 'right' } }
    meta.I = { text: input.meta.state, editable: false, base: { align: 'center' }, role: 'state' }
    rows.push({ id: 'meta', kind: 'meta', fmtRow: 'meta', cells: meta })
  }

  const band1 = empty()
  band1.A = { text: `프로젝트 수익 관리 현황 (${basis})`, editable: false, base: BAND, colspan: spanBetween(cols, 'A', 'E') }
  band1.F = { text: '총 예산 (부·포)', editable: false, base: BAND }
  band1.G = { text: money(sum.budget), editable: false, base: { ...NUM, bold: true } }
  // I3 — 완료면 [아카이빙], 종료면 [아카이빙 풀기] 단추 자리; 그 외 상태면 빈 셀로 자유 입력 가능
  if (input.meta) {
    const active = input.meta.archiveActive === true
    band1.I = { text: '', editable: !active && mayEdit, free: !active, base: active ? { align: 'center' } : {}, role: 'archive' }
  }
  rows.push({ id: 'band1', kind: 'band1', fmtRow: 'band1', cells: band1 })

  const head1 = empty()
  const idxE = cols.indexOf('E')
  for (let i = 0; i < cols.length; i++) {
    const c = cols[i]!
    if (!isBaseCol(c) && i < idxE) head1[c] = { text: '', editable: mayEdit, free: true, base: HEAD }
  }
  ;(['대분류', '소분류', '액면 예산', '실 예산', '잔액'] as const).forEach((t, i) => {
    head1[COLS[i]!] = { text: t, editable: false, base: HEAD }
  })
  head1.F = { text: '누적 사용 금액', editable: false, base: BAND }
  head1.G = { text: money(sum.used), editable: false, base: { ...NUM, bold: true } }
  rows.push({ id: 'head1', kind: 'head1', fmtRow: 'head1', cells: head1 })

  // 세부작업: 편집 중 우클릭으로 추가한 빈 줄은 그대로 보인다(keepBlank = mayEdit). 자동 빈 줄(topNew)은 두지 않는다(팀장님 가).
  const top = topRows(jobs, viewIncl, mayEdit)
  let firstBody = true
  const withLeft = (cells: Record<ColId, GridCellModel>) => {
    if (!firstBody) return
    firstBody = false
    cells.F = { text: '잔여 금액', editable: false, base: BAND }
    cells.G = { text: money(sum.left), editable: false, base: { ...NUM, bold: true }, bad: sum.left < 0n }
  }
  const labels = input.jobLabels ?? jobs.length > 1
  for (const j of jobs) {
    if (labels) {
      const c = empty()
      c.A = { text: `${j.jobName || j.jobCode || ''}`, editable: false, base: { bold: true, bg: '#A6C9EB' }, colspan: spanBetween(cols, 'A', 'E') }
      withLeft(c)
      rows.push({ id: `job:${j.id}`, kind: 'job', fmtRow: `job:${j.id}`, cells: c, jobId: j.id })
    }
    const mine = top.filter((r) => r.jobId === j.id)
    for (const r of mine) {
      const index = Number(r.key.split(':')[1])
      const s = j.subtasks[index]!
      const c = empty()
      c.A = { text: r.majorLabel ? r.major : '', raw: s.major, editable: mayEdit, base: CENTER, role: 'major' }
      c.B = { text: r.minor, raw: s.minor, editable: mayEdit, base: {}, role: 'minor' }
      c.C = { text: money(r.face), editable: mayEdit, base: NUM }
      c.D = { text: money(r.real), editable: mayEdit, base: NUM }
      c.E = { text: money(r.rest), editable: false, base: NUM, bad: r.rest !== null && r.rest < 0n }
      withLeft(c)
      // 같은 대분류는 합친 것처럼 — 안쪽 가로선을 지운다 (진짜로 합치지 않는다).
      rows.push({ id: `t:${j.id}:${String(index)}`, kind: 'top', fmtRow: `t:${j.id}:${String(index)}`, cells: c, jobId: j.id, index, groupFirst: r.groupFirst, groupLast: r.groupLast })
    }
  }
  if (jobs.length === 0) {
    const c = empty()
    c.A = { text: '작업이 없습니다 — 프로젝트에 IMC 작업을 등록하면 세부작업을 적을 수 있습니다.', editable: false, base: { fg: '#7F7F7F' }, colspan: spanBetween(cols, 'A', 'E') }
    withLeft(c)
    rows.push({ id: 'tempty', kind: 'topEmpty', fmtRow: 'tempty', cells: c })
  }
  const tt = topTotals(top)
  const tsum = empty()
  tsum.A = { text: `합계 (${basis})`, editable: false, base: { ...SUM, align: 'center' }, colspan: spanBetween(cols, 'A', 'B') }
  tsum.C = { text: money(tt.face), editable: false, base: { ...SUM, ...NUM } }
  tsum.D = { text: money(tt.real), editable: false, base: { ...SUM, ...NUM } }
  tsum.E = { text: money(tt.rest), editable: false, base: { ...SUM, ...NUM }, bad: tt.rest < 0n }
  // B~E 사이 추가된 열은 합계 배경색을 맞추되 자유 입력 가능
  for (let i = cols.indexOf('C'); i < idxE; i++) {
    const c = cols[i]!
    if (!isBaseCol(c)) tsum[c] = { text: '', editable: mayEdit, free: true, base: SUM }
  }
  withLeft(tsum)
  rows.push({ id: 'tsum', kind: 'tsum', fmtRow: 'tsum', cells: tsum })

  rows.push({ id: 'gap', kind: 'gap', fmtRow: 'gap', cells: empty() })

  const band2 = empty()
  band2.A = { text: '예산 사용내역', editable: false, base: BAND, colspan: spanBetween(cols, 'A', 'I') }
  rows.push({ id: 'band2', kind: 'band2', fmtRow: 'band2', cells: band2 })

  const head2 = empty()
  for (const c of cols) {
    if (!isBaseCol(c)) head2[c] = { text: '', editable: mayEdit, free: true, base: HEAD }
  }
  ;(['순번', '소분류', '지출일자', '지출내역', '지출금액', '공제 분류', '공제 후 금액', 'TMS 등록', '품의'] as const).forEach((t, i) => {
    head2[COLS[i]!] = { text: t, editable: false, base: HEAD }
  })
  rows.push({ id: 'head2', kind: 'head2', fmtRow: 'head2', cells: head2 })

  let seq = 0
  let spendTotal = 0n
  let afterTotal = 0n
  const pushSpend = (r: SpendRow) => {
    const c = empty()
    const blank = !r.po && !r.subtask.trim() && !r.day.trim() && !r.memo.trim() && !r.amount.trim()
    // PO 와 연결된 줄도 미승인이면 바로 고친다 — 고치면 그 PO 가 수정된다 (팀장님 2026-12-08).
    const live = mayEdit && (!r.po || !poLocked(r.po))
    const amt = spendCents(r)
    const after = afterCents(r)
    spendTotal += amt ?? 0n
    afterTotal += after ?? 0n
    if (!blank) seq += 1
    c.A = { text: blank ? '' : String(seq), editable: false, base: CENTER }
    c.B = { text: r.subtask, editable: live, base: {}, role: 'subtask' }
    const dayIso = r.day.trim() ? input.readDay(r.day) : null
    c.C = { text: r.day, editable: live, base: CENTER, role: 'day', bad: !!r.day.trim() && !(r.iso && r.day) && !dayIso }
    c.D = { text: r.memo, editable: live, base: {} }
    const amountOk = !r.amount.trim() || input.readAmount(r.amount) !== null
    c.E = { text: amt !== null ? money(amt) : r.amount, raw: r.amount, editable: live, base: NUM, bad: !amountOk }
    // 3.3% 인데 소득세가 1,000원 미만이라 떼지 않은 줄 = 소액부징수 (팀장님 2026-12-09 — 칸에 표시, 마우스를 올리면 설명).
    const exempt = !blank && r.kind === 'wht' && amt !== null && amt > 0n && after === amt
    c.F = {
      // 꼬리표가 붙으면 '3.3%' 만 — 좁은 칸에서 '3.3% 공제' 가 '3.3%…' 로 잘렸다 (2026-12-09 브라우저 점검). 고칠 때는 '3.3% 공제'.
      text: blank ? '' : exempt ? '3.3%' : deductLabel(r.kind),
      raw: blank ? '' : deductLabel(r.kind),
      editable: live,
      base: { ...CENTER, ...(blank ? {} : { bg: DEDUCT_BG[r.kind] }) },
      role: 'kind',
      ...(exempt ? { tag: { text: '소액부징수', title: '소액부징수 — 소득세가 1,000원 미만이면 소득세(지방소득세 포함)를 공제하지 않습니다' } } : {}),
    }
    c.G = { text: blank ? '' : money(after), editable: false, base: NUM }
    c.H = { text: '', editable: false, base: CENTER, role: blank && !mayEdit ? undefined : 'register' }
    // I열 품의 (팀장님 2026-12-14 — 예전 PO 상태): PO 줄은 [품의 기안] / '✓ 품의 완료' 단추(MICE M열과 같음), 시트 줄은 빈칸.
    c.I = { text: r.po ? (r.ext?.approval ?? '') : '', editable: false, base: CENTER, ...(r.po ? { role: 'approval' as const } : {}) }
    rows.push({ id: `s:${r.key}`, kind: 'spend', fmtRow: spendFmtRow(r), cells: c, spend: r })
  }
  if (labels && jobs.length > 0) {
    // 작업마다 하늘색 제목 줄 + 그 작업의 지출 줄 (보이는 순서 그대로). 어느 작업에도 없는 줄은 '작업 미지정' 아래.
    const known = new Set(jobs.map((j) => j.id))
    const groups: { id: string; title: string }[] = jobs.map((j) => ({ id: j.id, title: `${j.jobName || j.jobCode || ''}` }))
    if (spend.some((r) => !known.has(r.jobId))) groups.push({ id: '', title: '작업 미지정' })
    for (const g of groups) {
      const head = empty()
      head.A = { text: g.title, editable: false, base: { bold: true, bg: '#A6C9EB' }, colspan: spanBetween(cols, 'A', 'I') }
      rows.push({ id: `sj:${g.id}`, kind: 'spendJob', fmtRow: `sj:${g.id}`, cells: head, ...(g.id ? { jobId: g.id } : {}) })
      for (const r of spend) if (g.id ? r.jobId === g.id : !known.has(r.jobId)) pushSpend(r)
    }
  } else {
    for (const r of spend) pushSpend(r)
  }
  const ssum = empty()
  ssum.A = { text: '합계', editable: false, base: { ...SUM, align: 'center' }, colspan: spanBetween(cols, 'A', 'D') }
  ssum.E = { text: money(spendTotal), editable: false, base: { ...SUM, ...NUM } }
  ssum.F = { text: '', editable: mayEdit, free: true, base: SUM }
  ssum.G = { text: money(afterTotal), editable: false, base: { ...SUM, ...NUM } }
  ssum.H = { text: '', editable: mayEdit, free: true, base: SUM }
  ssum.I = { text: '', editable: mayEdit, free: true, base: SUM }
  for (const c of cols) {
    if (!isBaseCol(c)) ssum[c] = { text: '', editable: mayEdit, free: true, base: SUM }
  }
  rows.push({ id: 'ssum', kind: 'ssum', fmtRow: 'ssum', cells: ssum })

  const hidden = new Set(input.hiddenRows ?? [])
  const all = spliceExtraRows(rows, input.extraRows ?? [], cols, mayEdit).filter((r) => !hidden.has(r.id))
  applyFreeValuesAndFormulas(all, cols, input.freeValues, input.now ?? new Date())
  return all
}

/** 사용자가 고친 금액 글 → 세부작업 값 (보기 기준이 부·포면 부·포로 저장). */
export function topAmountPatch(text: string, viewIncl: boolean, read: (t: string) => string | null, which: 'face' | 'real'): Record<string, unknown> | null {
  const t = text.trim()
  if (!t) return { [which]: null, [`${which}VatIncl`]: viewIncl }
  const v = read(t)
  if (v === null) return null
  return { [which]: v.replace(/,/g, ''), [`${which}VatIncl`]: viewIncl }
}

/** 보기 기준으로 다시 보인 값이 같으면 저장할 필요가 없다 (공급가 ↔ 부·포 환산 반올림 차이 방지). */
export const sameShown = (a: string | null, aIncl: boolean, b: string | null, bIncl: boolean, viewIncl: boolean) =>
  shownMoney(a, aIncl, viewIncl) === shownMoney(b, bIncl, viewIncl)
