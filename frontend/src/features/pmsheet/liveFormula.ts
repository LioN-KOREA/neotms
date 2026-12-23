/**
 * PM·영업 워크시트의 '남는 수식' (팀장님 2026-12-23, 구글 스프레드시트처럼) — 직접 추가한 열과 빈 줄.
 *
 * 저장할 때 칸 주소를 `⟦열 키|행 id⟧` 로 바꾼다. 열을 옮기거나 숨겨도, 행을 끼우거나 옮겨도 같은 칸을 가리킨다.
 * 행 id 는 작업 id, 빈 줄은 `r:<rid>`. 화면에서는 지금 보이는 주소(A1)로 풀어 보여 주고, 계산은 저장된 자리 순서로 한다.
 */
import { evaluateImcFormula } from '../imcsheet/imcFormula'
import { asNumber } from './sheetFormat'

const TOKEN = /⟦([^⟧|]*)\|([^⟧]*)⟧/g
/** 건드리지 않는 조각 — 따옴표 글과 이미 바꾼 주소. */
const SKIP = /("(?:[^"]|"")*"|⟦[^⟧]*⟧)/
const REF = /(?<![A-Za-z_0-9.가-힣])\$?([A-Za-z]{1,3})\$?(\d+)(?:\s*:\s*\$?([A-Za-z]{1,3})\$?(\d+))?(?![A-Za-z_0-9(])|\[([^\]]*)\]/g

export const isLive = (stored: string): boolean => stored.startsWith('=') && stored.includes('⟦')
export const refToken = (colKey: string, rowId: string): string => `⟦${colKey}|${rowId}⟧`

const colNo = (letters: string): number => [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
const colLetters = (i: number): string => (i < 0 ? '' : colLetters(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)))

export interface EncodeContext {
  /** 보이는 열 순서(0 = A)의 열 키. */
  colKey: (index: number) => string | undefined
  /** 화면 왼쪽 번호의 행 id. */
  rowId: (rowNo: number) => string | undefined
  /** `[열 이름]` — 수식 칸과 같은 행의 주소. 없는 열이면 undefined. */
  named: (label: string) => string | undefined
  /** 정렬 중이면 범위를 보이는 칸 하나하나로 펼친다 (저장 순서와 화면 순서가 달라서). */
  expand: boolean
}

/** 친 수식 → 저장할 글. 없는 칸을 가리키면 이유. */
export function encodeFormula(text: string, ctx: EncodeContext): { ok: true; text: string } | { ok: false; reason: string } {
  let bad = ''
  const one = (col: number, row: number, shown: string): string => {
    const key = ctx.colKey(col)
    const id = key === undefined ? undefined : ctx.rowId(row)
    if (key === undefined || id === undefined) {
      bad ||= `'${shown}' 칸이 없습니다.`
      return shown
    }
    return refToken(key, id)
  }
  const out = text
    .trim()
    .split(SKIP)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(REF, (all, c1?: string, r1?: string, c2?: string, r2?: string, name?: string) => {
            if (name !== undefined) {
              const token = ctx.named(name)
              if (!token) bad ||= `열 [${name}] 이 없습니다.`
              return token ?? all
            }
            const a = { col: colNo(c1!), row: Number(r1) }
            if (c2 === undefined) return one(a.col, a.row, all)
            const b = { col: colNo(c2), row: Number(r2) }
            if (!ctx.expand) return `${one(a.col, a.row, all)}:${one(b.col, b.row, all)}`
            const list: string[] = []
            for (let row = Math.min(a.row, b.row); row <= Math.max(a.row, b.row) && !bad; row += 1) {
              for (let col = Math.min(a.col, b.col); col <= Math.max(a.col, b.col); col += 1) list.push(one(col, row, all))
            }
            return list.join(',')
          }),
    )
    .join('')
  return bad ? { ok: false, reason: bad } : { ok: true, text: out }
}

