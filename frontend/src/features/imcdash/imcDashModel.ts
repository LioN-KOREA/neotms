/**
 * 대시보드(IMC) — 시트 한 장의 칸 배치와 숫자 칸 계산 (팀장님 2026-12-09). 화면을 가져오지 않는다 — jest 가 그대로 시험한다.
 *
 * 팀장님 스크린샷(IMC 2팀 프로젝트 관리 현황)과 같은 배치, 기본 열 A~K:
 *
 *   1  {팀} 프로젝트 관리 현황 (m월 n주차)                                                   (A~K 합친 칸)
 *   2  순번 | 운영 PM | 최종 확인일자 | 기관명 | 수익률 | 시작일 | 종료일 | 수주 금액 | 원가 | 이익 | 프로젝트 코드
 *   …  프로젝트 줄 — 진행 중(시작일 순) 다음 완료(종료일 늦은 순). 완료 이상은 순번 '완료'(파랑 굵게) + 줄 회색.
 *      합계
 *      (빈 줄)
 *      [과업별 참여인력]
 *      순번 | 기관명 / 과업명 (B~F) | 참여인력 (G~H) | 총 인원(명) | 비고(외근 일정) (J~K, 고칠 수 있음)
 *      진행 중 프로젝트마다 한 줄
 *      (빈 줄)
 *      [메모 (A~H)]                                            | [휴가 신청 현황 (I~K)]
 *      메모 줄 (A~H 합친 자유 칸)                               | 팀 사람 이름 (I) | 자유 칸 (J~K)
 *
 * 프로젝트에서 온 칸은 보기 전용. 사람이 적는 칸(비고·메모·휴가·빈 칸·추가 열/행)은 팀 문서(db/037)에 저장한다.
 * 칸 열쇠: 프로젝트 줄 'p:<id>:<열>' · 참여인력 줄 'w:<id>:<열>' · 메모 'm:<n>:<열>' · 휴가 'v:<staff id>:J' — 내용을 따라간다.
 */
import type { ImcDashMember, ImcDashProject } from '../../apis/imcDashboard.types'
import type { ImcExtraRow, ImcSheetFormat } from '../../apis/imcSheet.types'
import type { PmStyle } from '../../apis/pmsheet.types'
import { toCents } from '../imc/imc'
import { vatOf } from '../jobs/vat'
import { applyFreeValuesAndFormulas, fmtKey, makeEmpty, money, spanBetween, type GridCellModel, type GridRowModel } from '../imcsheet/imcGridModel'

export const DASH_COLS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'] as const
const BASE_SET = new Set<string>(DASH_COLS)
export const isDashBaseCol = (c: string) => BASE_SET.has(c)
export const DASH_WIDTH: Record<string, number> = { A: 56, B: 90, C: 100, D: 240, E: 70, F: 100, G: 100, H: 130, I: 130, J: 130, K: 130 }

/**
 * 시트의 최소 열 수 — A~Z (팀장님 2026-12-14: L열부터 오른쪽은 사용자가 함수·글을 마음대로). 기본 열 A~K 뒤로 자유 열
 * 'x1'·'x2'… 를 채워 둔다 (열 추가와 같은 이름 규칙). 저장하지 않아도 같은 순서·이름이 나오므로 그 칸 값이 따라간다.
 */
export const DASH_MIN_COLS = 26

/** 저장된 열 순서를 정리한다 — 기본 열 A~K 가 빠지지 않게, 적어도 DASH_MIN_COLS 열. */
export function normalizeDashCols(order?: readonly string[]): string[] {
  const out = baseDashCols(order)
  const set = new Set(out)
  let n = 1
  while (out.length < DASH_MIN_COLS) {
    while (set.has(`x${String(n)}`)) n++
    const id = `x${String(n)}`
    set.add(id)
    out.push(id)
  }
  return out
}

function baseDashCols(order?: readonly string[]): string[] {
  if (!order || order.length === 0) return [...DASH_COLS]
  const seen = new Set<string>()
  const out: string[] = []
  for (const c of order) {
    if (!c || seen.has(c)) continue
    seen.add(c)
    out.push(c)
  }
  for (const b of DASH_COLS) if (!seen.has(b)) out.push(b)
  return out
}

/* -------------------------------------------------------------------------- */
/* 금액                                                                        */
/* -------------------------------------------------------------------------- */

export interface DashMoney {
  /** 수주금액 — 공급가 또는 부·포 (센트). */
  sales: bigint
  cost: bigint
  profit: bigint
  /** 발생 금액(세금계산서 발행). */
  issued: bigint
}

