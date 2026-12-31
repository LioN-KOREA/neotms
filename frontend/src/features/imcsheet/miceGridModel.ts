/**
 * MICE 업무 워크시트 칸 배치 (팀장님 2026-12-10) — 팀장님 엑셀 '(원가보고서) …_LLM참고용.xlsx' 의 시트 모양.
 * 화면을 가져오지 않는다 — jest 가 그대로 시험한다(상대 경로 import 만).
 *
 * 산출내역서 (A~J)
 *   1  견적서 및 산출내역서
 *   2  프로젝트 코드 · 기간 · 총괄PM | 진행 상태
 *   4~10 머리 정보 — 담당 PM(담당PM, 없으면 총괄PM) · 작성일시 · 고객사명 · 담당자 · 행사명 · 담당자 부서 · 전화번호 ·
 *        계약 기간 · 이메일 · 총수주금액(VAT 별도) · 총 마진 금액(공란) · 세금계산서 발행액(VAT 포함) · 수익률(공란).
 *        계산 칸이 아닌 값은 모두 기본값이 들어간 자유 칸 — 사람이 고칠 수 있고, 지우면 기본값으로 돌아온다.
 *   표   항목(대분류 · 소분류) | 내용 | 산출내역(단가 · 수량 · 단위 · 수량 · 단위) | 금액(원) | 비고
 *        작업마다(작업별 라벨링) 세부작업 줄 → ① 소계 합계 · ② 일반관리비 · ③ 이윤 · 합계 · ④ 부가세 · 총계 · 최종 총계.
 *        세부작업 줄은 그 작업의 MICE 세부작업(job.job_subtasks)과 같다 — 고치면 그 작업에 저장된다.
 *
 * 지출상세내역 (A~M)
 *   1  [예산 사용 내역] {프로젝트명}
 *   2  프로젝트 코드 · 기간 · 총괄PM | 진행 상태
 *   4~7 담당 PM · 고객사명 · 행사명 · 계약기간 | 지출 현황(공급가/부·포) · 총 예산 · 누적 사용액 · 잔여 금액
 *   표   연번 | 대항목 | 소항목 | 지출일자 | 업체명 | 지출내역 | 지출금액(VAT 포함) | 공제방식 | 원가(VAT 제외) |
 *        결제방식 | 지출자명 | PO 발행 | 품의 진행 — MICE PO + 시트에 먼저 적어 둔 줄, 합계.
 */
import type { ImcExtraRow, ImcSheetJob, ImcSheetMiceInfo } from '../../apis/imcSheet.types'
import type { JobSubtask } from '../../apis/neotms.types'
import type { PmStyle } from '../../apis/pmsheet.types'
import { splitInclusive } from '../jobs/vat'
import { autoUnitPrice, computeMiceTotals, miceCalcLabels, splitMiceRows, type MiceTotals } from '../mice/miceCalc'
import { deduct, toCents } from '../imc/imc'
import { isBlankSpend, miceAfterCents, poLocked, spendCents, type SpendRow } from './imcSheetCalc'
import {
  DEDUCT_BG,
  applyFreeValuesAndFormulas,
  deductLabel,
  labelRowCells,
  makeEmpty,
  money,
  spendFmtRow,
  type ColId,
  type GridCellModel,
  type GridRowModel,
} from './imcGridModel'

export const MICE_EST_COLS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] as const
export const MICE_SPEND_COLS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M'] as const
export const MICE_EST_WIDTH: Record<string, number> = { A: 110, B: 120, C: 230, D: 100, E: 60, F: 56, G: 60, H: 56, I: 120, J: 220 }
export const MICE_SPEND_WIDTH: Record<string, number> = { A: 46, B: 120, C: 150, D: 88, E: 130, F: 260, G: 116, H: 92, I: 116, J: 96, K: 80, L: 100, M: 84 }

