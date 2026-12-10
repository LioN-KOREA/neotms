/**
 * MICE 세부작업 시트 아래 계산 칸 (팀장님 2026-12-10).
 *
 *   ① 합계                       = 세부작업 금액 합계 (공급가 기준 — 부·포로 넣은 줄은 공급가로 바꿔 더함)
 *   ② 일반관리비 (① × 5%)          — % 고칠 수 있음, ✕ 로 뺄 수 있음
 *   ③ 이윤 ((① + ②) × 10%)        — % 고칠 수 있음, ✕ 로 뺄 수 있음
 *   합계 (① + ② + ③)
 *   ④ 부가세 (10%)                 = 홈택스 방식(원 미만 반올림, vatOf)
 *   총계 (부가세 포함)              = ① + ② + ③ + ④
 *   최종 총계 (단위 절사)           = 총계를 천·만·십만 아래 절사 (없음이 기본)
 *
 * 매출액(부가세 포함 총액)이 있으면 최종 총계 = 매출액. 시트 맨 아래 '맞춤 줄'(지울 수 없음)의 금액을
 * 자동으로 정해 총계가 매출액 이상인 가장 작은 값이 되게 한다(딱 떨어지지 않으면 근사값, 최종 총계는 매출액).
 *
 * 설정(%·뺀 줄·절사 단위)과 맞춤 줄은 같은 job_subtasks 배열 안 kind 'calc' · 'adjust' 줄로 저장한다(DB 구조 변경 없음).
 * (jest 가 바로 읽으므로 '@/' import 를 쓰지 않는다.)
 */
import type { JobSubtask } from '../../apis/neotms.types'
import { splitInclusive, vatOf } from '../jobs/vat'
import { toCents } from '../imc/imc'

export type CutUnit = 0 | 1000 | 10000 | 100000

export interface MiceCalcSettings {
  mgmtRate: string
  profitRate: string
  mgmtOn: boolean
  profitOn: boolean
  cut: CutUnit
}

export const DEFAULT_CALC: MiceCalcSettings = { mgmtRate: '5', profitRate: '10', mgmtOn: true, profitOn: true, cut: 0 }

/** 설정 줄 → 설정. 없으면 기본값. */
export function readCalc(rows: readonly JobSubtask[]): MiceCalcSettings {
  const c = rows.find((r) => r.kind === 'calc')
  if (!c) return DEFAULT_CALC
  const cut = [0, 1000, 10000, 100000].includes(c.cut ?? 0) ? ((c.cut ?? 0) as CutUnit) : 0
  return {
    mgmtRate: c.mgmtRate ?? DEFAULT_CALC.mgmtRate,
    profitRate: c.profitRate ?? DEFAULT_CALC.profitRate,
    mgmtOn: c.mgmtOn ?? true,
    profitOn: c.profitOn ?? true,
    cut,
  }
}

/** 설정 → 저장할 설정 줄. */
export function calcRow(s: MiceCalcSettings): JobSubtask {
  return {
    kind: 'calc',
    major: '',
    minor: '',
    face: null,
    faceVatIncl: false,
    real: null,
    mgmtRate: s.mgmtRate,
    profitRate: s.profitRate,
    mgmtOn: s.mgmtOn,
    profitOn: s.profitOn,
    cut: s.cut,
  }
}

/** 시트 줄(보통 줄) · 맞춤 줄 · 설정 으로 나눈다. */
export function splitMiceRows(rows: readonly JobSubtask[]) {
  return {
    body: rows.filter((r) => r.kind !== 'calc' && r.kind !== 'adjust'),
    adjust: rows.find((r) => r.kind === 'adjust') ?? null,
    calc: readCalc(rows),
  }
}

export function joinMiceRows(body: readonly JobSubtask[], adjust: JobSubtask | null, calc: MiceCalcSettings): JobSubtask[] {
  const isDefault = JSON.stringify(calc) === JSON.stringify(DEFAULT_CALC)
  return [...body, ...(adjust ? [adjust] : []), ...(isDefault ? [] : [calcRow(calc)])]
}

/** 줄 금액의 공급가(센트). */
export function rowSupply(r: JobSubtask): bigint {
  const a = toCents(r.amount)
  if (a === null) return 0n
  return r.amountVatIncl ? splitInclusive(a).supply : a
}

/** base(센트) × rate% — 원 미만 반올림. rate 가 숫자가 아니면 0. */
export function percentOf(base: bigint, rate: string): bigint {
  const r = toCents(rate) // rate × 100
  if (r === null) return 0n
  const num = base * r // 센트 × rate × 100
  const den = 10000n * 100n // → 원
  const neg = num < 0n
  const a = neg ? -num : num
  const won = (a + den / 2n) / den
  return (neg ? -won : won) * 100n
}

export interface MiceTotals {
  base: bigint
  mgmt: bigint
  profit: bigint
  subtotal: bigint
  vat: bigint
  total: bigint
  final: bigint
}

