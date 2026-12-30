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
 * 매출액(부가세 포함 총액)이 있으면 최종 총계 = 매출액. 매출액은 반드시 부·포 기준이어야 한다 —
 * 공급가를 넘기면 맞춤 줄이 1.1 분의 1 로 작게 풀린다. 공급가를 따로 아는 쪽(업무 워크시트)은
 * salesSupply 로 같이 넘겨서 ÷1.1 을 아예 거치지 않게 한다. 시트 맨 아래 '맞춤 줄'의 금액을
 * 자동으로 정해 총계가 매출액 이상인 가장 작은 값이 되게 한다(딱 떨어지지 않으면 근사값, 최종 총계는 매출액).
 * 맞춤 줄은 여러 개일 수 있다 (팀장님 2026-12-10): 마지막 맞춤 줄만 금액 자동, 그 위 맞춤 줄은 보통 줄처럼 고치고 ① 에 더한다.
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

/**
 * 아래 계산 칸 번호 (팀장님 2026-12-14) — 뺀 줄은 번호를 건너뛰지 않고 다음 줄이 당겨 받는다.
 * 예) 일반관리비만 빼면 ① 합계 · ② 이윤 (①) · 합계 (① + ②) · ③ 부가세, 둘 다 빼면 ① 합계 · ② 부가세 (합계 줄 없음).
 */
export function miceCalcLabels(s: Pick<MiceCalcSettings, 'mgmtOn' | 'profitOn'>) {
  const C = ['①', '②', '③', '④']
  let n = 1
  const mgmt = s.mgmtOn ? C[n++]! : null
  const profit = s.profitOn ? C[n++]! : null
  const vat = C[n]!
  return {
    mgmt,
    profit,
    vat,
    /** 이윤 계산 바탕 — '①' 또는 '① + ②'. */
    profitBase: ['①', mgmt].filter(Boolean).join(' + '),
    /** 합계 줄이 필요한가 — 둘 다 빼면 합계 = ① 이라 없앤다. */
    showSubtotal: mgmt !== null || profit !== null,
    /** 합계 줄 식 — '① + ② + ③' 등. */
    subtotalSum: ['①', mgmt, profit].filter(Boolean).join(' + '),
  }
}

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

/** 시트 줄(보통 줄) · 맞춤 줄들 · 설정 으로 나눈다. adjust = 마지막 맞춤 줄(금액 자동). */
export function splitMiceRows(rows: readonly JobSubtask[]) {
  const adjusts = rows.filter((r) => r.kind === 'adjust')
  return {
    body: rows.filter((r) => r.kind !== 'calc' && r.kind !== 'adjust'),
    adjusts,
    adjust: adjusts[adjusts.length - 1] ?? null,
    calc: readCalc(rows),
  }
}