/** 산출내역서 세부작업 칸 → MICE 세부작업 값 (miceSubtasks.ts MiceKey). */
export const MICE_TOP_FIELD: Record<string, 'major' | 'minor' | 'content' | 'unitPrice' | 'qty1' | 'unit1' | 'qty2' | 'unit2' | 'amount' | 'note'> = {
  A: 'major',
  B: 'minor',
  C: 'content',
  D: 'unitPrice',
  E: 'qty1',
  F: 'unit1',
  G: 'qty2',
  H: 'unit2',
  I: 'amount',
  J: 'note',
}
/** 산출내역서 세부작업 줄에서 '=' 수식을 둘 수 있는 칸 (대분류·소분류는 묶음 이름이라 뺀다). */
export const MICE_FX_COLS = ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] as const
/** 지출상세내역 칸 → 줄 값 (ext = 덧붙은 칸). */
export const MICE_SPEND_FIELD: Record<string, 'major' | 'subtask' | 'day' | 'vendor' | 'memo' | 'amount' | 'kind' | 'pay' | 'spender' | 'approval'> = {
  B: 'major',
  C: 'subtask',
  D: 'day',
  E: 'vendor',
  F: 'memo',
  G: 'amount',
  H: 'kind',
  J: 'pay',
  K: 'spender',
  M: 'approval',
}
export const MICE_SPEND_HEADS = ['연번', '대항목', '소항목', '지출일자', '업체명', '지출내역', '지출금액(VAT 포함)', '공제방식', '원가(VAT 제외)', '결제방식', '지출자명', 'PO 발행', '품의 진행'] as const
export const APPROVAL_CHOICES = ['필요', '완료'] as const

const LABEL: PmStyle = { bold: true, bg: '#F2F2F2' }
const VALUE: PmStyle = { bold: true }
const HEAD: PmStyle = { bg: '#D9E7FD', bold: true, align: 'center' }
const SPEND_HEAD: PmStyle = { bg: '#0070C0', fg: '#FFFFFF', bold: true, align: 'center' }
const SUM: PmStyle = { bg: '#E6E6E6', bold: true }
const BLUE: PmStyle = { bg: '#0070C0', fg: '#FFFFFF', bold: true }
const NUM: PmStyle = { align: 'right' }
const CENTER: PmStyle = { align: 'center' }
const JOB: PmStyle = { bold: true, bg: '#A6C9EB' }
const GRAY: PmStyle = { fg: '#7F7F7F', size: 11 }

/** 'yyyy-mm-dd' → 'yyyy. m. d.' (엑셀 계약 기간 모양). */
export function dotDate(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '')
  return m ? `${m[1]!}. ${String(Number(m[2]))}. ${String(Number(m[3]))}.` : ''
}
export const periodText = (sday: string | null, eday: string | null) => [dotDate(sday), dotDate(eday)].filter(Boolean).join(' ~ ')

/** '담당 PM' 기본값 — 담당PM 이름들(", "), 없으면 총괄PM (팀장님 2026-12-10). */
export const miceManagerText = (info: Pick<ImcSheetMiceInfo, 'leadName' | 'extraNames'> | undefined) =>
  info ? (info.extraNames.length > 0 ? info.extraNames.join(', ') : (info.leadName ?? '')) : ''
/** 전화번호 — 일반 전화와 휴대전화가 다 있으면 " / " 로. */
export const contactPhoneText = (info: ImcSheetMiceInfo | undefined) => [info?.contactPhone, info?.contactMobile].map((x) => (x ?? '').trim()).filter(Boolean).join(' / ')
export const contactNameText = (info: ImcSheetMiceInfo | undefined) => [info?.contactName, info?.contactPosition].map((x) => (x ?? '').trim()).filter(Boolean).join(' ')

/** 저장된 세부작업 원본 → 시트 줄 (모양이 틀린 값은 빈 값). */
export function readMiceSubtasks(raw: readonly unknown[] | undefined): JobSubtask[] {
  return (raw ?? []).map((x) => {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    const str = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : o[k] === null || o[k] === undefined ? '' : String(o[k]))
    const num = (k: string) => (o[k] === null || o[k] === undefined || o[k] === '' ? null : String(o[k]))
    const row: JobSubtask = {
      major: str('major'),
      minor: str('minor'),
      face: num('face'),
      faceVatIncl: o['faceVatIncl'] === true,
      real: num('real'),
      realVatIncl: o['realVatIncl'] === true,
      content: str('content'),
      unitPrice: num('unitPrice'),
      qty1: num('qty1'),
      unit1: str('unit1'),
      qty2: num('qty2'),
      unit2: str('unit2'),
      amount: num('amount'),
      amountVatIncl: o['amountVatIncl'] === true,
      note: str('note'),
    }
    if (o['kind'] === 'adjust' || o['kind'] === 'calc') row.kind = o['kind']
    for (const k of ['mgmtRate', 'profitRate'] as const) if (typeof o[k] === 'string') row[k] = o[k]
    for (const k of ['mgmtOn', 'profitOn'] as const) if (typeof o[k] === 'boolean') row[k] = o[k]
    if (typeof o['cut'] === 'number') row.cut = o['cut']
    return row
  })
}