/** ① 합계(공급가, 센트)에서 아래 칸들을 낸다. */
export function totalsFromBase(base: bigint, s: MiceCalcSettings): MiceTotals {
  const mgmt = s.mgmtOn ? percentOf(base, s.mgmtRate) : 0n
  const profit = s.profitOn ? percentOf(base + mgmt, s.profitRate) : 0n
  const subtotal = base + mgmt + profit
  const vat = vatOf(subtotal)
  const total = subtotal + vat
  return { base, mgmt, profit, subtotal, vat, total, final: cutDown(total, s.cut) }
}

/** 단위 아래 절사 (센트). 0 이면 그대로. */
export function cutDown(cents: bigint, unit: CutUnit): bigint {
  if (unit === 0) return cents
  const u = BigInt(unit) * 100n
  return cents >= 0n ? (cents / u) * u : -((-cents + u - 1n) / u) * u
}

/**
 * 맞춤 줄 금액(시트 기준 — 부·포면 포함가) 찾기: 총계 ≥ 목표(매출액, 부가세 포함 센트)인 가장 작은 원 단위 금액.
 * 총계는 맞춤 줄 금액이 늘면 줄지 않으므로 이분 탐색.
 */
export function solveAdjust(others: bigint, target: bigint, s: MiceCalcSettings, vatIncl: boolean): bigint {
  const supplyOf = (a: bigint) => (vatIncl ? splitInclusive(a).supply : a)
  const totalAt = (a: bigint) => totalsFromBase(others + supplyOf(a), s).total
  // 원 단위로 셈. lo 는 ① 이 0 이하가 되는 금액(총계 < 목표), hi 는 총계 ≥ 목표가 될 때까지 늘린다.
  let lo = -((others < 0n ? -others : others) / 100n) - 1n
  let hi = target / 100n + 1n
  while (totalAt(hi * 100n) < target) hi *= 2n
  while (lo < hi) {
    const mid = lo + (hi - lo) / 2n
    if (totalAt(mid * 100n) >= target) hi = mid
    else lo = mid + 1n
  }
  return lo * 100n
}

/**
 * 시트 전체 계산 — 매출액이 있으면 맞춤 줄 금액을 정하고 최종 총계 = 매출액.
 * 돌려주는 adjustAmount 는 시트 기준(부·포면 포함가) 센트, 매출액이 없으면 null.
 */
export function computeMiceTotals(rows: readonly JobSubtask[], salesIncl: bigint | null): MiceTotals & { adjustAmount: bigint | null; matched: boolean } {
  const { body, adjust, calc } = splitMiceRows(rows)
  const others = body.reduce((a, r) => a + rowSupply(r), 0n)
  const vatIncl = body.length > 0 ? body.every((r) => !!r.amountVatIncl) : false
  // 매출액이 없으면 저장된 맞춤 줄 금액도 그대로 더한다 (작업 목록처럼 저장된 값을 보여 줄 때).
  if (salesIncl === null || salesIncl <= 0n) return { ...totalsFromBase(others + (adjust ? rowSupply(adjust) : 0n), calc), adjustAmount: null, matched: false }
  const adj = solveAdjust(others, salesIncl, calc, vatIncl)
  const adjSupply = vatIncl ? splitInclusive(adj).supply : adj
  const t = totalsFromBase(others + adjSupply, calc)
  return { ...t, final: salesIncl, adjustAmount: adj, matched: true }
}

/** 저장 전 — 맞춤 줄 금액을 계산값으로 채운다(매출액이 없으면 맞춤 줄은 보통 줄로, 빈 맞춤 줄은 버림). */
export function finalizeMiceRows(rows: readonly JobSubtask[], salesIncl: bigint | null, centsText: (c: bigint) => string): JobSubtask[] {
  const split = splitMiceRows(rows)
  const vatIncl = split.body.length > 0 ? split.body.every((r) => !!r.amountVatIncl) : false
  const sales = salesIncl !== null && salesIncl > 0n
  // 매출액이 있는데 맞춤 줄을 손대지 않았으면 빈 맞춤 줄을 만든다 (화면에 보이던 것과 같게).
  const adjust: JobSubtask | null =
    split.adjust ?? (sales ? { major: '', minor: '', face: null, faceVatIncl: false, real: null, content: '', unit1: '', unit2: '', note: '', amountVatIncl: vatIncl, kind: 'adjust' } : null)
  const all = joinMiceRows(split.body, adjust, split.calc)
  const res = computeMiceTotals(all, salesIncl)
  return all.flatMap((r) => {
    if (r.kind !== 'adjust') return [r]
    if (res.adjustAmount !== null) return [{ ...r, amount: centsText(res.adjustAmount) }]
    const plain: JobSubtask = { ...r }
    delete plain.kind
    const empty = !['major', 'minor', 'content', 'unit1', 'unit2', 'note'].some((k) => String((plain as unknown as Record<string, unknown>)[k] ?? '').trim())
    return empty ? [] : [plain]
  })
}

/** MICE 세부작업 줄인가 — MICE 칸(내용·단가·금액 등)이나 맞춤 줄이 있으면 (팀장님 2026-12-10). */
export function isMiceSubtaskList(rows: readonly JobSubtask[]): boolean {
  return rows.some((r) => !!r.kind || r.content !== undefined || r.unitPrice !== undefined || r.amount !== undefined)
}