const c0 = (t: string | null | undefined) => toCents(t ?? '') ?? 0n

/**
 * 프로젝트 한 건의 금액 (팀장님 2026-12-09, 이어가기 안내 8장).
 * 부·포 = 수주는 공급가 + 작업 세액, 원가는 지출금액(서버가 준 costIncl), 발생 금액은 공급가 + 10%(원 미만 반올림).
 */
/** 금액 칸만 — 대시보드(MICE) 프로젝트도 같은 이름이라 같이 쓴다. */
export type DashMoneyFields = Pick<ImcDashProject, 'salesSupply' | 'salesVat' | 'costSupply' | 'costIncl' | 'issuedSupply'>

export function projectMoney(p: DashMoneyFields, incl: boolean): DashMoney {
  const salesSupply = c0(p.salesSupply)
  const sales = incl ? salesSupply + c0(p.salesVat) : salesSupply
  const cost = incl ? c0(p.costIncl) : c0(p.costSupply)
  const issuedSupply = c0(p.issuedSupply)
  return { sales, cost, profit: sales - cost, issued: incl ? issuedSupply + vatOf(issuedSupply) : issuedSupply }
}

export function sumMoney(list: readonly DashMoney[]): DashMoney {
  return list.reduce((a, m) => ({ sales: a.sales + m.sales, cost: a.cost + m.cost, profit: a.profit + m.profit, issued: a.issued + m.issued }), {
    sales: 0n,
    cost: 0n,
    profit: 0n,
    issued: 0n,
  })
}

/** 수익률 — 정수 % (반올림). 수주가 0 이면 빈 글. */
export function rateText(profit: bigint, sales: bigint): string {
  if (sales === 0n) return ''
  const x = (Number(profit) / Number(sales)) * 100
  return `${String(Math.round(x))}%`
}

/** 진행 중(시작일 빠른 순) → 완료(종료일 늦은 순), 같으면 코드 순 (팀장님 2026-12-09). */
export function sortDashProjects(list: readonly ImcDashProject[]): ImcDashProject[] {
  const live = list.filter((p) => !p.done).sort((a, b) => (a.sday ?? '9999').localeCompare(b.sday ?? '9999') || a.prjCode.localeCompare(b.prjCode))
  const done = list.filter((p) => p.done).sort((a, b) => (b.eday ?? '').localeCompare(a.eday ?? '') || a.prjCode.localeCompare(b.prjCode))
  return [...live, ...done]
}

/** '2026-12-09' → '12/9' (스크린샷과 같은 모양). */
export const shortDay = (iso: string | null) => {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(iso ?? '')
  return m ? `${String(Number(m[1]))}/${String(Number(m[2]))}` : ''
}

/** 그날이 그 달 몇째 주인지 (월요일 시작) — 제목 '(12월 2주차)'. */
export function weekLabel(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!m) return ''
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const first = new Date(Date.UTC(y, mo - 1, 1)).getUTCDay() // 0 = 일
  const offset = (first + 6) % 7 // 월요일 = 0
  return `${String(mo)}월 ${String(Math.ceil((d + offset) / 7))}주차`
}

/* -------------------------------------------------------------------------- */
/* 칸 배치                                                                     */
/* -------------------------------------------------------------------------- */

/** 칸 안 단추 색 (PmSheet.module.css `.tone_*`). */
export type ButtonTone = 'blue' | 'orange' | 'green' | 'purple'