/** 작업 매출액(부가세 포함, 센트) — 없거나 0 이면 null. */
const salesCents = (j: Pick<ImcSheetJob, 'salesIncl'>): bigint | null => {
  const c = toCents(j.salesIncl ?? null)
  return c !== null && c > 0n ? c : null
}

/** 매출액의 공급가(job_price_ksum) — 부·포 금액을 ÷1.1 하지 않으려고 서버가 따로 내려 준다. */
const supplyCents = (j: Pick<ImcSheetJob, 'salesSupply'>): bigint | null => {
  const c = toCents(j.salesSupply ?? null)
  return c !== null && c > 0n ? c : null
}

export interface MiceJobTotals extends MiceTotals {
  adjustAmount: bigint | null
  matched: boolean
}
/** 작업 하나의 계산 칸 — 작업 창의 MICE 세부작업 시트와 같은 계산(miceCalc). */
export const miceJobTotals = (rows: readonly JobSubtask[], job: Pick<ImcSheetJob, 'salesIncl' | 'salesSupply'>): MiceJobTotals =>
  computeMiceTotals(rows, salesCents(job), supplyCents(job))

/** 같은 값이 이어지는 묶음 — 첫 줄·마지막 줄·이름 쓰는 줄(가운데). */
function groups(keys: readonly string[]): { first: boolean; last: boolean; label: boolean }[] {
  const out = keys.map(() => ({ first: true, last: true, label: true }))
  let start = 0
  for (let i = 1; i <= keys.length; i++) {
    if (i < keys.length && keys[i] !== '' && keys[i] === keys[start]) continue
    const end = i - 1
    const mid = start + Math.floor((end - start) / 2)
    for (let k = start; k <= end; k++) out[k] = { first: k === start, last: k === end, label: k === mid }
    start = i
  }
  return out
}

/* -------------------------------------------------------------------------- */
/* 산출내역서                                                                  */
/* -------------------------------------------------------------------------- */

export interface MiceEstInput {
  projectName: string
  meta?: { code: string; rest: string; state: string; archiveActive?: boolean }
  info?: ImcSheetMiceInfo
  sday: string | null
  eday: string | null
  /** 작성일시 기본값 (yyyy-mm-dd). */
  today: string
  jobs: readonly ImcSheetJob[]
  /** 작업 id → 세부작업 줄 (화면이 고치는 중인 값). */
  subs: Readonly<Record<string, readonly JobSubtask[]>>
  jobLabels?: boolean
  mayEdit: boolean
  freeValues?: Readonly<Record<string, string | undefined>>
  extraRows?: readonly ImcExtraRow[]
  hiddenRows?: readonly string[]
  now?: Date
}

const fmtRow = (id: string) => id

