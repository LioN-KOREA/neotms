/**
 * MICE 세부작업 시트 계산 (팀장님 2026-12-10). 같은 job.job_subtasks jsonb 에 저장된다(DB 구조 변경 없음).
 *
 *   열: 대분류 | 소분류 | 내용 | 산출내용(단가 · 수량 · 단위 [· 수량 · 단위]) | 금액(공급가 ⇄ 부·포) | 비고
 *   - 둘째 수량·단위는 넣고 뺄 수 있다(시트 단위).
 *   - 금액 = 단가 × 수량 [× 둘째 수량] 자동 계산 (원 미만 반올림). 금액 칸에 직접 쳐서 고칠 수 있고,
 *     단가·수량을 다시 바꾸면 다시 계산된다.
 *   - 대분류 · 소분류 · 내용 빈칸 자동 채우기: 아래 줄에 값을 넣으면, 바로 위 값이 있는 줄과 그 사이의
 *     빈칸을 위 값으로 채운다. 소분류는 같은 대분류 안에서만, 내용은 같은 대분류·소분류 안에서만.
 *     아무것도 없는 빈 줄은 채우지 않는다.
 * (jest 가 바로 읽으므로 '@/' import 를 쓰지 않는다.)
 */
import type { JobSubtask } from '../../apis/neotms.types'
import { centsToText, toCents } from '../imc/imc'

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
  for (const e of edits) {
    while (out.length <= e.r) out.push(blankMiceRow(vatIncl))
    let value: string | null = e.text
    if (MICE_NUMERIC.has(e.key)) {
      const n = readMiceNumber(e.text)
      if (n === null) continue
      value = n === '' ? null : n
    }
    const row: JobSubtask = { ...out[e.r]!, [e.key]: value ?? (MICE_NUMERIC.has(e.key) ? null : '') }
    if (e.key === 'unitPrice' || e.key === 'qty1' || e.key === 'qty2') {
      row.amount = computeMiceAmount(row, withQty2)
    }
    out[e.r] = row
    done.push({ r: e.r, key: e.key })
  }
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
    return { ...next, amount: computeMiceAmount(next, false) ?? r.amount ?? null }
  })
}

/** 저장된 줄에 둘째 수량·단위가 있으면 처음부터 그 열을 보인다. */
export const hasQty2 = (rows: readonly JobSubtask[]) => rows.some((r) => miceText(r, 'qty2') !== '' || miceText(r, 'unit2').trim() !== '')
