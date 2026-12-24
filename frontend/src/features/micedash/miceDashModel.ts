/**
 * 대시보드(MICE) — 시트 한 장의 칸 배치 (팀장님 2026-12-14). 화면을 가져오지 않는다 — jest 가 그대로 시험한다.
 *
 * 머리 두 줄 — 상위 구분이 있는 열은 1행을 합치고 2행에 하위 이름, 없는 열은 1~2행을 세로로 합친다:
 *
 *   A 순번 | B 총괄PM | [용역 정보] C 구분 · D 발주기관 · E 행사명 · F 계약금액 · G 계약일 · H 만료일 | I 진행 현황 |
 *   [행사일시] J 시작일 · K 종료일 | L 비고(담당PM) | [발주기관 담당자] M 부서 · N 담당자명·직급 · O 연락처 · P 이메일 |
 *   Q 폴더 경로 | [지급현황] R 계약금 · S 선금 · T 잔금 · U 대금 | V 비고 | W TMS
 *
 * 프로젝트에서 온 칸은 보기 전용. 사람이 적는 칸 — 구분(드롭다운)·진행 현황·지급현황 4칸·비고(V)·빈 칸·X열부터 — 은
 * MICE 문서 한 장에 저장한다 (칸 열쇠 'p:<프로젝트 id>:<열>' — 줄 순서가 바뀌어도 값이 프로젝트를 따라간다).
 */
import type { MiceDashField } from './miceDashEdit'
import { MICE_DASH_BASE, type MiceDashProject } from '../../apis/miceDashboard.types'
import type { PmStyle } from '../../apis/pmsheet.types'
import { toCents } from '../imc/imc'
import { applyFreeValuesAndFormulas, formatThousands, makeEmpty, money, spanBetween, type GridRowModel } from '../imcsheet/imcGridModel'
import { DASH_MIN_COLS, DASH_TAIL_ROWS, type DashBuildOpts, type DashCellModel, type DashRowModel, type DashSheetSpec } from '../imcdash/imcDashModel'

export const MICE_COLS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W'] as const
const BASE_SET = new Set<string>(MICE_COLS)
export const isMiceBaseCol = (c: string) => BASE_SET.has(c)
export const MICE_WIDTH: Record<string, number> = {
  A: 48, B: 110, C: 70, D: 160, E: 240, F: 110, G: 92, H: 92, I: 160, J: 80, K: 80, L: 120,
  M: 110, N: 120, O: 120, P: 170, Q: 200, R: 100, S: 100, T: 100, U: 100, V: 160, W: 110,
}
/** 구분 드롭다운 (팀장님 2026-12-14). */
export const MICE_KINDS = ['수출', '연수', '행사', '홍보', '회의']

/** 저장된 열 순서 정리 — 기본 열 A~W 가 빠지지 않게, 적어도 A~Z. */
export function normalizeMiceCols(order?: readonly string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const c of order ?? []) {
    if (!c || seen.has(c)) continue
    seen.add(c)
    out.push(c)
  }
  for (const b of MICE_COLS) {
    if (seen.has(b)) continue
    seen.add(b)
    out.push(b)
  }
  let n = 1
  while (out.length < DASH_MIN_COLS) {
    while (seen.has(`x${String(n)}`)) n++
    seen.add(`x${String(n)}`)
    out.push(`x${String(n)}`)
  }
  return out
}

/** '2026-03-04' → '3월 4일'. */
export const monthDay = (iso: string | null | undefined) => {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(iso ?? '')
  return m ? `${String(Number(m[1]))}월 ${String(Number(m[2]))}일` : ''
}

/** 계약금액 — 작업 공급가 + 작업 세액 (부가세 포함가 총계). */
export const contractCents = (p: Pick<MiceDashProject, 'salesSupply' | 'salesVat'>) => (toCents(p.salesSupply) ?? 0n) + (toCents(p.salesVat) ?? 0n)

const HEAD: PmStyle = { bg: '#F2F2F2', bold: true, align: 'center', valign: 'middle' }
/** 상위 구분도 머리와 같은 회색 (팀장님 2026-12-14). */
const GROUP: PmStyle = HEAD
const CENTER: PmStyle = { align: 'center', valign: 'middle' }
const MID: PmStyle = { valign: 'middle' }
const NUM: PmStyle = { align: 'right', valign: 'middle' }
const WRAP: PmStyle = { align: 'center', valign: 'middle', wrap: 'wrap' }