export function buildMiceEstGrid(input: MiceEstInput): {
  rows: GridRowModel[]
  totalsByJob: Map<string, MiceJobTotals>
  finalSum: bigint
  supplySum: bigint
} {
  const cols = [...MICE_EST_COLS]
  const { mayEdit } = input
  const empty = () => makeEmpty(cols, mayEdit)
  const rows: GridRowModel[] = []
  const push = (id: string, kind: GridRowModel['kind'], cells: Record<ColId, GridCellModel>, extra: Partial<GridRowModel> = {}) =>
    rows.push({ id, kind, fmtRow: fmtRow(id), cells, ...extra })

  // 1·2 행
  const title = empty()
  title.A = { text: '견적서 및 산출내역서', editable: false, base: { bold: true, size: 18, align: 'center' }, colspan: cols.length }
  push('me:title', 'title', title)
  if (input.meta) {
    const meta = empty()
    meta.A = { text: input.meta.code, editable: false, base: { ...GRAY, align: 'center' }, role: 'code' }
    // 완료·종료면 상태 왼쪽에 [아카이빙]·[아카이빙 풀기] 자리 (팀장님 2026-12-31 — IMC 와 같은 흐름).
    meta.B = { text: input.meta.rest, editable: false, base: GRAY, colspan: input.meta.archiveActive ? 6 : 7 }
    if (input.meta.archiveActive) meta.H = { text: '', editable: false, base: { align: 'center' }, role: 'archive' }
    meta.I = { text: '진행 상태', editable: false, base: { bold: true, align: 'right' } }
    meta.J = { text: input.meta.state, editable: false, base: { align: 'center' }, role: 'state' }
    push('me:meta', 'meta', meta)
  }
  push('me:gap0', 'gap', empty())

  // 작업별 계산 (머리 정보의 합계에도 쓴다)
  const totalsByJob = new Map<string, MiceJobTotals>()
  let finalSum = 0n
  // 공급가 합계 — 작업마다 이미 센 ① + ② + ③ (t.subtotal) 을 더한다. 총계에서 ÷1.1 로 되돌리지 않는다:
  // 세액이 10% 가 아닌 작업(영세율)에서 틀리고, 10% 인 작업에서도 끝전이 어긋난다.
  let supplySum = 0n
  for (const j of input.jobs) {
    const t = miceJobTotals(input.subs[j.id] ?? [], j)
    totalsByJob.set(j.id, t)
    finalSum += t.final
    supplySum += t.subtotal
  }

  // 머리 정보 — 왼쪽(A 이름 · B~D 값) | 오른쪽(E~F 이름 · G~J 값). 값은 기본값을 넣은 자유 칸.
  const free = (text: string): GridCellModel => ({ text, raw: text, editable: mayEdit, free: true, base: VALUE })
  const calc = (c: bigint): GridCellModel => ({ text: money(c), editable: false, base: { ...VALUE, ...NUM } })
  const info = input.info
  const pairs: [string, GridCellModel | null, string, GridCellModel | null][] = [
    ['담당 PM', free(miceManagerText(info)), '작성일시', free(dotDate(input.today))],
    ['고객사명', free(info?.customer ?? ''), '담 당 자', free(contactNameText(info))],
    ['행사명', free(input.projectName), '담당자 부서', free(info?.contactDept ?? '')],
    ['', null, '전화번호', free(contactPhoneText(info))],
    ['계약 기간', free(periodText(input.sday, input.eday)), '이메일', free(info?.contactEmail ?? '')],
    ['총수주금액(VAT 별도)', calc(supplySum), '총 마진 금액', free('')],
    ['세금계산서 발행액(VAT 포함)', calc(finalSum), '수익률', free('')],
  ]
  pairs.forEach(([l1, v1, l2, v2], i) => {
    const c = empty()
    c.A = { text: l1, editable: false, base: LABEL }
    if (v1) c.B = { ...v1, colspan: 3 }
    else c.B = { text: '', editable: false, base: {}, colspan: 3 }
    c.E = { text: l2, editable: false, base: LABEL, colspan: 2 }
    if (v2) c.G = { ...v2, colspan: 4 }
    // 행사명 줄과 그 아래 빈 줄(전화번호 줄)의 A·B 는 세로로 합친 모양, 가운데 (팀장님 2026-12-14 A6:A7·B6:B7).
    const nextEmpty = pairs[i + 1] && pairs[i + 1]![0] === '' && pairs[i + 1]![1] === null
    if (nextEmpty) {
      c.A = { ...c.A, joinBottom: true, down: 2 }
      c.B = { ...c.B!, joinBottom: true, down: 2 }
    }
    if (l1 === '' && v1 === null && i > 0) {
      c.A = { ...c.A, joinTop: true }
      c.B = { ...c.B!, joinTop: true }
    }
    push(`me:info${String(i + 1)}`, 'info', c)
  })
  push('me:gap1', 'gap', empty())

  // 표 머리 두 줄 — 위: 항목 · 산출내역 묶음, 아래: 열 이름(수식 [열 이름] 은 이 줄)
  const band = empty()
  band.A = { text: '항목', editable: false, base: HEAD, colspan: 2 }
  band.C = { text: '', editable: false, base: HEAD }
  band.D = { text: '산출내역', editable: false, base: HEAD, colspan: 5 }
  band.I = { text: '', editable: false, base: HEAD }
  band.J = { text: '', editable: false, base: HEAD }
  push('me:band', 'band1', band)
  const head = empty()
  ;['대분류', '소분류', '내용', '단가', '수량', '단위', '수량', '단위', '금액(원)', '비고'].forEach((t, i) => {
    head[cols[i]!] = { text: t, editable: false, base: HEAD }
  })
  push('me:head', 'head1', head)

  // 작업 라벨 줄은 작업이 둘 이상일 때만 (팀장님 2026-12-14).
  const labels = input.jobs.length > 1 && (input.jobLabels ?? true)
  for (const j of input.jobs) {
    const list = input.subs[j.id] ?? []
    const t = totalsByJob.get(j.id)!
    const { body } = splitMiceRows(list)
    const vatIncl = body.length > 0 && body.every((r) => !!r.amountVatIncl)
    if (labels) {
      const c = labelRowCells(cols, `${j.jobName || j.jobCode || ''}${vatIncl ? '  (금액 부·포 기준)' : ''}`, JOB)
      push(`me:job:${j.id}`, 'job', c, { jobId: j.id })
    }
    // 보이는 줄 = 계산 설정 줄을 뺀 모든 줄 (맞춤 줄 포함). index 는 job_subtasks 안 자리.
    const shown = list.map((r, i) => ({ r, i })).filter((x) => x.r.kind !== 'calc')
    const lastAdjust = list.map((r) => r.kind).lastIndexOf('adjust')
    const gA = groups(shown.map((x) => x.r.major.trim()))
    const gB = groups(shown.map((x) => (x.r.minor.trim() ? `${x.r.major.trim()}\u0001${x.r.minor.trim()}` : '')))
    shown.forEach(({ r, i }, k) => {
      const c = empty()
      const autoAdjust = i === lastAdjust && t.adjustAmount !== null
      const tip = r.kind === 'adjust' ? (autoAdjust ? '매출액 맞춤 줄 — 금액은 작업 매출액에 맞춰 자동으로 정해집니다' : '맞춤 줄') : undefined
      c.A = { text: gA[k]!.label ? r.major : '', raw: r.major, editable: mayEdit, base: CENTER, role: 'major', joinTop: !gA[k]!.first, joinBottom: !gA[k]!.last }
      c.B = { text: gB[k]!.label ? r.minor : '', raw: r.minor, editable: mayEdit, base: CENTER, role: 'minor', joinTop: !gB[k]!.first, joinBottom: !gB[k]!.last }
      c.C = { text: r.content ?? '', editable: mayEdit, base: {}, ...(tip ? { tip } : {}) }
      // 맞춤 줄 자동 단가는 지금 금액으로 다시 계산 — 원 단위 자연수 (팀장님 2026-12-14).
      const autoPrice = autoAdjust ? autoUnitPrice(t.adjustAmount, r.qty1, r.qty2) : null
      c.D = autoAdjust
        ? { text: money(autoPrice), raw: autoPrice === null ? '' : money(autoPrice).replace(/,/g, ''), editable: false, base: { ...NUM, bg: '#FFF4E5' } }
        : { text: money(toCents(r.unitPrice ?? null)), raw: r.unitPrice ?? '', editable: mayEdit, base: NUM }
      c.E = { text: r.qty1 ?? '', editable: mayEdit, base: CENTER }
      c.F = { text: r.unit1 ?? '', editable: mayEdit, base: CENTER }
      c.G = { text: r.qty2 ?? '', editable: mayEdit, base: CENTER }
      c.H = { text: r.unit2 ?? '', editable: mayEdit, base: CENTER }
      const amount = autoAdjust ? t.adjustAmount : toCents(r.amount ?? null)
      c.I = {
        text: money(amount),
        raw: autoAdjust ? undefined : (r.amount ?? ''),
        editable: mayEdit && !autoAdjust,
        base: { ...NUM, ...(r.kind === 'adjust' ? { bg: '#FFF4E5' } : {}) },
        ...(tip ? { tip } : {}),
      }
      c.J = { text: r.note ?? '', editable: mayEdit, base: {} }
      // '=' 수식도 둘 수 있다 (팀장님 2026-12-14 — =I15/E15 처럼). 수식은 서식 칸, 계산 값은 세부작업으로.
      for (const k of MICE_FX_COLS) if (c[k]!.editable) c[k] = { ...c[k]!, fx: true }
      push(`mt:${j.id}:${String(i)}`, 'mtop', c, { jobId: j.id, index: i, groupFirst: gA[k]!.first, groupLast: gA[k]!.last })
    })
    // 계산 칸
    const s = splitMiceRows(list).calc
    // 뺀 줄은 번호를 당기고, 둘 다 빼면 합계 줄은 없다 (팀장님 2026-12-14).
    const nb = miceCalcLabels(s)
    const lines: [string, bigint, PmStyle][] = [
      ['① 소계 합계', t.base, SUM],
      ...(nb.mgmt ? ([[`${nb.mgmt} 일반관리비(①x${s.mgmtRate}%)`, t.mgmt, {}]] as [string, bigint, PmStyle][]) : []),
      ...(nb.profit ? ([[`${nb.profit} 이윤((${nb.profitBase.replace(/ /g, '')})x${s.profitRate}%)`, t.profit, {}]] as [string, bigint, PmStyle][]) : []),
      ...(nb.showSubtotal ? ([[`합계(${nb.subtotalSum.replace(/ /g, '')})`, t.subtotal, SUM]] as [string, bigint, PmStyle][]) : []),
      [`${nb.vat} 부가세(10%)`, t.vat, {}],
      ['총계(부가세 포함)', t.total, BLUE],
      [t.matched ? '최종 총계 (작업 매출액)' : '최종 총계(단위 절사)', t.final, BLUE],
    ]
    lines.forEach(([label, value, st], n) => {
      const c = empty()
      c.A = { text: label, editable: false, base: { ...st, bold: true }, colspan: 8 }
      c.I = { text: money(value), editable: false, base: { ...st, ...NUM, bold: true } }
      c.J = { text: '', editable: mayEdit, free: true, base: st }
      push(`mc:${j.id}:${String(n)}`, 'mcalc', c, { jobId: j.id })
    })
  }
  if (input.jobs.length === 0) {
    const c = empty()
    c.A = { text: '작업이 없습니다 — 프로젝트에 MICE 작업을 등록하면 세부작업이 여기에 나옵니다.', editable: false, base: { fg: '#7F7F7F' }, colspan: cols.length }
    push('me:empty', 'topEmpty', c)
  }
  if (input.jobs.length > 1) {
    const c = empty()
    c.A = { text: '프로젝트 최종 총계 (작업 합계)', editable: false, base: { ...BLUE }, colspan: 8 }
    c.I = { text: money(finalSum), editable: false, base: { ...BLUE, ...NUM } }
    c.J = { text: '', editable: mayEdit, free: true, base: BLUE }
    push('me:grand', 'mcalc', c)
  }

  const out = finish(rows, cols, input)
  return { rows: out, totalsByJob, finalSum, supplySum }
}