/**
 * 저장한 글 → 화면 주소. 번호를 모르면: 'hidden'(숨김·필터) 이면 토큰 그대로 두고(다시 저장해도 안 바뀌게),
 * 없어진 칸이면 `#REF!`.
 */
export function decodeFormula(stored: string, col: (key: string) => number | 'hidden' | undefined, row: (id: string) => number | 'hidden' | undefined): string {
  if (!stored.includes('⟦')) return stored
  return stored.replace(TOKEN, (all, key: string, id: string) => {
    const c = col(key)
    const r = row(id)
    if (c === undefined || r === undefined) return '#REF!'
    return c === 'hidden' || r === 'hidden' ? all : `${colLetters(c)}${String(r)}`
  })
}

/** 어떤 수식도 가리키지 않는 빈 줄 번호를 뗀다 — 안 떼면 새 작업이 그 빈 줄을 계속 건너뛴다. 바뀐 것이 없으면 null. */
export function dropUnusedRids<T extends { rid?: string; values: Record<string, string> }>(rows: readonly T[], cellValues: Iterable<string>): T[] | null {
  const used = new Set<string>()
  for (const text of [...cellValues, ...rows.flatMap((r) => Object.values(r.values))]) {
    for (const hit of text.matchAll(TOKEN)) used.add(hit[2]!)
  }
  if (!rows.some((r) => r.rid && !used.has(`r:${r.rid}`))) return null
  return rows.map((r) => {
    if (!r.rid || used.has(`r:${r.rid}`)) return r
    const copy = { ...r }
    delete copy.rid
    return copy
  })
}

export interface LiveGrid {
  /** 숨긴 열까지 모든 열 키. */
  cols: readonly string[]
  /** 저장된 자리 순서의 행 id. */
  rows: readonly string[]
  /** 그 칸에 저장된 글. */
  stored: (rowId: string, colKey: string) => string
  /** 계산 결과의 글 모양. */
  format: (value: number | string | boolean) => string
}

export interface LiveValue {
  text: string
  error?: string
}

/** 칸 값 계산기 — 남는 수식은 따라 계산하고(한 번 계산한 칸은 기억), 서로 도는 수식은 오류. */
export function liveEvaluator(grid: LiveGrid): (rowId: string, colKey: string) => LiveValue {
  const memo = new Map<string, LiveValue>()
  const busy = new Set<string>()
  const colIndex = new Map(grid.cols.map((c, i) => [c, i]))
  const rowIndex = new Map(grid.rows.map((r, i) => [r, i]))
  const value = (rowId: string, colKey: string): LiveValue => {
    const stored = grid.stored(rowId, colKey)
    if (!isLive(stored)) return { text: stored }
    const key = `${rowId}|${colKey}`
    const done = memo.get(key)
    if (done) return done
    if (busy.has(key)) return { text: '#오류', error: '수식이 자기 자신을 가리킵니다.' }
    busy.add(key)
    let cause = ''
    const a1 = decodeFormula(
      stored,
      (k) => colIndex.get(k),
      (id) => {
        const i = rowIndex.get(id)
        return i === undefined ? undefined : i + 1
      },
    )
    const res = a1.includes('#REF!')
      ? { ok: false as const, reason: '없어진 칸을 가리킵니다 (#REF!).' }
      : evaluateImcFormula(a1, {
          cell: (c, r) => {
            const row = grid.rows[r]
            const col = grid.cols[c]
            if (row === undefined || col === undefined) return ''
            const v = value(row, col)
            if (v.error) {
              cause = v.error
              throw new Error(v.error)
            }
            return v.text.trim() === '' ? '' : (asNumber(v.text) ?? v.text)
          },
          named: () => '',
        })
    busy.delete(key)
    const error = res.ok ? '' : cause || res.reason
    const out: LiveValue = res.ok ? { text: grid.format(res.value) } : { text: error.includes('#REF!') ? '#REF!' : '#오류', error }
    memo.set(key, out)
    return out
  }
  return value
}