/** 대시보드 칸 — 칸 열쇠를 따로 쓰는 칸(휴가 'v:<staff>:J')이 있다. */
export interface DashCellModel extends GridCellModel {
  /** 저장 열쇠 (없으면 fmtKey(row, col)). */
  key?: string
  /** 누르면 갈 곳. */
  href?: string
  /** 드롭다운 값 (목록 밖 글도 적을 수 있음). */
  choices?: string[]
  /** 드롭다운 ▾ 를 칸 오른쪽 끝에 띄운다 (글자는 칸 정렬 그대로). */
  caretEdge?: boolean
  /** 시트 문서가 아니라 프로젝트·작업에 바로 저장하는 칸 (MICE 대시보드, 2026-12-24) — 값은 화면의 onApiEdit 이 처리. */
  api?: string
  /** 날짜 칸 — 달력 아이콘. */
  date?: boolean
  /** complete 목록에서 쉼표로 여러 명. */
  multi?: boolean
  /** 마우스를 올리면 오른쪽 복사 단추 — 복사할 글. */
  copy?: string
  /** 직접 입력 + 회색 자동완성(Tab) 목록 (데일리리스트 업체명, 2026-12-15). */
  complete?: string[]
  /** 한 번 누르면 화면이 여는 창 — ImcDashGrid onCellAction 의 action (더블클릭은 직접 입력). */
  quick?: string
  /** 칸 오른쪽 단추 — 누르면 onCellAction (예: 데일리리스트 언어 [입력]). */
  button?: { action: string; label: string; only?: boolean }
  /** 'docs.google.com/…' 처럼 http 없는 주소도 링크 (카카오 아지트·구글닥스). */
  looseLink?: boolean
  /** 목록 항목의 색 (카카오 언어 열 상태, 2026-12-23). */
  choiceColors?: Readonly<Record<string, { bg?: string | null; fg?: string | null }>>
  /** 글 앞의 접기·펼치기 단추 — 누르면 onCellAction (카카오 월별 라벨 줄, 2026-12-23). */
  fold?: { open: boolean; action: string; indent?: boolean }
  /** 한 칸에 단추 여러 개 (왼쪽부터) — 글 자리 없이 단추만. button 대신 쓴다 (카카오 1행, 2026-12-22). */
  buttons?: { action: string; label: string; tone?: ButtonTone }[]
}

/** 칸 고치기 다듬기 (데일리리스트, 2026-12-15) — 고친 칸들을 받아 고칠 칸·숨은 열쇠 값을 돌려준다. */
export type DashFixEdits = (
  edits: { rowId: string; col: string; text: string }[],
  values: Readonly<Record<string, string>>,
) => { edits: { rowId: string; col: string; text: string }[]; keys?: Record<string, string> }
export type DashRowKind = 'title' | 'head' | 'proj' | 'psum' | 'gap' | 'band' | 'whead' | 'work' | 'memo' | 'extra' | 'line'
export interface DashRowModel extends Omit<GridRowModel, 'kind' | 'cells'> {
  kind: DashRowKind
  cells: Record<string, DashCellModel>
  /** 완료 프로젝트 줄 (회색). */
  done?: boolean
  /** 행 번호 — 없으면 보이는 순서. 숨기거나 접은 줄이 있어도 번호가 당겨지지 않게 (2026-12-23). */
  no?: number
  /** 여러 줄 칸이 있는 줄 — 그 줄 수만큼 높인다. */
  lines?: number
}

/** 시트 한 장의 저장 문서·권한 — 대시보드(IMC)·대시보드(MICE) 공통. */
export interface DashSheetData {
  team: string
  year: number
  mayEdit: boolean
  format: ImcSheetFormat
  updatedAt: string | null
  updatedByName: string | null
}
export interface DashBuildOpts {
  incl: boolean
  mayEdit: boolean
  colOrder?: readonly string[]
  extraRows?: readonly ImcExtraRow[]
  hiddenRows?: readonly string[]
  values?: Readonly<Record<string, string | undefined>>
}
/** 대시보드 시트 종류 — 칸 배치·기본 열·저장 길 (ImcDashGrid 가 받는다). */
export interface DashSheetSpec {
  /** localStorage 열쇠 머리 ('imc' → neotms.imcDash.*). */
  id: string
  apiBase: string
  queryKey: readonly unknown[]
  xlsxTitle: string
  /** 조건부 서식 창에 보일 열 이름 (열 키 → 머리글). 없으면 IMC 대시보드 이름. */
  colNames?: Readonly<Record<string, string>>
  /** 제목·파일 이름에 보일 이름 (없으면 팀 이름). */
  teamLabel?: string
  /** 개인 설정이 없을 때 고정할 열 수. */
  defaultFreezeCols?: number
  /** 개인 설정이 없을 때 고정할 행 수 (데일리리스트 머리글 1행). */
  defaultFreezeRows?: number
  width: Record<string, number>
  isBaseCol: (c: string) => boolean
  normalizeCols: (order?: readonly string[]) => string[]
  build: (o: DashBuildOpts) => DashRowModel[]
  /** 고친 값 다듬기·딸린 값 (없으면 그대로). */
  fixEdits?: DashFixEdits
  /** 엑셀 받기 시트 이름 (없으면 '<팀> 현황'). */
  xlsxSheetName?: string
  /** 실행취소·다시 실행으로 되돌아가지 않고 지금 값을 지키는 열쇠 (데일리리스트의 프로젝트 연결 열쇠). */
  stickyKey?: (key: string) => boolean
}