/** 자유 행 끼우기 · 지운 빈 줄 빼기 · 자유 칸 값과 수식. */
function finish(rows: GridRowModel[], cols: string[], input: { extraRows?: readonly ImcExtraRow[]; hiddenRows?: readonly string[]; freeValues?: Readonly<Record<string, string | undefined>>; now?: Date; mayEdit: boolean }): GridRowModel[] {
  const all = [...rows]
  // 자유 행은 기준 행 바로 아래 — 기준이 다른 자유 행이면 그 행이 먼저 들어간 뒤에 (여러 번 돈다). 기준을 못 찾은 행은 다른 시트 것.
  let pending = [...(input.extraRows ?? [])]
  for (let pass = 0; pass < 50 && pending.length > 0; pass++) {
    const next: ImcExtraRow[] = []
    for (const ex of pending) {
      const at = all.findIndex((r) => r.id === ex.after)
      if (at < 0) next.push(ex)
      else all.splice(at + 1, 0, { id: ex.id, kind: 'extra', fmtRow: ex.id, cells: makeEmpty(cols, input.mayEdit) })
    }
    if (next.length === pending.length) break
    pending = next
  }
  const hidden = new Set(input.hiddenRows ?? [])
  const shown = all.filter((r) => !hidden.has(r.id))
  applyFreeValuesAndFormulas(shown, cols, input.freeValues, input.now ?? new Date())
  return shown
}

