/**
 * MICE 세부작업 시트 계산 (팀장님 2026-12-10). 같은 job.job_subtasks jsonb 에 저장된다(DB 구조 변경 없음).
 *
 *   열: 대분류 | 소분류 | 내용 | 산출내용(단가 · 수량 · 단위 [· 수량 · 단위]) | 금액(공급가 ⇄ 부·포) | 비고
 *   - 둘째 수량·단위는 넣고 뺄 수 있다(시트 단위).
 *   - 단가 ⇄ 금액 자동 계산 (팀장님 2026-12-14) — 수량(둘째 수량을 적었으면 그것까지)이 차 있을 때:
 *     단가를 넣으면 금액 = 단가 × 수량 [× 둘째 수량] (원 미만 반올림),
 *     금액을 넣으면 단가 = 금액 ÷ 수량 [÷ 둘째 수량] (원 단위 반올림, 자연수),
 *     수량·단위를 바꾸면 단가가 있으면 금액을, 단가가 비었으면 금액에서 단가를 다시 낸다.
 *     수량이 비어 있으면 아무것도 자동으로 바꾸지 않는다. 단위는 계산에 상관없다 (팀장님 2026-12-24).
 *   - 대분류 · 소분류 · 내용 빈칸 자동 채우기: 아래 줄에 값을 넣으면, 바로 위 값이 있는 줄과 그 사이의
 *     빈칸을 위 값으로 채운다. 소분류는 같은 대분류 안에서만, 내용은 같은 대분류·소분류 안에서만.
 *     아무것도 없는 빈 줄은 채우지 않는다.
 * (jest 가 바로 읽으므로 '@/' import 를 쓰지 않는다.)
 */
import type { JobSubtask } from '../../apis/neotms.types'
import { centsToText, toCents } from '../imc/imc'
import { autoUnitPrice } from './miceCalc'

export type MiceKey = 'major' | 'minor' | 'content' | 'unitPrice' | 'qty1' | 'unit1' | 'qty2' | 'unit2' | 'amount' | 'note'

/** 시트 열 차례. 둘째 수량·단위를 빼면 그 두 열이 빠진다. */
export function miceKeys(withQty2: boolean): MiceKey[] {
  return withQty2
    ? ['major', 'minor', 'content', 'unitPrice', 'qty1', 'unit1', 'qty2', 'unit2', 'amount', 'note']
    : ['major', 'minor', 'content', 'unitPrice', 'qty1', 'unit1', 'amount', 'note']
}

export const MICE_NUMERIC: ReadonlySet<MiceKey> = new Set(['unitPrice', 'qty1', 'qty2', 'amount'])
/** 빈칸 자동 채우기를 하는 열 — 왼쪽이 위 단계. */
const FILL_KEYS: readonly MiceKey[] = ['major', 'minor', 'content']

export function blankMiceRow(vatIncl = false): JobSubtask {
  return {
    major: '',
    minor: '',
    face: null,
    faceVatIncl: false,
    real: null,
    content: '',
    unitPrice: null,
    qty1: null,
    unit1: '',
    qty2: null,
    unit2: '',
    amount: null,
    amountVatIncl: vatIncl,
    note: '',
  }
}

export function miceText(row: JobSubtask, key: MiceKey): string {
  const v = (row as unknown as Record<string, unknown>)[key]
  return v === null || v === undefined ? '' : String(v)
}

/** 숫자 칸 글자 정리 — 쉼표·공백 빼고, 숫자가 아니면 null(입력 거절). 빈 글자는 ''. */
export function readMiceNumber(text: string): string | null {
  const t = text.replace(/[,\s]/g, '')
  if (t === '') return ''
  // 치는 중의 '12.' · '-' 도 받는다 — 저장할 때 cleanMiceRows 가 정리한다.
  return /^-?\d*(\.\d{0,2})?$/.test(t) ? t : null
}

/** 저장 전 정리 — 빈 줄 빼고, 숫자 칸 끝의 '.' · 홀로 남은 '-' 정리, 글자 칸 앞뒤 공백. */
export function cleanMiceRows(rows: readonly JobSubtask[]): JobSubtask[] {
  const num = (v: string | null | undefined): string | null => {
    const t = (v ?? '').replace(/\.$/, '')
    return t === '' || t === '-' ? null : t
  }
  return rows
    .filter((r) => !!r.kind || !isBlankMiceRow(r))
    .map((r) => ({
      ...r,
      major: r.major.trim(),
      minor: r.minor.trim(),
      face: null,
      real: null,
      content: (r.content ?? '').trim(),
      unitPrice: num(r.unitPrice),
      qty1: num(r.qty1),
      unit1: (r.unit1 ?? '').trim(),
      qty2: num(r.qty2),
      unit2: (r.unit2 ?? '').trim(),
      amount: num(r.amount),
      amountVatIncl: !!r.amountVatIncl,
      note: (r.note ?? '').trim(),
    }))
}