export const dashKey = (row: Pick<DashRowModel, 'fmtRow' | 'cells'>, col: string) => row.cells[col]?.key ?? fmtKey(row, col)

const DARK: PmStyle = { bg: '#3F3F3F', fg: '#FFFFFF', bold: true, align: 'center' }
const HEAD: PmStyle = { bg: '#F2F2F2', bold: true, align: 'center' }
const SUM: PmStyle = { bg: '#F2F2F2', bold: true }
const NUM: PmStyle = { align: 'right' }
const CENTER: PmStyle = { align: 'center' }
const DONE_BG = '#BFBFBF'
const BLUE = '#0070C0'
const LIVE_YELLOW = '#FFF2CC'
const MEMO_BOX: PmStyle = { align: 'left', valign: 'top', wrap: 'wrap' }
/** 메모·휴가 아래 빈 줄 수 (팀장님 2026-12-14). */
export const DASH_TAIL_ROWS = 20

export interface DashBuildInput {
  team: string
  /** 제목 괄호 안 — 예 '12월 2주차'. */
  when: string
  projects: readonly ImcDashProject[]
  members: readonly ImcDashMember[]
  incl: boolean
  mayEdit: boolean
  colOrder?: readonly string[]
  extraRows?: readonly ImcExtraRow[]
  hiddenRows?: readonly string[]
  /** 저장된 칸 값 (칸 열쇠 → 원문/수식). */
  values?: Readonly<Record<string, string | undefined>>
  now?: Date
  /** 메모 줄 수 (없으면 팀 사람 수 + 2, 적어도 8). */
  memoRows?: number
}

