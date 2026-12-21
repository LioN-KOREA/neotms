/**
 * 번역 PO 일괄등록 시트의 계산 (팀장님 2026-12-17) — 한 줄 = PO 한 건.
 * 열: 작업 · 번역가 · 작업 종류 · 업무 구분 · 출발어 · 도착어 · 물량 · 기준 · 단가 · 통화 · 합계(자동).
 * 상태도 React 도 쓰지 않는 순수 함수 — jest 가 그대로 시험한다. 가져오는 것은 코드 상수뿐이다
 * (`WORK_CODE_TRANSLATION`·`UNIT_CODE_WORD`: 빈 칸의 기본값이고, 날것의 `WORK_000002` 를
 * 여기 적지 않기 위한 것이다).
 */
import { UNIT_CODE_WORD, WORK_CODE_TRANSLATION } from '../../apis/neotms.codes'

export const BULK_COL = { job: 0, translator: 1, work: 2, type: 3, slang: 4, elang: 5, volume: 6, unit: 7, price: 8, coin: 9, sum: 10 } as const

export interface BulkOption {
  /** 칸에 보이는 글. */
  label: string
  /** 서버에 보내는 값(작업·번역가는 id). */
  value: string
  /** 이 글로도 찾는다 (코드 등). */
  alt?: string[]
}

const norm = (s: string) => s.trim().toLowerCase()

/**
 * 칸 글 → 항목. 글이 같거나(대소문자 무시) 코드와 같으면 그 항목, 앞부분만 쳤고 후보가 하나뿐이면 그 항목(Tab 완성).
 * 후보가 둘 이상이거나 없으면 null.
 */
export function matchOption(text: string, options: readonly BulkOption[]): BulkOption | null {
  const t = norm(text)
  if (!t) return null
  const exact = options.filter((o) => norm(o.label) === t || norm(o.value) === t || (o.alt ?? []).some((a) => norm(a) === t))
  if (exact.length === 1) return exact[0]!
  if (exact.length > 1) return null
  const starts = options.filter((o) => norm(o.label).startsWith(t) || (o.alt ?? []).some((a) => norm(a).startsWith(t)))
  return starts.length === 1 ? starts[0]! : null
}

/** 칸을 확정할 때 쓰는 완성: 하나로 정해지면 그 항목의 글, 아니면 친 글 그대로. */
export function completeText(text: string, options: readonly BulkOption[]): string {
  const hit = matchOption(text, options)
  return hit ? hit.label : text
}

/** 같은 이름이 둘 이상인 번역가(동명이인)인가. */
export function isAmbiguous(text: string, options: readonly BulkOption[]): boolean {
  const t = norm(text)
  return !!t && options.filter((o) => norm(o.label) === t).length > 1
}

/** 숫자 칸 읽기: 쉼표·공백 뺀 뒤 소수 허용. 비어 있으면 ''(없음), 못 읽으면 null. */
export function readNumber(text: string): string | null {
  const s = text.replace(/[\s,]/g, '')
  if (s === '') return ''
  return /^\d+(\.\d+)?$/.test(s) ? s : null
}

/** 합계 = 물량 × 단가 (소수 둘째 자리까지, 어느 쪽이 비었거나 못 읽으면 ''). */
export function bulkSum(volume: string, price: string): string {
  const v = readNumber(volume)
  const p = readNumber(price)
  if (!v || !p) return ''
  const n = Math.round(Number(v) * Number(p) * 100) / 100
  return Number.isFinite(n) ? String(n) : ''
}

export interface BulkLookups {
  jobs: readonly BulkOption[]
  translators: readonly BulkOption[]
  works: readonly BulkOption[]
  types: readonly BulkOption[]
  langs: readonly BulkOption[]
  units: readonly BulkOption[]
  coins: readonly BulkOption[]
}

export interface BulkPoLine {
  rowIndex: number
  jobId: string
  translatorId: string
  workCode: string
  poType: string | null
  slang: string | null
  elang: string | null
  volume: string | null
  unitCode: string
  price: string | null
  coin: string
  sum: string | null
}

const isBlank = (cells: readonly string[]) => cells.every((c) => c.trim() === '')

/**
 * 시트 읽기. 채운 줄만 골라 PO 입력으로, 문제 있는 줄은 bad(줄 번호 → 이유).
 * 작업·번역가는 꼭 있어야 하고(번역가가 비면 등록하지 않는다), 나머지는 비우면 기본값(번역·단어·KRW)이나 작업을 따른다.
 */
export function readBulkPo(rows: readonly { cells: readonly string[] }[], lk: BulkLookups): { lines: BulkPoLine[]; bad: Map<number, string> } {
  const lines: BulkPoLine[] = []
  const bad = new Map<number, string>()
  rows.forEach((row, i) => {
    const c = row.cells
    if (isBlank(c)) return
    const job = matchOption(c[BULK_COL.job] ?? '', lk.jobs)
    if (!job) return void bad.set(i, '작업을 고르세요 (목록에 있는 작업)')
    const tText = c[BULK_COL.translator] ?? ''
    if (!tText.trim()) return void bad.set(i, '번역가가 비어 있습니다')
    if (isAmbiguous(tText, lk.translators)) return void bad.set(i, '같은 이름의 번역가가 여럿입니다 — 번역가 코드로 적어 주세요')
    const tran = matchOption(tText, lk.translators)
    if (!tran) return void bad.set(i, '번역가를 찾을 수 없습니다')
    const pick = (col: number, opts: readonly BulkOption[], what: string): BulkOption | '' | null => {
      const t = (c[col] ?? '').trim()
      if (!t) return ''
      return matchOption(t, opts) ?? (void bad.set(i, `${what} 값을 알아볼 수 없습니다`), null)
    }
    const work = pick(BULK_COL.work, lk.works, '작업 종류')
    if (work === null) return
    const type = pick(BULK_COL.type, lk.types, '업무 구분')
    if (type === null) return
    const slang = pick(BULK_COL.slang, lk.langs, '출발어')
    if (slang === null) return
    const elang = pick(BULK_COL.elang, lk.langs, '도착어')
    if (elang === null) return
    const unit = pick(BULK_COL.unit, lk.units, '기준')
    if (unit === null) return
    const coin = pick(BULK_COL.coin, lk.coins, '통화')
    if (coin === null) return
    const volume = readNumber(c[BULK_COL.volume] ?? '')
    if (volume === null) return void bad.set(i, '물량은 숫자로 적어 주세요')
    const price = readNumber(c[BULK_COL.price] ?? '')
    if (price === null) return void bad.set(i, '단가는 숫자로 적어 주세요')
    lines.push({
      rowIndex: i,
      jobId: job.value,
      translatorId: tran.value,
      workCode: work ? work.value : WORK_CODE_TRANSLATION,
      poType: type ? type.value : null,
      slang: slang ? slang.value : null,
      elang: elang ? elang.value : null,
      volume: volume || null,
      unitCode: unit ? unit.value : UNIT_CODE_WORD,
      price: price || null,
      coin: coin ? coin.value : 'KRW',
      sum: bulkSum(volume, price) || null,
    })
  })
  return { lines, bad }
}
