/**
 * IMC 업무 워크시트 — 엑셀 모양 한 장의 칸 배치 (팀장님 2026-12-08). 화면을 가져오지 않는다 — jest 가 그대로 시험한다.
 *
 * 팀장님이 쓰던 엑셀과 같은 배치 (열 A~I):
 *
 *   1  제목 (프로젝트명, A~I 합침)
 *   2  [프로젝트 수익 관리 현황 (A~E)]                         F 총 예산        G 값
 *   3  대분류 | 소분류 | 액면 예산 | 실 예산 | 잔액              F 누적 사용 금액 G 값
 *   4… 세부작업 줄 (작업이 여럿이면 작업 이름 줄)                F 잔여 금액      G 값 (첫 줄)
 *      합계
 *      (빈 줄)
 *      [예산 사용내역 (A~I)]
 *      순번 | 소분류 | 지출일자 | 지출내역 | 지출금액 | 공제 분류 | 공제 후 금액 | TMS 등록 | 상태
 *      사용내역 줄 (IMC PO + PO 없는 줄) · 빈 줄
 *      합계
 *
 * 칸마다 '서식 열쇠'(fmtKey)가 있다 — 서식(db/034)은 이 열쇠로 저장된다. 행 열쇠는 내용에 묶인다:
 * 세부작업 줄 = 작업·순서, 사용내역 줄 = 줄 id / PO id (아직 저장 안 된 줄은 화면 열쇠 — 저장되기 전 서식은 남지 않는다).
 */
import type { ImcDeduct, ImcSheetJob } from '../../apis/imcSheet.types'
import type { PmStyle } from '../../apis/pmsheet.types'
import { DEDUCT_KINDS, centsToText } from '../imc/imc'
import { afterCents, poLocked, poStatus, shownMoney, spendCents, summary, topRows, topTotals, type SpendRow } from './imcSheetCalc'

export const COLS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] as const
export type ColId = (typeof COLS)[number]
export const DEFAULT_WIDTH: Record<ColId, number> = { A: 110, B: 180, C: 110, D: 320, E: 120, F: 130, G: 120, H: 110, I: 90 }

/** 사용내역 열 → 줄 값. */
export const SPEND_FIELD: Partial<Record<ColId, 'subtask' | 'day' | 'memo' | 'amount' | 'kind'>> = { B: 'subtask', C: 'day', D: 'memo', E: 'amount', F: 'kind' }
/** 세부작업 열 → 세부작업 값. */
export const TOP_FIELD: Partial<Record<ColId, 'major' | 'minor' | 'face' | 'real'>> = { A: 'major', B: 'minor', C: 'face', D: 'real' }

export const DEDUCT_BG: Record<ImcDeduct, string> = { vat: '#FFC8AA', wht: '#FFE5A0', none: '#E8EAED' }
export const deductLabel = (k: ImcDeduct) => DEDUCT_KINDS.find((d) => d.value === k)?.label ?? ''

const BAND: PmStyle = { bg: '#3F3F3F', fg: '#FFFFFF', bold: true, align: 'center' }
const HEAD: PmStyle = { bg: '#0070C0', fg: '#FFFFFF', bold: true, align: 'center' }
const SUM: PmStyle = { bg: '#F2F2F2', bold: true }
const NUM: PmStyle = { align: 'right' }
const CENTER: PmStyle = { align: 'center' }

export type RowKind = 'title' | 'meta' | 'band1' | 'head1' | 'job' | 'top' | 'topNew' | 'topEmpty' | 'tsum' | 'gap' | 'band2' | 'head2' | 'spend' | 'ssum'