export function isBlankMiceRow(r: JobSubtask): boolean {
  return (['major', 'minor', 'content', 'unitPrice', 'qty1', 'unit1', 'qty2', 'unit2', 'amount', 'note'] as const).every(
    (k) => miceText(r, k).trim() === '',
  )
}

/** 금액 = 단가 × 수량 [× 둘째 수량], 원 미만 반올림. 단가·수량이 하나라도 비면 null. */
export function computeMiceAmount(row: JobSubtask, withQty2: boolean): string | null {
  const price = toCents(row.unitPrice)
  const q1 = toCents(row.qty1)
  if (price === null || q1 === null) return null
  let cents = price * q1 // 센트 × (수량×100)
  let scale = 100n
  if (withQty2 && (row.qty2 ?? '') !== '') {
    const q2 = toCents(row.qty2)
    if (q2 === null) return null
    cents *= q2
    scale *= 100n
  }
  // 원 단위로 반올림(0.5 올림) — 센트 = 원 × 100
  const wonScale = scale * 100n
  const neg = cents < 0n
  const a = neg ? -cents : cents
  const won = (a + wonScale / 2n) / wonScale
  return centsToText((neg ? -won : won) * 100n)
}

/**
 * 수량이 찼는가 (팀장님 2026-12-24 — 단위는 없어도 된다). 수량1 은 꼭, 둘째 수량은 열을 쓰고 적었을 때만 곱한다.
 * 찼으면 계산에 쓸 둘째 수량(안 쓰면 null), 아니면 undefined.
 */
function qtyReady(row: JobSubtask, withQty2: boolean): { qty2: string | null } | undefined {
  if (toCents(row.qty1) === null) return undefined
  const q2 = (row.qty2 ?? '').trim()
  if (!withQty2 || !q2) return { qty2: null }
  if (toCents(q2) === null) return undefined
  return { qty2: q2 }
}

/**
 * 단가 ⇄ 금액 자동 계산 (팀장님 2026-12-14). `edited` = 이번에 바뀐 칸들.
 * 단가를 고쳤으면 금액을, 금액만 고쳤으면 단가를, 수량·단위만 고쳤으면 단가가 있으면 금액·없으면 단가를 다시 낸다.
 */
export function recalcMiceRow(row: JobSubtask, withQty2: boolean, edited: ReadonlySet<MiceKey>): JobSubtask {
  const touched = ['unitPrice', 'qty1', 'qty2', 'amount'].some((k) => edited.has(k as MiceKey))
  if (!touched) return row
  const ready = qtyReady(row, withQty2)
  if (!ready) return row
  const hasPrice = toCents(row.unitPrice) !== null
  const forward = edited.has('unitPrice') || (!edited.has('amount') && hasPrice)
  if (forward) {
    if (!hasPrice && !edited.has('unitPrice')) return row
    return { ...row, amount: computeMiceAmount({ ...row, qty2: ready.qty2 }, ready.qty2 !== null) }
  }
  const amount = toCents(row.amount)
  if (amount === null) return edited.has('amount') ? { ...row, unitPrice: null } : row
  const price = autoUnitPrice(amount, row.qty1, ready.qty2)
  return { ...row, unitPrice: price === null ? null : centsToText(price) }
}

/** 금액 합계(센트) — 보이는 기준 그대로(공급가 또는 부·포). */
export function sumMiceAmount(rows: readonly JobSubtask[]): bigint {
  return rows.reduce((a, r) => a + (toCents(r.amount) ?? 0n), 0n)
}

const groupOf = (r: JobSubtask, level: number) => FILL_KEYS.slice(0, level).map((k) => miceText(r, k).trim()).join('\u0001')

/**
 * 빈칸 자동 채우기 — `changed` 의 (행, 열) 마다, 그 칸에 값이 들어왔으면 위로 올라가 값이 있는 줄을 찾고
 * 그 사이의 빈칸을 그 값으로 채운다. 위 단계 열(대분류 → 소분류 → 내용)부터 차례로 한다.
 */