export function joinMiceRows(body: readonly JobSubtask[], adjust: JobSubtask | readonly JobSubtask[] | null, calc: MiceCalcSettings): JobSubtask[] {
  const isDefault = JSON.stringify(calc) === JSON.stringify(DEFAULT_CALC)
  const adjusts: JobSubtask[] = adjust === null ? [] : Array.isArray(adjust) ? [...(adjust as readonly JobSubtask[])] : [adjust as JobSubtask]
  return [...body, ...adjusts.map((r) => ({ ...r, kind: 'adjust' as const })), ...(isDefault ? [] : [calcRow(calc)])]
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
 * 맞춤 줄 금액(시트 기준, 원 단위): 합계(①+②+③, 공급가)가 목표 공급가에 가장 가까워지는 금액 (같으면 큰 쪽).
 */
export function solveAdjustSubtotal(others: bigint, targetSupply: bigint, s: MiceCalcSettings, vatIncl: boolean): bigint {
  const supplyOf = (a: bigint) => (vatIncl ? splitInclusive(a).supply : a)
  const subAt = (won: bigint) => totalsFromBase(others + supplyOf(won * 100n), s).subtotal
  let lo = -((others < 0n ? -others : others) / 100n) - 1n
  let hi = targetSupply / 100n + 1n
  while (subAt(hi) < targetSupply) hi *= 2n
  while (lo < hi) {
    const mid = lo + (hi - lo) / 2n
    if (subAt(mid) >= targetSupply) hi = mid
    else lo = mid + 1n
  }
  const over = subAt(lo) - targetSupply
  const under = targetSupply - subAt(lo - 1n)
  return (under < over ? lo - 1n : lo) * 100n
}

/**
 * 시트 전체 계산 — 매출액이 있으면 맞춤 줄 금액을 정하고 최종 총계 = 매출액.
 * 돌려주는 adjustAmount 는 시트 기준(부·포면 포함가) 센트, 매출액이 없으면 null.
 */
export function computeMiceTotals(
  rows: readonly JobSubtask[],
  salesIncl: bigint | null,
  salesSupply: bigint | null = null,
): MiceTotals & { adjustAmount: bigint | null; matched: boolean } {
  const { body, adjusts, adjust, calc } = splitMiceRows(rows)
  // 마지막 맞춤 줄 말고는 모두 ① 에 그대로 더한다 (위 맞춤 줄은 사람이 넣은 금액).
  const others = [...body, ...adjusts.slice(0, -1)].reduce((a, r) => a + rowSupply(r), 0n)
  const vatIncl = body.length > 0 ? body.every((r) => !!r.amountVatIncl) : false
  // 매출액이 없으면 저장된 맞춤 줄 금액도 그대로 더한다 (작업 목록처럼 저장된 값을 보여 줄 때).
  if (salesIncl === null || salesIncl <= 0n) return { ...totalsFromBase(others + (adjust ? rowSupply(adjust) : 0n), calc), adjustAmount: null, matched: false }
  // 총계 1원 차이 없애기 (팀장님 2026-12-14) — 8.1 홈택스 방식: 매출액(포함가)의 공급가 = ÷1.1 반올림에
  // 가장 가까운 합계(①+②+③)가 되는 맞춤 금액을 고르고, 부가세 = 매출액 − 합계 로 끝전을 맞춘다 → 총계 = 매출액.
  // 매출액의 공급가 — 부른 쪽이 알려 줬으면 그 값(job_price_ksum)을 쓰고, 없을 때만 ÷1.1 로 가른다.
  // 영세율(외화·외화 환산) 작업은 세액이 0 이라 매출액 = 공급가 인데, 그걸 또 ÷1.1 하면 공급가가 1.1 분의 1 로 줄어든다.
  const targetSupply = salesSupply !== null && salesSupply > 0n ? salesSupply : splitInclusive(salesIncl).supply
  const adj = solveAdjustSubtotal(others, targetSupply, calc, vatIncl)
  const adjSupply = vatIncl ? splitInclusive(adj).supply : adj
  const t = totalsFromBase(others + adjSupply, calc)
  return { ...t, vat: salesIncl - t.subtotal, total: salesIncl, final: salesIncl, adjustAmount: adj, matched: true }
}

/** 저장 전 — 맞춤 줄 금액을 계산값으로 채운다(매출액이 없으면 맞춤 줄은 보통 줄로, 빈 맞춤 줄은 버림). */
export function finalizeMiceRows(rows: readonly JobSubtask[], salesIncl: bigint | null, centsText: (c: bigint) => string): JobSubtask[] {
  const split = splitMiceRows(rows)
  const vatIncl = split.body.length > 0 ? split.body.every((r) => !!r.amountVatIncl) : false
  const sales = salesIncl !== null && salesIncl > 0n
  // 매출액이 있는데 맞춤 줄을 손대지 않았으면 빈 맞춤 줄을 만든다 (화면에 보이던 것과 같게).
  const adjusts: JobSubtask[] =
    split.adjusts.length > 0
      ? split.adjusts
      : sales
        ? [{ major: '', minor: '', face: null, faceVatIncl: false, real: null, content: '', unit1: '', unit2: '', note: '', amountVatIncl: vatIncl, kind: 'adjust' }]
        : []
  const all = joinMiceRows(split.body, adjusts, split.calc)
  const res = computeMiceTotals(all, salesIncl)
  const lastAt = all.map((r) => r.kind).lastIndexOf('adjust')
  return all.flatMap((r, i) => {
    if (r.kind !== 'adjust') return [r]
    if (res.adjustAmount !== null) {
      if (i !== lastAt) return [r]
      const price = autoUnitPrice(res.adjustAmount, r.qty1, r.qty2)
      return [{ ...r, amount: centsText(res.adjustAmount), unitPrice: price === null ? '' : centsText(price) }]
    }
    const plain: JobSubtask = { ...r }
    delete plain.kind
    const empty = !['major', 'minor', 'content', 'unit1', 'unit2', 'note'].some((k) => String((plain as unknown as Record<string, unknown>)[k] ?? '').trim())
    return empty ? [] : [plain]
  })
}

/**
 * 금액 자동 맞춤 줄의 단가 (팀장님 2026-12-10) — 수량을 넣으면 단가 = 금액 ÷ 수량(× 둘째 수량), 원 단위 반올림(자연수, 팀장님 2026-12-14).
 * 수량이 비었거나 0 이면 null (단가 칸 비움).
 */
export function autoUnitPrice(amount: bigint | null, qty1: string | null | undefined, qty2: string | null | undefined): bigint | null {
  if (amount === null) return null
  const q1 = toCents(qty1 ?? '')
  if (q1 === null || q1 === 0n) return null
  const q2 = (qty2 ?? '').trim() === '' ? 100n : toCents(qty2 ?? '')
  if (q2 === null || q2 === 0n) return null
  // amount(센트) ÷ (q1/100 × q2/100) = amount × 10000 / (q1 × q2)
  const num = amount * 10000n
  const den = q1 * q2
  const neg = num < 0n !== den < 0n
  const a = num < 0n ? -num : num
  const d = den < 0n ? -den : den
  // 원 단위 반올림 (팀장님 2026-12-14 — 자동 계산 단가는 자연수로).
  const won = (a * 2n + d * 100n) / (d * 200n)
  return (neg ? -won : won) * 100n
}

/** MICE 세부작업 줄인가 — MICE 칸(내용·단가·금액 등)이나 맞춤 줄이 있으면 (팀장님 2026-12-10). */
export function isMiceSubtaskList(rows: readonly JobSubtask[]): boolean {
  return rows.some((r) => !!r.kind || r.content !== undefined || r.unitPrice !== undefined || r.amount !== undefined)
}