/** 상위 구분 (1행을 합침). */
const GROUPS: { from: string; to: string; label: string }[] = [
  { from: 'C', to: 'H', label: '용역 정보' },
  { from: 'J', to: 'K', label: '행사일시' },
  { from: 'M', to: 'P', label: '발주기관 담당자' },
  { from: 'R', to: 'U', label: '지급현황' },
]
const LABELS: Record<string, string> = {
  A: '순번', B: '총괄PM', C: '구분', D: '발주기관', E: '행사명', F: '계약금액', G: '계약일', H: '만료일', I: '진행 현황',
  J: '시작일', K: '종료일', L: '비고', M: '부서', N: '담당자명·직급', O: '연락처', P: '이메일', Q: '폴더 경로',
  R: '계약금', S: '선금', T: '잔금', U: '대금', V: '비고', W: 'TMS',
}
/** 사람이 적는 기본 열. */
const FREE_BASE = new Set(['C', 'I', 'R', 'S', 'T', 'U', 'V'])
const MONEY_COLS = ['R', 'S', 'T', 'U']

/** 프로젝트에 바로 저장하는 칸을 고칠 수 있는가·고를 사람 (팀장님 2026-12-24). */
export interface MiceEditRights {
  project: boolean
  job: boolean
  people: readonly string[]
}

export interface MiceBuildInput extends DashBuildOpts {
  projects: readonly MiceDashProject[]
  rights?: MiceEditRights
}