/* -------------------------------------------------------------------------- */
/* 지출상세내역                                                                */
/* -------------------------------------------------------------------------- */

export interface MiceSpendInput {
  projectName: string
  meta?: { code: string; rest: string; state: string; archiveActive?: boolean }
  info?: ImcSheetMiceInfo
  sday: string | null
  eday: string | null
  jobs: readonly ImcSheetJob[]
  spend: readonly SpendRow[]
  /** 요약(누적 사용)에 쓰는 모든 줄 — 필터로 숨긴 줄도. 없으면 spend. */
  allSpend?: readonly SpendRow[]
  /** 총 예산 = 산출내역서 최종 총계 합 (부가세 포함, 센트). */
  budgetIncl: bigint
  /** 총 예산의 공급가 합 (산출내역서의 supplySum). 없으면 budgetIncl 을 ÷1.1 한다. */
  budgetSupply?: bigint | null
  viewIncl: boolean
  jobLabels?: boolean
  mayEdit: boolean
  readAmount: (t: string) => string | null
  readDay: (t: string) => string | null
  freeValues?: Readonly<Record<string, string | undefined>>
  extraRows?: readonly ImcExtraRow[]
  hiddenRows?: readonly string[]
  now?: Date
}

/**
 * 지출 현황 — 공급가 기준이면 원가(공제 후) 합, 부·포 기준이면 지출금액 합.
 * 총 예산의 공급가는 산출내역서가 센 공급가 합(budgetSupply)을 그대로 쓴다 — 부·포 합계를 ÷1.1 하지 않는다.
 */
