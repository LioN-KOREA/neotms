/**
 * IMC 업무 워크시트 계산 (팀장님 2026-12-08). 화면을 가져오지 않는다 — jest 가 그대로 시험한다(상대 경로 import 만).
 *
 * 위쪽 '프로젝트 수익 관리 현황': 대분류 · 소분류 · 액면 예산 · 실 예산 · 잔액(액면 − 실). 같은 대분류가 이어지면
 *   칸을 실제로 합치지 않고 합친 것처럼만 보인다 — 이름은 묶음의 가운데 줄에 한 번, 안쪽 가로선은 지운다.
 * 아래쪽 '예산 사용내역': IMC PO + 시트에 먼저 적어 둔 줄. 지출일자 순(날짜 없는 줄은 끝).
 * 오른쪽 요약: 총 예산(액면 합) · 누적 사용 금액(지출금액 합, 공제 전) · 잔여 금액 — 부·포 기준.
 */
import type { ImcDeduct, ImcSheetJob, ImcSheetLine, ImcSheetPo } from '../../apis/imcSheet.types'
import { splitInclusive } from '../jobs/vat'
import { deduct, deductFromRate, toCents, withVat } from '../imc/imc'
import { dayLabel } from '../imc/poGrid'
import { MONEY_STATE_UNPAID } from '../../apis/neotms.codes'

/** 입력한 금액(포함가 여부)을 보기 기준(부·포 또는 공급가)으로. */
export function shownMoney(text: string | null, enteredIncl: boolean, viewIncl: boolean): bigint | null {
  const c = toCents(text)
  if (c === null) return null
  if (viewIncl) return enteredIncl ? c : withVat(c)
  return enteredIncl ? splitInclusive(c).supply : c
}

export interface TopRow {
  key: string
  jobId: string
  major: string
  minor: string
  face: bigint | null
  real: bigint | null
  /** 잔액 = 액면 − 실 (실이 비면 0 으로). 액면이 비면 null. */
  rest: bigint | null
  /** 대분류 이름을 이 줄에 쓰는가 (묶음의 가운데 줄). */
  majorLabel: boolean
  /** 같은 대분류 묶음의 첫 줄·마지막 줄 — 안쪽 가로선을 지우는 데 쓴다. */
  groupFirst: boolean
  groupLast: boolean
}

export function topRows(jobs: readonly ImcSheetJob[], viewIncl: boolean, keepBlank = false): TopRow[] {
  const rows: TopRow[] = []
  for (const j of jobs) {
    j.subtasks.forEach((s, i) => {
      if (!keepBlank && !s.major.trim() && !s.minor.trim() && !(s.face ?? '').trim() && !(s.real ?? '').trim()) return
      const face = shownMoney(s.face, s.faceVatIncl, viewIncl)
      const real = shownMoney(s.real, s.realVatIncl, viewIncl)
      rows.push({
        key: `${j.id}:${String(i)}`,
        jobId: j.id,
        major: s.major.trim(),
        minor: s.minor.trim(),
        face,
        real,
        rest: face === null ? null : face - (real ?? 0n),
        majorLabel: true,
        groupFirst: true,
        groupLast: true,
      })
    })
  }
  // 같은 대분류가 이어지는 묶음 — 빈 대분류는 묶지 않는다.
  let start = 0
  for (let i = 1; i <= rows.length; i++) {
    const same = i < rows.length && rows[i]!.major !== '' && rows[i]!.major === rows[start]!.major
    if (same) continue
    const end = i - 1
    const mid = start + Math.floor((end - start) / 2)
    for (let k = start; k <= end; k++) {
      rows[k]!.groupFirst = k === start
      rows[k]!.groupLast = k === end
      rows[k]!.majorLabel = k === mid
    }
    start = i
  }
  return rows
}

export function topTotals(rows: readonly TopRow[]): { face: bigint; real: bigint; rest: bigint } {
  let face = 0n
  let real = 0n
  for (const r of rows) {
    face += r.face ?? 0n
    real += r.real ?? 0n
  }
  return { face, real, rest: face - real }
}

/**
 * MICE 지출상세내역의 덧붙은 칸 (팀장님 2026-12-10) — 대항목·업체명·결제방식·지출자명·품의 진행.
 * PO 줄은 PO 칸(db/042)에서 읽고(품의 진행만 시트), 시트 줄은 시트 서식(imc_sheet_format)의 '<줄>:ext' 칸에 JSON 으로 둔다.
 */