export function buildMiceGrid(input: MiceBuildInput): DashRowModel[] {
  const cols = normalizeMiceCols(input.colOrder)
  const { mayEdit } = input
  const empty = () => makeEmpty(cols, mayEdit) as Record<string, DashCellModel>
  const span = (a: string, b: string) => spanBetween(cols, a, b)
  const ro = (text: string, base: PmStyle, more: Partial<DashCellModel> = {}): DashCellModel => ({ text, editable: false, base, ...more })
  const rows: DashRowModel[] = []

  // 머리 두 줄
  const h1 = empty()
  const h2 = empty()
  const inGroup = new Set<string>()
  for (const g of GROUPS) {
    h1[g.from] = ro(g.label, GROUP, { colspan: span(g.from, g.to) })
    const a = cols.indexOf(g.from)
    const b = cols.indexOf(g.to)
    for (let i = a; i <= b && a >= 0; i++) {
      const c = cols[i]!
      inGroup.add(c)
      if (c !== g.from) h1[c] = ro('', GROUP)
      h2[c] = ro(LABELS[c] ?? '', HEAD)
    }
  }
  for (const c of MICE_COLS) {
    if (inGroup.has(c)) continue
    h1[c] = ro(LABELS[c] ?? '', HEAD, { down: 2 })
    h2[c] = ro('', HEAD)
  }
  for (const c of cols) {
    if (isMiceBaseCol(c)) continue
    h1[c] = { text: '', editable: mayEdit, free: true, base: HEAD }
    h2[c] = { text: '', editable: mayEdit, free: true, base: HEAD }
  }
  rows.push({ id: 'head', kind: 'head', fmtRow: 'head', cells: h1 })
  rows.push({ id: 'head2', kind: 'head', fmtRow: 'head2', cells: h2 })

  let seq = 0
  for (const p of input.projects) {
    seq += 1
    const c = empty()
    const starts = p.periods.map((x) => monthDay(x.start || x.end))
    const ends = p.periods.map((x) => monthDay(x.end || x.start))
    const href = `/projects/${encodeURIComponent(p.id)}`
    const contact = p.contact
    c.A = ro(String(seq), CENTER)
    const rights = input.rights
    const canProject = mayEdit && !!rights?.project
    const people = rights ? [...rights.people] : []
    /** 프로젝트에 바로 저장하는 칸. */
    const own = (field: MiceDashField, cell: DashCellModel, on = canProject): DashCellModel => (on ? { ...cell, editable: true, api: field } : cell)
    c.B = own('pm', ro(p.pmName ?? '', CENTER, canProject ? { complete: people } : {}))
    c.C = { text: '', editable: mayEdit, free: true, base: CENTER, choices: MICE_KINDS }
    c.D = ro(p.customer ?? '', MID)
    c.E = ro(p.prjName ?? '', MID, { href, tip: '누르면 프로젝트 상세' })
    const canSales = mayEdit && !!rights?.job && !!p.soleJobId
    c.F = own(
      'sales',
      ro(money(contractCents(p)), NUM, {
        tip: canSales ? '작업의 매출액(부가세 포함가) — 고치면 작업에 저장됩니다' : p.soleJobId ? '작업들의 부가세 포함가 합계 (취소 작업 제외)' : '작업이 1건일 때만 여기서 고칠 수 있습니다 (부가세 포함가 합계)',
      }),
      canSales,
    )
    // 계약일·만료일도 'm월 d일' (팀장님 2026-12-14) — 연도까지는 말풍선에.
    c.G = own('sday', ro(monthDay(p.sday), CENTER, { tip: `프로젝트 시작일${p.sday ? ` ${p.sday}` : ''}`, raw: p.sday?.slice(0, 10) ?? '', date: true }))
    c.H = own('eday', ro(monthDay(p.eday), CENTER, { tip: `프로젝트 종료일${p.eday ? ` ${p.eday}` : ''}`, raw: p.eday?.slice(0, 10) ?? '', date: true }))
    c.J = ro(starts.join('\n'), WRAP)
    c.K = ro(ends.join('\n'), WRAP)
    c.L = own('extra', ro(p.extraPmNames.join(', '), MID, { tip: canProject ? '담당PM — 여러 명은 쉼표로' : '담당PM', ...(canProject ? { complete: people, multi: true } : {}) }))
    c.M = ro(contact?.dept ?? '', MID)
    c.N = ro([contact?.name, contact?.position].filter(Boolean).join(' '), MID)
    c.O = ro(contact?.phone ?? '', CENTER)
    c.P = ro(contact?.email ?? '', MID)
    c.Q = own('path', ro(p.path ?? '', MID, p.path ? { copy: p.path, tip: p.path } : {}))
    for (const k of MONEY_COLS) c[k] = { text: '', editable: mayEdit, free: true, base: NUM }
    c.I = { text: '', editable: mayEdit, free: true, base: MID }
    c.V = { text: '', editable: mayEdit, free: true, base: MID }
    c.W = ro(p.prjCode, CENTER, { href, tip: '누르면 프로젝트 상세' })
    rows.push({ id: `p:${p.id}`, kind: 'proj', fmtRow: `p:${p.id}`, cells: c, lines: Math.max(1, p.periods.length) })
  }
  if (input.projects.length === 0) {
    const c = empty()
    c.A = ro('이 해에 MICE 프로젝트가 없습니다 (보류·취소는 숨김).', { fg: '#7F7F7F' }, { colspan: span('A', 'W') })
    rows.push({ id: 'pempty', kind: 'gap', fmtRow: 'pempty', cells: c })
  }

  // 아래 빈 줄 — 마음대로 쓰는 칸 (대시보드(IMC)와 같음).
  for (let i = 0; i < DASH_TAIL_ROWS; i++) rows.push({ id: `t:${String(i)}`, kind: 'extra', fmtRow: `t:${String(i)}`, cells: empty() })

  for (const ex of input.extraRows ?? []) {
    const row: DashRowModel = { id: ex.id, kind: 'extra', fmtRow: ex.id, cells: empty() }
    const at = rows.findIndex((r) => r.id === ex.after)
    if (at >= 0) rows.splice(at + 1, 0, row)
    else rows.push(row)
  }
  const hidden = new Set(input.hiddenRows ?? [])
  const shown = rows.filter((r) => !hidden.has(r.id))
  applyFreeValuesAndFormulas(shown as unknown as GridRowModel[], cols, input.values ?? {}, new Date())
  // 지급현황 숫자는 세 자리 쉼표 (모든 숫자 칸 규칙) — 고칠 때는 적은 그대로.
  for (const r of shown) {
    if (r.kind !== 'proj') continue
    for (const k of MONEY_COLS) {
      const cell = r.cells[k]
      if (!cell) continue
      const t = cell.text.trim().replace(/,/g, '')
      if (/^-?\d+(\.\d+)?$/.test(t)) cell.text = formatThousands(t)
    }
  }
  return shown
}

/** 사람이 적는 기본 열인가 (시험용). */
export const isMiceFreeCol = (c: string) => FREE_BASE.has(c) || !isMiceBaseCol(c)

/** 대시보드(MICE) 시트 종류. */
export function miceDashSpec(data: { projects: readonly MiceDashProject[] }, rights?: MiceEditRights): DashSheetSpec {
  return {
    colNames: LABELS,
    id: 'mice',
    apiBase: MICE_DASH_BASE,
    queryKey: ['mice-dashboard'],
    xlsxTitle: '대시보드(MICE)',
    teamLabel: 'MICE',
    // A~E(순번~행사명) 열 고정이 기본 (팀장님 2026-12-14)
    defaultFreezeCols: 5,
    width: MICE_WIDTH,
    isBaseCol: isMiceBaseCol,
    normalizeCols: normalizeMiceCols,
    build: (o) => buildMiceGrid({ ...o, rights, projects: data.projects }),
  }
}