export function buildDashGrid(input: DashBuildInput): DashRowModel[] {
  const cols = normalizeDashCols(input.colOrder)
  const { mayEdit, incl } = input
  const empty = () => makeEmpty(cols, mayEdit) as Record<string, DashCellModel>
  const span = (a: string, b: string) => spanBetween(cols, a, b)
  const ro = (text: string, base: PmStyle, more: Partial<DashCellModel> = {}): DashCellModel => ({ text, editable: false, base, ...more })
  const rows: DashRowModel[] = []
  const basis = incl ? '부·포' : '공급가'

  const title = empty()
  title.A = ro(`${input.team || '팀'} 프로젝트 관리 현황${input.when ? ` (${input.when})` : ''}`, { ...DARK, size: 14 }, { colspan: span('A', 'K') })
  rows.push({ id: 'title', kind: 'title', fmtRow: 'title', cells: title })

  const head = empty()
  const labels = ['순번', '운영 PM', '최종 확인일자', '기관명', '수익률', '시작일', '종료일', `수주 금액 (${basis})`, `원가 (${basis})`, `이익 (${basis})`, '프로젝트 코드']
  DASH_COLS.forEach((c, i) => (head[c] = ro(labels[i]!, c === 'C' ? { ...HEAD, fg: BLUE } : HEAD)))
  for (const c of cols) if (!isDashBaseCol(c)) head[c] = { text: '', editable: mayEdit, free: true, base: HEAD }
  rows.push({ id: 'head', kind: 'head', fmtRow: 'head', cells: head })

  const sorted = sortDashProjects(input.projects)
  let seq = 0
  const totals: DashMoney[] = []
  for (const p of sorted) {
    const m = projectMoney(p, incl)
    totals.push(m)
    const c = empty()
    const bg: PmStyle = p.done ? { bg: DONE_BG } : {}
    if (!p.done) seq += 1
    c.A = ro(p.done ? '완료' : String(seq), { ...CENTER, ...bg, ...(p.done ? { fg: BLUE, bold: true } : {}) })
    c.B = ro(p.pmName ?? '', { ...CENTER, ...bg })
    c.C = ro(shortDay(p.touched), { ...CENTER, ...bg, fg: BLUE, bold: true }, { tip: p.touched ? `최종 확인일자 ${p.touched} — 프로젝트·작업·PO·IMC 시트 중 가장 최근 수정일` : undefined })
    c.D = ro(p.customer ?? '', { ...CENTER, bold: true, bg: p.done ? DONE_BG : LIVE_YELLOW }, {
      tip: `${p.prjName ?? ''} — 누르면 IMC 업무 워크시트`,
      href: `/workspace/imc?${p.pmId ? `s=${encodeURIComponent(p.pmId)}&` : ''}p=${encodeURIComponent(p.id)}`,
    })
    c.E = ro(rateText(m.profit, m.sales), { ...CENTER, ...bg, fg: '#FF0000', bold: true })
    c.F = ro(p.sday ?? '', { ...CENTER, ...bg })
    c.G = ro(p.eday ?? '', { ...CENTER, ...bg })
    c.H = ro(money(m.sales), { ...NUM, ...bg })
    c.I = ro(money(m.cost), { ...NUM, ...bg })
    c.J = ro(money(m.profit), { ...NUM, ...bg }, { bad: m.profit < 0n })
    c.K = ro(p.prjCode, { ...CENTER, ...bg }, { href: `/projects/${encodeURIComponent(p.id)}`, tip: '누르면 프로젝트 상세' })
    for (const col of cols) if (!isDashBaseCol(col)) c[col] = { text: '', editable: mayEdit, free: true, base: { ...bg } }
    rows.push({ id: `p:${p.id}`, kind: 'proj', fmtRow: `p:${p.id}`, cells: c, done: p.done })
  }
  if (sorted.length === 0) {
    const c = empty()
    c.A = ro('이 해에 팀의 IMC 프로젝트가 없습니다 (보류·취소는 숨김).', { fg: '#7F7F7F' }, { colspan: span('A', 'K') })
    rows.push({ id: 'pempty', kind: 'gap', fmtRow: 'pempty', cells: c })
  }
  const all = (() => {
    const t = totals.reduce((a, m) => ({ sales: a.sales + m.sales, cost: a.cost + m.cost, profit: a.profit + m.profit }), { sales: 0n, cost: 0n, profit: 0n })
    return t
  })()
  const sum = empty()
  sum.A = ro('합계', { ...SUM, align: 'center' }, { colspan: span('A', 'D') })
  sum.E = ro(rateText(all.profit, all.sales), { ...SUM, ...CENTER, fg: '#FF0000' })
  sum.F = { text: '', editable: mayEdit, free: true, base: SUM }
  sum.G = { text: '', editable: mayEdit, free: true, base: SUM }
  sum.H = ro(money(all.sales), { ...SUM, ...NUM })
  sum.I = ro(money(all.cost), { ...SUM, ...NUM })
  sum.J = ro(money(all.profit), { ...SUM, ...NUM }, { bad: all.profit < 0n })
  sum.K = { text: '', editable: mayEdit, free: true, base: SUM }
  for (const col of cols) if (!isDashBaseCol(col)) sum[col] = { text: '', editable: mayEdit, free: true, base: SUM }
  rows.push({ id: 'psum', kind: 'psum', fmtRow: 'psum', cells: sum })

  rows.push({ id: 'gap1', kind: 'gap', fmtRow: 'gap1', cells: empty() })

  // 과업별 참여인력 — 진행 중 프로젝트만 (팀장님 2026-12-09).
  const band = empty()
  band.A = ro('과업별 참여인력', DARK, { colspan: span('A', 'K') })
  rows.push({ id: 'wband', kind: 'band', fmtRow: 'wband', cells: band })
  const wh = empty()
  wh.A = ro('순번', HEAD)
  wh.B = ro('기관명 / 과업명', HEAD, { colspan: span('B', 'F') })
  wh.G = ro('참여인력', HEAD, { colspan: span('G', 'H') })
  wh.I = ro('총 인원(명)', HEAD)
  wh.J = ro('비고(외근 일정)', HEAD, { colspan: span('J', 'K') })
  rows.push({ id: 'whead', kind: 'whead', fmtRow: 'whead', cells: wh })
  let wseq = 0
  for (const p of sorted) {
    if (p.done) continue
    wseq += 1
    const c = empty()
    c.A = ro(String(wseq), CENTER)
    c.B = ro([p.customer, p.prjName].filter(Boolean).join(' / '), {}, { colspan: span('B', 'F'), href: `/projects/${encodeURIComponent(p.id)}`, tip: '누르면 프로젝트 상세' })
    c.G = ro(p.memberNames.join(', '), {}, { colspan: span('G', 'H') })
    c.I = ro(String(p.memberNames.length), CENTER)
    c.J = { text: '', editable: mayEdit, free: true, base: {}, colspan: span('J', 'K') }
    rows.push({ id: `w:${p.id}`, kind: 'work', fmtRow: `w:${p.id}`, cells: c })
  }

  rows.push({ id: 'gap2', kind: 'gap', fmtRow: 'gap2', cells: empty() })

  // 메모 (A~H) | 휴가 신청 현황 (I~K)
  const mb = empty()
  mb.A = ro('메모', DARK, { colspan: span('A', 'H') })
  mb.I = ro('휴가 신청 현황', DARK, { colspan: span('I', 'K') })
  rows.push({ id: 'mband', kind: 'band', fmtRow: 'mband', cells: mb })
  const n = input.memoRows ?? Math.max(8, input.members.length + 2)
  for (let i = 0; i < n; i++) {
    const c = empty()
    // 메모는 A~H × 메모 줄 전체가 한 칸 — 왼쪽 위 맞춤, 자동 줄바꿈 (팀장님 2026-12-14). 아래 줄의 A 는 덮인 칸.
    c.A =
      i === 0
        ? { text: '', editable: mayEdit, free: true, base: MEMO_BOX, colspan: span('A', 'H'), down: n }
        : { text: '', editable: false, base: {}, colspan: span('A', 'H') }
    const who = input.members[i]
    if (who) {
      c.I = ro(who.name ?? '', { ...CENTER, bg: '#F2F2F2' })
      // 휴가 칸 J~K 합친 한 칸, 왼쪽 맞춤 (팀장님 2026-12-14).
      c.J = { text: '', editable: mayEdit, free: true, base: { align: 'left' }, colspan: span('J', 'K'), key: `v:${who.id}:J` }
    } else {
      c.I = { text: '', editable: mayEdit, free: true, base: {} }
      c.J = { text: '', editable: mayEdit, free: true, base: {}, colspan: span('J', 'K') }
    }
    rows.push({ id: `m:${String(i)}`, kind: 'memo', fmtRow: `m:${String(i)}`, cells: c })
  }

  // 아래 빈 줄 — 마음대로 쓰는 칸 (팀장님 2026-12-14 '그 외 빈 셀들도'). 줄 이름이 고정이라 값이 따라간다.
  for (let i = 0; i < DASH_TAIL_ROWS; i++) rows.push({ id: `t:${String(i)}`, kind: 'extra', fmtRow: `t:${String(i)}`, cells: empty() })

  // 자유 행 끼우기 · 지운 빈 줄 빼기
  const extras = input.extraRows ?? []
  for (const ex of extras) {
    const row: DashRowModel = { id: ex.id, kind: 'extra', fmtRow: ex.id, cells: empty() }
    const at = rows.findIndex((r) => r.id === ex.after)
    if (at >= 0) rows.splice(at + 1, 0, row)
    else rows.push(row)
  }
  const hidden = new Set(input.hiddenRows ?? [])
  const shown = rows.filter((r) => !hidden.has(r.id))

  // 칸 열쇠를 따로 쓰는 칸(휴가) — 값을 먼저 넣고, 나머지는 IMC 시트와 같은 자유 칸·수식 계산에 맡긴다.
  const values = input.values ?? {}
  for (const r of shown) {
    for (const cell of Object.values(r.cells)) {
      if (!cell.key || !cell.free) continue
      const v = values[cell.key]
      if (v !== undefined && v !== '') {
        cell.text = v
        cell.raw = v
      }
    }
  }
  applyFreeValuesAndFormulas(shown as unknown as GridRowModel[], cols, values, input.now ?? new Date())
  return shown
}

/** 위쪽 숫자 칸 다섯 — 총 수주금액·발생 금액·원가·수익·수익률 (보이는 해·팀 프로젝트 전체). */
export function dashTotals(projects: readonly DashMoneyFields[], incl: boolean): DashMoney & { rate: string } {
  const t = sumMoney(projects.map((p) => projectMoney(p, incl)))
  return { ...t, rate: rateText(t.profit, t.sales) }
}

/** 대시보드(IMC) 시트 종류 — 팀 프로젝트·팀 사람으로 칸을 만든다. */
export function imcDashSpec(data: { team: string; projects: readonly ImcDashProject[]; members: readonly ImcDashMember[] }): DashSheetSpec {
  return {
    id: 'imc',
    apiBase: '/api/v0/imc-dashboard',
    queryKey: ['imc-dashboard'],
    xlsxTitle: '대시보드(IMC)',
    width: DASH_WIDTH,
    isBaseCol: isDashBaseCol,
    normalizeCols: normalizeDashCols,
    // 제목 옆 '(m월 n주차)' 괄호는 뺐다 (팀장님 2026-12-10)
    build: (o) => buildDashGrid({ ...o, team: data.team, when: '', projects: data.projects, members: data.members }),
  }
}