export interface SpendExt {
  major: string
  vendor: string
  pay: string
  spender: string
  approval: string
}
export const EMPTY_EXT: SpendExt = { major: '', vendor: '', pay: '', spender: '', approval: '' }
export const isBlankExt = (e: SpendExt | undefined): boolean => !e || ![e.major, e.vendor, e.pay, e.spender, e.approval].some((v) => v.trim())
/** 저장된 JSON 글 → 덧붙은 칸 (모양이 틀리면 빈 값). */
export function readExt(raw: string | undefined | null): SpendExt {
  if (!raw) return { ...EMPTY_EXT }
  try {
    const o = JSON.parse(raw) as Record<string, unknown>
    const t = (k: keyof SpendExt) => (typeof o[k] === 'string' ? (o[k] as string) : '')
    return { major: t('major'), vendor: t('vendor'), pay: t('pay'), spender: t('spender'), approval: t('approval') }
  } catch {
    return { ...EMPTY_EXT }
  }
}

/** 사용내역 한 줄 — PO 줄이거나(po 있음) 시트 줄(lineId 가 있으면 저장된 줄, 없으면 아직 화면에만). */
export interface SpendRow {
  key: string
  po?: ImcSheetPo
  lineId?: string
  jobId: string
  subtask: string
  /** 칸에 보이는 글 ('mm월 dd일' 또는 아직 못 읽은 글). */
  day: string
  /** 그 글이 뜻하는 날짜 YYYY-MM-DD. */
  iso?: string
  memo: string
  amount: string
  kind: ImcDeduct
  /** MICE 시트만 — 덧붙은 칸. */
  ext?: SpendExt
}

const amountText = (t: string | null) => (t === null ? '' : t)

export function poRow(po: ImcSheetPo, lineId?: string): SpendRow {
  return {
    key: `po:${po.id}`,
    po,
    lineId,
    jobId: po.jobId,
    subtask: po.subtask ?? '',
    day: po.day ? dayLabel(po.day) : '',
    iso: po.day ?? undefined,
    memo: po.memo ?? '',
    amount: amountText(po.amount),
    kind: deductFromRate(po.rate),
    // MICE PO 는 대분류·업체명·결제방식·지출자명이 PO 에 있다 (품의 진행은 화면이 시트 칸에서 채운다).
    ...(po.major !== undefined
      ? { ext: { major: po.major ?? '', vendor: po.vendor ?? '', pay: po.payMethod ?? '', spender: po.spender ?? '', approval: '' } }
      : {}),
  }
}

export function lineRow(l: ImcSheetLine, fallbackJob: string): SpendRow {
  return {
    key: `line:${l.id}`,
    lineId: l.id,
    jobId: l.jobId ?? fallbackJob,
    subtask: l.subtask ?? '',
    day: l.day ? dayLabel(l.day) : '',
    iso: l.day ?? undefined,
    memo: l.memo ?? '',
    amount: amountText(l.amount),
    kind: l.kind,
  }
}

/** PO 와 시트 줄을 합쳐 지출일자 순으로. PO 에 이어진 줄은 PO 값으로 보인다. */
export function buildSpendRows(lines: readonly ImcSheetLine[], pos: readonly ImcSheetPo[], fallbackJob: string): SpendRow[] {
  const byId = new Map(pos.map((p) => [p.id, p]))
  const linked = new Set<string>()
  const rows: { row: SpendRow; order: string }[] = []
  for (const l of lines) {
    const po = l.poId ? byId.get(l.poId) : undefined
    if (po) linked.add(po.id)
    const row = po ? poRow(po, l.id) : lineRow(l, fallbackJob)
    rows.push({ row, order: `L${l.id.padStart(19, '0')}` })
  }
  for (const p of pos) if (!linked.has(p.id)) rows.push({ row: poRow(p), order: `P${p.id.padStart(19, '0')}` })
  return rows
    .sort((a, b) => {
      const da = a.row.iso ?? '9999-99-99'
      const db = b.row.iso ?? '9999-99-99'
      return da !== db ? (da < db ? -1 : 1) : a.order < b.order ? -1 : a.order > b.order ? 1 : 0
    })
    .map((r) => r.row)
}

/** 지출금액(센트) — 못 읽으면 null. */
export const spendCents = (r: Pick<SpendRow, 'amount'>): bigint | null => toCents(r.amount.replace(/[\s,₩원]/g, ''))

/** 공제 후 금액(센트). PO 줄은 PO 에 저장된 값, 시트 줄은 계산. */
export function afterCents(r: SpendRow): bigint | null {
  if (r.po) return toCents(r.po.after)
  const a = spendCents(r)
  return a === null ? null : deduct(a, r.kind, r.iso).after
}