export function autoFillBlanks(rows: readonly JobSubtask[], changed: readonly { r: number; key: MiceKey }[]): JobSubtask[] {
  const out = rows.map((r) => ({ ...r }))
  for (let level = 0; level < FILL_KEYS.length; level++) {
    const key = FILL_KEYS[level]!
    const at = changed.filter((x) => x.key === key).map((x) => x.r)
    for (const r of [...new Set(at)].sort((a, b) => a - b)) {
      if (!out[r] || miceText(out[r], key).trim() === '') continue
      let p = r - 1
      while (p >= 0 && miceText(out[p]!, key).trim() === '') p--
      if (p < 0) continue
      const value = miceText(out[p]!, key)
      for (let k = p + 1; k < r; k++) {
        const row = out[k]!
        if (isBlankMiceRow(row)) continue
        if (groupOf(row, level) !== groupOf(out[p]!, level)) continue
        out[k] = { ...row, [key]: value }
      }
    }
  }
  return out
}

/** 한 칸을 바꾼다 — 숫자 칸은 숫자만, 단가·수량이면 금액 다시 계산, 위 세 열이면 빈칸 자동 채우기. */
export function setMiceCell(rows: readonly JobSubtask[], r: number, key: MiceKey, text: string, withQty2: boolean, vatIncl: boolean): JobSubtask[] {
  return setMiceCells(rows, [{ r, key, text }], withQty2, vatIncl)
}

export function setMiceCells(
  rows: readonly JobSubtask[],
  edits: readonly { r: number; key: MiceKey; text: string }[],
  withQty2: boolean,
  vatIncl: boolean,
): JobSubtask[] {
  const out = rows.map((x) => ({ ...x }))
  const done: { r: number; key: MiceKey }[] = []
  /** 줄마다 바뀐 칸 — 값을 다 넣은 뒤 줄마다 한 번 단가 ⇄ 금액을 맞춘다(붙여넣기에서 단가·금액이 함께 오면 단가 기준). */
  const editedByRow = new Map<number, Set<MiceKey>>()
  for (const e of edits) {
    while (out.length <= e.r) out.push(blankMiceRow(vatIncl))
    let value: string | null = e.text
    if (MICE_NUMERIC.has(e.key)) {
      const n = readMiceNumber(e.text)
      if (n === null) continue
      value = n === '' ? null : n
    }
    out[e.r] = { ...out[e.r]!, [e.key]: value ?? (MICE_NUMERIC.has(e.key) ? null : '') }
    done.push({ r: e.r, key: e.key })
    const set = editedByRow.get(e.r) ?? new Set<MiceKey>()
    set.add(e.key)
    editedByRow.set(e.r, set)
  }
  for (const [r, keys] of editedByRow) out[r] = recalcMiceRow(out[r]!, withQty2, keys)
  return autoFillBlanks(out, done)
}

/** 붙여넣기 — 고른 칸부터 그 모양 그대로 (열이 모자라면 버린다). */
export function pasteMice(rows: readonly JobSubtask[], r: number, c: number, data: readonly (readonly string[])[], withQty2: boolean, vatIncl: boolean): JobSubtask[] {
  const keys = miceKeys(withQty2)
  const edits: { r: number; key: MiceKey; text: string }[] = []
  data.forEach((cells, i) =>
    cells.forEach((v, j) => {
      const key = keys[c + j]
      if (key) edits.push({ r: r + i, key, text: v.trim() })
    }),
  )
  return setMiceCells(rows, edits, withQty2, vatIncl)
}

/** 둘째 수량·단위 열을 넣거나 뺀다 — 빼면 그 값을 지우고 금액을 다시 계산한다. */
export function toggleQty2(rows: readonly JobSubtask[], on: boolean): JobSubtask[] {
  return rows.map((r) => {
    if (on) return r
    const next = { ...r, qty2: null, unit2: '' }
    return recalcMiceRow(next, false, new Set<MiceKey>(['qty2']))
  })
}

/** 저장된 줄에 둘째 수량·단위가 있으면 처음부터 그 열을 보인다. */
export const hasQty2 = (rows: readonly JobSubtask[]) => rows.some((r) => miceText(r, 'qty2') !== '' || miceText(r, 'unit2').trim() !== '')

/** Ctrl 로 고른 칸 비우기 — 직접 지운 것과 같게 금액을 다시 센다(setMiceCell). 금액 자동 줄(autoAt)은 글자 칸만. */
export function clearMiceCells(
  rows: readonly JobSubtask[],
  cells: readonly { r: number; c: number }[],
  keys: readonly MiceKey[],
  autoAt: number,
  withQty2: boolean,
  vatIncl: boolean,
): JobSubtask[] {
  return cells.reduce<JobSubtask[]>((acc, { r, c }) => {
    const k = keys[c]
    if (k === undefined || !acc[r]) return acc
    if (r === autoAt) return MICE_NUMERIC.has(k) ? acc : acc.map((row, i) => (i === r ? { ...row, [k]: '' } : row))
    return setMiceCell(acc, r, k, '', withQty2, vatIncl)
  }, [...rows])
}