export interface GridCellModel {
  text: string
  /** 고칠 때 입력란의 글 (없으면 text). */
  raw?: string
  editable: boolean
  /** 기본 꾸밈 — 사용자가 고친 서식이 그 위에 덮인다. */
  base: PmStyle
  colspan?: number
  /** 이 칸의 할 일 (화면이 붙인다). */
  role?: 'subtask' | 'day' | 'kind' | 'register' | 'major' | 'minor' | 'code' | 'state' | 'archive'
  /** 빨간 글씨 (못 읽은 날짜·금액, 마이너스 잔액). */
  bad?: boolean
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

const empty = (): Record<ColId, GridCellModel> =>
  Object.fromEntries(COLS.map((c) => [c, { text: '', editable: false, base: {} }])) as Record<ColId, GridCellModel>

export interface BuildInput {
  title: string
  /** 제목 아래 회색 줄 (팀장님 2026-12-08): 프로젝트 코드(누르면 그 프로젝트) · 기간 · 총괄PM, 오른쪽 진행 상태. */
  meta?: { code: string; rest: string; state: string }
  /** 1행 오른쪽 — 작업 매출액 합계(부가세 포함). */
  salesText?: string
  jobs: readonly ImcSheetJob[]
  spend: readonly SpendRow[]
  /** 요약(누적 사용·잔여)에 쓰는 모든 줄 — 필터로 숨긴 줄도 센다. 없으면 spend. */
  allSpend?: readonly SpendRow[]
  viewIncl: boolean
  mayEdit: boolean
  readAmount: (t: string) => string | null
  readDay: (t: string) => string | null
}

/** 화면 줄 열쇠 → 서식 행 열쇠 (저장된 줄·PO 는 id 로). */
export const spendFmtRow = (r: SpendRow) => (r.po ? `po:${r.po.id}` : r.lineId ? `line:${r.lineId}` : r.key)

export function buildGrid(input: BuildInput): GridRowModel[] {
  const { jobs, spend, viewIncl, mayEdit } = input
  const rows: GridRowModel[] = []
  const sum = summary(jobs, input.allSpend ?? spend)
  const basis = viewIncl ? '부·포' : '공급가'

  const title = empty()
  if (input.salesText !== undefined) {
    title.A = { text: input.title, editable: false, base: { bold: true, size: 18, align: 'center' }, colspan: 6 }
    title.G = { text: `매출액 합계 (부가세 포함)  ${input.salesText}`, editable: false, base: { bold: true, align: 'right' }, colspan: 3 }
  } else {
    title.A = { text: input.title, editable: false, base: { bold: true, size: 18, align: 'center' }, colspan: COLS.length }
  }
  rows.push({ id: 'title', kind: 'title', fmtRow: 'title', cells: title })

  if (input.meta) {
    const GRAY: PmStyle = { fg: '#7F7F7F', size: 11 }
    const meta = empty()
    meta.A = { text: input.meta.code, editable: false, base: { ...GRAY, align: 'center' }, role: 'code' }
    meta.B = { text: input.meta.rest, editable: false, base: GRAY, colspan: 5 }
    // H2 '진행 상태', I2 상태 값(▾ 로 고르기) — 팀장님 2026-12-08
    meta.H = { text: '진행 상태', editable: false, base: { bold: true, align: 'right' } }
    meta.I = { text: input.meta.state, editable: false, base: { align: 'center' }, role: 'state' }
    rows.push({ id: 'meta', kind: 'meta', fmtRow: 'meta', cells: meta })
  }

  const band1 = empty()
  band1.A = { text: `프로젝트 수익 관리 현황 (${basis})`, editable: false, base: BAND, colspan: 5 }
  band1.F = { text: '총 예산 (부·포)', editable: false, base: BAND }
  band1.G = { text: money(sum.budget), editable: false, base: { ...NUM, bold: true } }
  // I3 — 완료면 [아카이빙], 종료면 [아카이빙 풀기] 단추 자리 (ImcGrid 가 단추를 단다)
  if (input.meta) band1.I = { text: '', editable: false, base: { align: 'center' }, role: 'archive' }
  rows.push({ id: 'band1', kind: 'band1', fmtRow: 'band1', cells: band1 })

  const head1 = empty()
  ;(['대분류', '소분류', '액면 예산', '실 예산', '잔액'] as const).forEach((t, i) => {
    head1[COLS[i]!] = { text: t, editable: false, base: HEAD }
  })
  head1.F = { text: '누적 사용 금액', editable: false, base: BAND }
  head1.G = { text: money(sum.used), editable: false, base: { ...NUM, bold: true } }
  rows.push({ id: 'head1', kind: 'head1', fmtRow: 'head1', cells: head1 })

  const top = topRows(jobs, viewIncl)
  let firstBody = true
  const withLeft = (cells: Record<ColId, GridCellModel>) => {
    if (!firstBody) return
    firstBody = false
    cells.F = { text: '잔여 금액', editable: false, base: BAND }
    cells.G = { text: money(sum.left), editable: false, base: { ...NUM, bold: true }, bad: sum.left < 0n }
  }
  for (const j of jobs) {
    if (jobs.length > 1) {
      const c = empty()
      c.A = { text: `작업 ${j.jobName || j.jobCode || ''}`, editable: false, base: { bold: true, bg: '#DBE9F7' }, colspan: 5 }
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
    if (mayEdit) {
      const c = empty()
      c.A = { text: '', editable: true, base: CENTER, role: 'major' }
      c.B = { text: '', editable: true, base: {}, role: 'minor' }
      c.C = { text: '', editable: true, base: NUM }
      c.D = { text: '', editable: true, base: NUM }
      withLeft(c)
      rows.push({ id: `tn:${j.id}`, kind: 'topNew', fmtRow: `tn:${j.id}`, cells: c, jobId: j.id, index: j.subtasks.length })
    }
  }
  if (jobs.length === 0) {
    const c = empty()
    c.A = { text: '작업이 없습니다 — 프로젝트에 IMC 작업을 등록하면 세부작업을 적을 수 있습니다.', editable: false, base: { fg: '#7F7F7F' }, colspan: 5 }
    withLeft(c)
    rows.push({ id: 'tempty', kind: 'topEmpty', fmtRow: 'tempty', cells: c })
  }
  const tt = topTotals(top)
  const tsum = empty()
  tsum.A = { text: `합계 (${basis})`, editable: false, base: { ...SUM, align: 'center' }, colspan: 2 }
  tsum.C = { text: money(tt.face), editable: false, base: { ...SUM, ...NUM } }
  tsum.D = { text: money(tt.real), editable: false, base: { ...SUM, ...NUM } }
  tsum.E = { text: money(tt.rest), editable: false, base: { ...SUM, ...NUM }, bad: tt.rest < 0n }
  withLeft(tsum)
  rows.push({ id: 'tsum', kind: 'tsum', fmtRow: 'tsum', cells: tsum })

  rows.push({ id: 'gap', kind: 'gap', fmtRow: 'gap', cells: empty() })

  const band2 = empty()
  band2.A = { text: '예산 사용내역', editable: false, base: BAND, colspan: COLS.length }
  rows.push({ id: 'band2', kind: 'band2', fmtRow: 'band2', cells: band2 })

  const head2 = empty()
  ;(['순번', '소분류', '지출일자', '지출내역', '지출금액', '공제 분류', '공제 후 금액', 'TMS 등록', '상태'] as const).forEach((t, i) => {
    head2[COLS[i]!] = { text: t, editable: false, base: HEAD }
  })
  rows.push({ id: 'head2', kind: 'head2', fmtRow: 'head2', cells: head2 })

  let seq = 0
  let spendTotal = 0n
  let afterTotal = 0n
  for (const r of spend) {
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
    c.F = { text: blank ? '' : deductLabel(r.kind), editable: live, base: { ...CENTER, ...(blank ? {} : { bg: DEDUCT_BG[r.kind] }) }, role: 'kind' }
    c.G = { text: blank ? '' : money(after), editable: false, base: NUM }
    c.H = { text: '', editable: false, base: CENTER, role: blank && !mayEdit ? undefined : 'register' }
    c.I = { text: r.po ? poStatus(r.po) : '', editable: false, base: CENTER }
    rows.push({ id: `s:${r.key}`, kind: 'spend', fmtRow: spendFmtRow(r), cells: c, spend: r })
  }
  const ssum = empty()
  ssum.A = { text: '합계', editable: false, base: { ...SUM, align: 'center' }, colspan: 4 }
  ssum.E = { text: money(spendTotal), editable: false, base: { ...SUM, ...NUM } }
  ssum.F = { text: '', editable: false, base: SUM }
  ssum.G = { text: money(afterTotal), editable: false, base: { ...SUM, ...NUM } }
  ssum.H = { text: '', editable: false, base: SUM }
  ssum.I = { text: '', editable: false, base: SUM }
  rows.push({ id: 'ssum', kind: 'ssum', fmtRow: 'ssum', cells: ssum })
  return rows
}

/** 칸 열쇠 — 서식(db/034) 저장 열쇠. */
export const fmtKey = (row: Pick<GridRowModel, 'fmtRow'>, col: ColId) => `${row.fmtRow}:${col}`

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