/** MICE 원가 — 3.3%·8.8% 는 지출금액 그대로 (팀장님 2026-12-24, 예전에 공제 후 값으로 저장된 PO 도 같게 보인다). */
export function miceAfterCents(r: SpendRow): bigint | null {
  return r.kind === 'wht' || r.kind === 'etc' ? spendCents(r) : afterCents(r)
}

/**
 * 액면 예산을 한 군데라도 적었는가 — 대분류·소분류만 적고 금액은 비워 둔 줄은 아직 예산이 아니다.
 * 적힌 금액이 0 원이어도 적은 것으로 본다(일부러 0 을 넣은 줄).
 */
const hasFaceBudget = (jobs: readonly ImcSheetJob[]): boolean =>
  jobs.some((j) => j.subtasks.some((s) => toCents(s.face) !== null))

/** 작업 매출액 합계 (부가세 포함) — 총 예산이 기댈 곳. */
const salesInclTotal = (jobs: readonly ImcSheetJob[]): bigint => {
  let t = 0n
  for (const j of jobs) t += toCents(j.salesIncl ?? null) ?? 0n
  return t
}

/**
 * 오른쪽 요약 — 부·포 기준.
 *
 * 총 예산은 액면 예산 합계다. 다만 **액면 예산을 아직 아무 데도 안 적었으면 작업 매출액 합계로 본다**
 * (팀장님 2026-12-31). 세부작업이 없다고 해서 매출이 없는 게 아니다 — job_subtasks 는 작업을 직접 고쳐야만
 * 쓰이는 칸이라, ETL 로 들여온 작업과 LINGUISTICS 에서 바꾼 작업은 전부 빈 채로 온다. 그걸 그대로 더하면
 * 총 예산 0 · 잔여 금액 −(쓴 돈) 이 되어, 예산을 한 푼도 안 잡은 프로젝트가 초과 지출로 빨갛게 보였다.
 * MICE 산출내역서는 맞춤 줄이 매출액을 기준으로 풀려서 처음부터 이렇게 동작한다 — IMC 만 달랐다.
 *
 * 한 줄이라도 적으면 바로 적은 값의 합으로 돌아간다. 예산을 잡기 시작한 뒤의 총 예산은 잡은 만큼이지,
 * 매출액이 아니다 — 세부작업 편집창의 '매출액 − 액면 예산 합계 = 남는 금액' 이 그 차이를 보는 자리다.
 */
export function summary(jobs: readonly ImcSheetJob[], rows: readonly SpendRow[]): { budget: bigint; used: bigint; left: bigint } {
  const budget = hasFaceBudget(jobs) ? topTotals(topRows(jobs, true)).face : salesInclTotal(jobs)
  let used = 0n
  for (const r of rows) used += spendCents(r) ?? 0n
  return { budget, used, left: budget - used }
}

/** PO 상태 — 지급완료 · 일부지급 · 승인 · 미승인. */
export function poStatus(po: Pick<ImcSheetPo, 'approved' | 'moneyState'>): string {
  if (po.moneyState === '정산완료') return '지급완료'
  if (po.moneyState === '부분정산') return '일부지급'
  return po.approved ? '승인' : '미승인'
}

/** 화면에만 있는 빈 줄인가 (저장하지 않는다). */
export const isBlankSpend = (r: SpendRow): boolean =>
  !r.po && !r.subtask.trim() && !r.day.trim() && !r.memo.trim() && !r.amount.trim() && isBlankExt(r.ext)

/** 승인됐거나 정산이 진행된 PO — 시트에서 고치거나 지울 수 없다 (팀장님 2026-12-08). */
export const poLocked = (po: Pick<ImcSheetPo, 'approved' | 'moneyState'>) =>
  po.approved || ((po.moneyState ?? '') !== '' && po.moneyState !== MONEY_STATE_UNPAID)

/**
 * 우클릭 [품의 진행] 에 올릴 줄 고르기 (팀장님 2026-12-31) — 여러 줄을 고르면 PO 없는 줄·이미 '완료' 인 줄은 빼고 몇 줄인지 알린다.
 * 한 줄만이면 '완료' 여도 다시 올릴 수 있다. 빈 줄은 세지 않는다.
 */
export function approvalPick(rows: readonly SpendRow[]): { ids: string[]; done: number; noPo: number } {
  const used = rows.filter((r) => !isBlankSpend(r))
  const isDone = (r: SpendRow) => (r.ext?.approval ?? '').replace(/\s/g, '') === '완료'
  const many = used.length > 1
  const ids = used.filter((r) => r.po && !(many && isDone(r))).map((r) => r.po!.id)
  return { ids: [...new Set(ids)], done: many ? used.filter(isDone).length : 0, noPo: used.filter((r) => !r.po && !isDone(r)).length }
}