export function miceSpendSummary(
  rows: readonly SpendRow[],
  budgetIncl: bigint,
  viewIncl: boolean,
  budgetSupply: bigint | null = null,
): { budget: bigint; used: bigint; left: bigint } {
  const budget = viewIncl ? budgetIncl : (budgetSupply ?? splitInclusive(budgetIncl).supply)
  let used = 0n
  for (const r of rows) used += (viewIncl ? spendCents(r) : miceAfterCents(r)) ?? 0n
  return { budget, used, left: budget - used }
}

export function buildMiceSpendGrid(input: MiceSpendInput): GridRowModel[] {
  const cols = [...MICE_SPEND_COLS]
  const { mayEdit, viewIncl } = input
  const empty = () => makeEmpty(cols, mayEdit)
  const rows: GridRowModel[] = []
  const push = (id: string, kind: GridRowModel['kind'], cells: Record<ColId, GridCellModel>, extra: Partial<GridRowModel> = {}) =>
    rows.push({ id, kind, fmtRow: id, cells, ...extra })

  const title = empty()
  title.A = { text: `[예산 사용 내역] ${input.projectName}`, editable: false, base: { bold: true, size: 18, align: 'center' }, colspan: cols.length }
  push('ms:title', 'title', title)
  if (input.meta) {
    const meta = empty()
    meta.A = { text: input.meta.code, editable: false, base: { ...GRAY, align: 'center' }, role: 'code', colspan: 2 }
    meta.C = { text: input.meta.rest, editable: false, base: GRAY, colspan: input.meta.archiveActive ? 7 : 8 }
    if (input.meta.archiveActive) meta.J = { text: '', editable: false, base: { align: 'center' }, role: 'archive' }
    meta.K = { text: '진행 상태', editable: false, base: { bold: true, align: 'right' }, colspan: 2 }
    meta.M = { text: input.meta.state, editable: false, base: { align: 'center' }, role: 'state' }
    push('ms:meta', 'meta', meta)
  }
  push('ms:gap0', 'gap', empty())

  const sum = miceSpendSummary(input.allSpend ?? input.spend, input.budgetIncl, viewIncl, input.budgetSupply ?? null)
  const basis = viewIncl ? '부·포' : '공급가'
  const free = (text: string): GridCellModel => ({ text, raw: text, editable: mayEdit, free: true, base: VALUE })
  const info = input.info
  const left: [string, string][] = [
    ['담당 PM', miceManagerText(info)],
    ['고객사명', info?.customer ?? ''],
    ['행사명', input.projectName],
    ['계약기간', periodText(input.sday, input.eday)],
  ]
  const right: [string, bigint | null][] = [
    [`지출 현황 (${basis})`, null],
    ['총 예산', sum.budget],
    ['누적 사용액', sum.used],
    ['잔여 금액', sum.left],
  ]
  left.forEach(([l, v], i) => {
    const c = empty()
    c.A = { text: l, editable: false, base: LABEL, colspan: 2 }
    c.C = { ...free(v), colspan: 3 }
    const [rl, rv] = right[i]!
    if (rv === null) c.G = { text: rl, editable: false, base: { ...LABEL, align: 'center' }, colspan: 4 }
    else {
      c.G = { text: rl, editable: false, base: LABEL, colspan: 2 }
      c.I = { text: money(rv), editable: false, base: { ...VALUE, ...NUM }, colspan: 2, bad: rv < 0n }
    }
    push(`ms:info${String(i + 1)}`, 'info', c)
  })
  push('ms:gap1', 'gap', empty())

  const head = empty()
  MICE_SPEND_HEADS.forEach((t, i) => {
    head[cols[i]!] = { text: t, editable: false, base: SPEND_HEAD }
  })
  push('ms:head', 'head2', head)

  let seq = 0
  let amountTotal = 0n
  let afterTotal = 0n
  const pushSpend = (r: SpendRow) => {
    const c = empty()
    const blank = isBlankSpend(r)
    const live = mayEdit && (!r.po || !poLocked(r.po))
    const amt = spendCents(r)
    const after = miceAfterCents(r)
    amountTotal += amt ?? 0n
    afterTotal += after ?? 0n
    if (!blank) seq += 1
    const ext = r.ext
    c.A = { text: blank ? '' : String(seq), editable: false, base: CENTER }
    c.B = { text: ext?.major ?? '', editable: live, base: {}, role: 'major' }
    c.C = { text: r.subtask, editable: live, base: {}, role: 'subtask' }
    const dayIso = r.day.trim() ? input.readDay(r.day) : null
    c.D = { text: r.day, editable: live, base: CENTER, role: 'day', bad: !!r.day.trim() && !(r.iso && r.day) && !dayIso }
    c.E = { text: ext?.vendor ?? '', editable: live, base: {} }
    c.F = { text: r.memo, editable: live, base: {} }
    const amountOk = !r.amount.trim() || input.readAmount(r.amount) !== null
    c.G = { text: amt !== null ? money(amt) : r.amount, raw: r.amount, editable: live, base: NUM, bad: !amountOk }
    const exempt = !blank && (r.kind === 'wht' || r.kind === 'etc') && amt !== null && amt > 0n && deduct(amt, r.kind).tax === 0n
    c.H = {
      text: blank ? '' : exempt ? (r.kind === 'etc' ? '8.8%' : '3.3%') : deductLabel(r.kind),
      raw: blank ? '' : deductLabel(r.kind),
      editable: live,
      base: { ...CENTER, ...(blank ? {} : { bg: DEDUCT_BG[r.kind] }) },
      role: 'kind',
      ...(exempt
        ? {
            tag:
              r.kind === 'etc'
                ? { text: '과세최저한', title: '과세최저한 — 지급액 125,000원 이하의 기타소득은 공제하지 않습니다' }
                : { text: '소액부징수', title: '소액부징수 — 소득세가 1,000원 미만이면 소득세(지방소득세 포함)를 공제하지 않습니다' },
          }
        : {}),
    }
    c.I = { text: blank ? '' : money(after), editable: false, base: NUM }
    c.J = { text: ext?.pay ?? '', editable: live, base: CENTER, role: 'pay' }
    c.K = { text: ext?.spender ?? '', editable: live, base: CENTER }
    c.L = { text: '', editable: false, base: CENTER, role: blank && !mayEdit ? undefined : 'register' }
    // 품의 진행은 PO 가 승인돼도 시트에서 고친다 (PO 칸이 아니다).
    c.M = { text: ext?.approval ?? '', editable: mayEdit, base: CENTER, role: 'approval' }
    rows.push({ id: `s:${r.key}`, kind: 'spend', fmtRow: spendFmtRow(r), cells: c, spend: r })
  }
  const labels = input.jobLabels ?? input.jobs.length > 1
  if (labels && input.jobs.length > 0) {
    const known = new Set(input.jobs.map((j) => j.id))
    const gs: { id: string; title: string }[] = input.jobs.map((j) => ({ id: j.id, title: `${j.jobName || j.jobCode || ''}` }))
    if (input.spend.some((r) => !known.has(r.jobId))) gs.push({ id: '', title: '작업 미지정' })
    for (const g of gs) {
      const h = labelRowCells(cols, g.title, JOB)
      push(`sj:${g.id}`, 'spendJob', h, g.id ? { jobId: g.id } : {})
      for (const r of input.spend) if (g.id ? r.jobId === g.id : !known.has(r.jobId)) pushSpend(r)
    }
  } else {
    for (const r of input.spend) pushSpend(r)
  }
  const ssum = empty()
  ssum.A = { text: '합계', editable: false, base: { ...SUM, align: 'center' }, colspan: 6 }
  ssum.G = { text: money(amountTotal), editable: false, base: { ...SUM, ...NUM } }
  ssum.H = { text: '', editable: mayEdit, free: true, base: SUM }
  ssum.I = { text: money(afterTotal), editable: false, base: { ...SUM, ...NUM } }
  for (const k of ['J', 'K', 'L', 'M']) ssum[k] = { text: '', editable: mayEdit, free: true, base: SUM }
  push('ms:sum', 'ssum', ssum)

  return finish(rows, cols, input)
}
