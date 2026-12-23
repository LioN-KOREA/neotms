/**
 * 조건부 서식 — 사용자별 규칙 + 기본 규칙(날짜·시간 칸의 당일/과일, 당시/과시).
 *
 * 기획서:
 *   * 조건 모듈: 텍스트에 포함 / 포함되지 않음, 비어 있음 / 비어 있지 않음, 정확히 일치,
 *     기준일 이전 / 기준일 / 기준일 이후.
 *   * 여러 조건을 그리고(AND)/또는(OR) 로 묶는다 — 구글 시트는 맞춤 수식을 써야 하는 부분.
 *   * 규칙마다 적용할 열(범위)을 고른다.
 *   * 기본: 날짜 칸 당일 → #FF9900, 과일 → #3271EA (흰색 굵은 글씨). 시간 칸 당시/과시도 같다.
 *
 * 우선순위: 사용자 규칙(목록 위쪽이 먼저) > 기본 규칙 > 칸 꾸밈 > 행 꾸밈 > 열 꾸밈.
 * 한 칸에 사용자 규칙 여럿이 걸리면 **가장 위의 규칙 하나만** 쓴다 — 아래 규칙은 그 칸에서 통째로 무시
 * (팀장님 2026-12-03 (나)). 기본 규칙(당일/과일)은 그 규칙이 정하지 않은 속성만 채운다.
 * 맞춤 수식(2026-12-03): `=AND([업무]="번역", G<=TODAY()+1)` — sheetFormula 계산기로 같은 행을 본다.
 * 열 참조는 키로 저장한다(encodeFormula) — 열이 옮겨지거나 이름이 바뀌어도 따라간다.
 * 구글 시트처럼 조건부 서식이 손으로 칠한 서식을 이긴다 — 조건이 풀리면 원래 서식이 돌아온다.
 */
import type { PmCondClause, PmCondRule, PmStyle } from '../../apis/pmsheet.types'
import { asNumber, dayState, isYmd, parseSheetDate, todayYmd } from './sheetFormat'
import { evaluateFormula, type FormulaValue } from './sheetFormula'

export const TODAY_STYLE: PmStyle = { bg: '#FF9900', fg: '#FFFFFF', bold: true }
export const PAST_STYLE: PmStyle = { bg: '#3271EA', fg: '#FFFFFF', bold: true }

export const COND_OP_LABELS: Record<PmCondClause['op'], string> = {
  contains: '텍스트에 포함',
  notContains: '텍스트에 포함되지 않음',
  empty: '비어 있음',
  notEmpty: '비어 있지 않음',
  equals: '텍스트가 정확하게 일치함',
  dateBefore: '기준일 이전',
  dateOn: '기준일',
  dateAfter: '기준일 이후',
  formula: '맞춤 수식',
}

export const needsValue = (op: PmCondClause['op']) => op !== 'empty' && op !== 'notEmpty'
export const isFormulaOp = (op: PmCondClause['op']) => op === 'formula'
export const isDateOp = (op: PmCondClause['op']) => op === 'dateBefore' || op === 'dateOn' || op === 'dateAfter'

/**
 * 기준일. 받는 형태 (팀장님 2026-12-03):
 *   * 오늘 기준: `today`, `today+3`, `today-1`, `=today()+1`, `TODAY() - 2`, `오늘`, `내일`, `어제`
 *   * 날짜: `mmdd`, `mm/dd`, `mm-dd`, `yyyymmdd`, `yyyy-mm-dd`, `m월d일`, `m월 d일`, `mm월 dd일` …
 *     (연도가 없으면 오늘에서 가장 가까운 해 — 시트 날짜 칸과 같다)
 */
export function resolveDate(value: string | undefined, now: Date = new Date()): string | null {
  const v = (value ?? 'today').trim().replace(/^=\s*/, '')
  const word = ({ 오늘: 0, 내일: 1, 어제: -1, 모레: 2 } as Record<string, number>)[v]
  const m = /^today\s*(?:\(\s*\))?\s*([+-]\s*\d+)?$/i.exec(v)
  if (m || word !== undefined) {
    const shift = word ?? (m![1] ? Number(m![1].replace(/\s/g, '')) : 0)
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + shift)
    return todayYmd(d)
  }
  if (isYmd(v)) return v
  const p = parseSheetDate(v, true, now)
  return p.ok && p.value ? p.value : null
}

/**
 * 조건 하나. `raw` 는 저장된 값(날짜는 `YYYY-MM-DD`), `shown` 은 보이는 글자 —
 * 글자 조건은 보이는 글자로, 날짜 조건은 저장된 날짜로 본다.
 */
export function testClause(clause: PmCondClause, raw: string, shown: string, now: Date = new Date()): boolean {
  const text = shown.trim()
  const needle = (clause.value ?? '').trim()
  switch (clause.op) {
    case 'contains':
      return needle.length > 0 && text.toLowerCase().includes(needle.toLowerCase())
    case 'notContains':
      return needle.length === 0 || !text.toLowerCase().includes(needle.toLowerCase())
    case 'empty':
      return text.length === 0
    case 'notEmpty':
      return text.length > 0
    case 'equals':
      return text === needle
    case 'dateBefore':
    case 'dateOn':
    case 'dateAfter': {
      if (!isYmd(raw)) return false
      const base = resolveDate(clause.value, now)
      if (!base) return false
      return clause.op === 'dateBefore' ? raw < base : clause.op === 'dateOn' ? raw === base : raw > base
    }
    default:
      return false
  }
}

/** 칸 값을 읽는 함수: 열 키 → { raw, shown }. */
export type CellReader = (colKey: string) => { raw: string; shown: string }

/** 맞춤 수식에서 본 칸 값 — 날짜는 `YYYY-MM-DD`, 시간(`HH:MM`)은 시 숫자(9:30 → 9.5), 숫자는 숫자, 그 밖은 보이는 글자. */
function formulaValueOf(v: { raw: string; shown: string }): FormulaValue {
  const raw = v.raw
  const filled = raw.trim() !== ''
  if (!filled && v.shown === '') return ''
  if (isYmd(raw)) return raw
  const hm = /^(\d{2}):(\d{2})$/.exec(v.raw)
  if (hm) return Number(hm[1]) + Number(hm[2]) / 60
  const n = asNumber(v.raw)
  return n !== null && filled ? n : v.shown
}

/** 맞춤 수식 하나 — 계산할 수 없으면 거짓. `labels` 는 열 이름 → 열 키. */
export function testFormula(formula: string, read: CellReader, labels: ReadonlyMap<string, string>, now: Date = new Date()): boolean {
  const f = evaluableFormula(formula.trim())
  const text = f.startsWith('=') ? f : `=${f}`
  const r = evaluateFormula(
    text,
    (name) => {
      const key = keyOfRef(name, labels)
      if (!key) throw new Error(`열 [${name}] 이 없습니다.`)
      return formulaValueOf(read(key))
    },
    now,
  )
  if (!r.ok) return false
  return typeof r.value === 'boolean' ? r.value : typeof r.value === 'number' ? r.value !== 0 : r.value.trim() !== ''
}

/** 맞춤 수식(저장 글) 검사 — 틀리면 이유, 맞으면 null. 칸 값은 모두 빈 것으로 놓고 계산해 본다. */
export function formulaProblem(formula: string, labels: ReadonlyMap<string, string>): string | null {
  const t = evaluableFormula(formula.trim())
  if (!t || t === '=') return '수식을 적어 주세요. (예: =[업무]="번역" 또는 =G="번역")'
  const keys = new Set(labels.values())
  const r = evaluateFormula(t.startsWith('=') ? t : `=${t}`, (name) => {
    const key = keyOfRef(name, labels)
    if (!key || !keys.has(key)) throw new Error(name.startsWith('#') ? '지워진 열을 가리킵니다.' : `열 [${name}] 이 없습니다.`)
    return ''
  })
  return r.ok ? null : r.reason
}

/**
 * 맞춤 수식의 열 참조 저장 (팀장님 2026-12-03):
 *   * 화면에는 **입력한 모양 그대로** — 열 문자(`G`, `$G2`)로 적으면 열 문자, `[업무]` 로 적으면 열 이름.
 *   * 저장은 열의 바뀌지 않는 키로: 열 문자 → `{L|키|앞|뒤}`(앞 = `$`, 뒤 = `$2` 같은 꼬리), 열 이름 → `{N|키}`.
 *   * 다시 열면 **지금 위치의 열 문자**·**지금 이름**으로 보인다 — 열을 옮기거나 끼워 넣거나 이름을 바꿔도
 *     규칙이 같은 열을 본다(구글 시트처럼). 숨긴 열은 열 문자가 없어 `[열 이름]` 으로 보인다.
 * 따옴표 안·함수 이름(뒤에 `(`)은 건드리지 않는다. 없는 열 이름은 그대로 두어 수식 검사가 알려 준다.
 */
export interface FormulaColumns {
  /** 화면 순서의 열 키 — index 가 열 문자(A, B, …). */
  order: readonly string[]
  /** 열 이름 → 키 (숨긴 열 포함). */
  labels: ReadonlyMap<string, string>
  /** 키 → 지금 이름 (숨긴 열 포함). */
  names: ReadonlyMap<string, string>
}

function letterOf(index: number): string {
  let n = index + 1
  let out = ''
  while (n > 0) {
    const r = (n - 1) % 26
    out = String.fromCharCode(65 + r) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}
function indexOfLetter(letter: string): number {
  let n = 0
  for (const ch of letter) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** 화면 글 → 저장 글. */
export function encodeFormula(text: string, cols: FormulaColumns): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    const c = text[i]!
    if (c === '"') {
      const close = text.indexOf('"', i + 1)
      const j = close < 0 ? text.length : close + 1
      out += text.slice(i, j)
      i = j
      continue
    }
    if (c === '[') {
      const close = text.indexOf(']', i + 1)
      const j = close < 0 ? text.length : close + 1
      const name = text.slice(i + 1, close < 0 ? text.length : close).trim()
      const key = cols.labels.get(name)
      out += key ? `{N|${key}}` : text.slice(i, j)
      i = j
      continue
    }
    if (/[A-Za-z$_가-힣]/.test(c)) {
      let j = i
      while (j < text.length && /[A-Za-z0-9$_가-힣]/.test(text[j]!)) j += 1
      const word = text.slice(i, j)
      let k = j
      while (k < text.length && text[k] === ' ') k += 1
      const m = /^(\$?)([A-Za-z]{1,2})(\$?\d*)$/.exec(word)
      const key = m && text[k] !== '(' ? cols.order[indexOfLetter(m[2]!.toUpperCase())] : undefined
      // 구글식 열 전체 `$T:$T` — 같은 열이면 한 참조로 (뒤 꼬리에 `:$T` 를 남겨 보이는 모양 유지)
      let tail = m ? m[3]! : ''
      if (key && text[j] === ':') {
        const r = /^\$?([A-Za-z]{1,2})\$?\d*/.exec(text.slice(j + 1))
        if (r && r[1]!.toUpperCase() === m![2]!.toUpperCase()) {
          tail += `:${r[0]}`
          j += 1 + r[0].length
        }
      }
      out += key ? `{L|${key}|${m![1]!}|${tail}}` : word
      i = j
      continue
    }
    out += c
    i += 1
  }
  return out
}

const REF = /\{([LN])\|([^|}]+)(?:\|([^|}]*)\|([^|}]*))?\}/g

/** 저장 글 → 화면 글 (지금 열 위치·이름으로). */
export function decodeFormula(stored: string, cols: FormulaColumns): string {
  return mapOutsideQuotes(stored, (part) =>
    part.replace(REF, (_m, kind: string, key: string, pre?: string, post?: string) => {
      const at = cols.order.indexOf(key)
      const name = cols.names.get(key)
      if (kind === 'L' && at >= 0) {
        const letter = letterOf(at)
        // `$T:$T` 의 뒤쪽 열 문자도 지금 위치로
        const tail = (post ?? '').replace(/:(\$?)[A-Za-z]{1,2}/, (_x, d: string) => `:${d}${letter}`)
        return `${pre ?? ''}${letter}${tail}`
      }
      return `[${name ?? '없는 열'}]`
    }),
  )
}

/** 저장 글 → 계산기 글: 열 참조를 `[#키]` 로. */
export function evaluableFormula(stored: string): string {
  return mapOutsideQuotes(stored, (part) => part.replace(REF, (_m, _k: string, key: string) => `[#${key}]`))
}

/** 따옴표 밖 부분에만 f 를 쓴다. */
function mapOutsideQuotes(text: string, f: (part: string) => string): string {
  return text
    .split('"')
    .map((part, i) => (i % 2 === 0 ? f(part) : part))
    .join('"')
}

/** 계산기의 `[이름]` → 키: `#키` 는 그대로, 나머지는 열 이름으로. */
const keyOfRef = (name: string, labels: ReadonlyMap<string, string>) => (name.startsWith('#') ? name.slice(1) : labels.get(name))

export function testRule(
  rule: PmCondRule,
  selfKey: string,
  read: CellReader,
  now: Date = new Date(),
  labels: ReadonlyMap<string, string> = new Map(),
): boolean {
  if (rule.enabled === false || rule.clauses.length === 0) return false
  const results = rule.clauses.map((clause) => {
    if (clause.op === 'formula') return testFormula(clause.value ?? '', read, labels, now)
    const v = read(clause.column || selfKey)
    return testClause(clause, v.raw, v.shown, now)
  })
  return rule.join === 'or' ? results.some(Boolean) : results.every(Boolean)
}

/** 드롭다운에서 고른 값의 색이 있는 칸은 조건부 서식이 칸 색·글자 색을 덮지 않는다 (팀장님 2026-12-23). */
export function keepDropdownColor(cf: PmStyle | null, dropdown: { bg?: string | null; fg?: string | null } | null | undefined): PmStyle | null {
  if (!cf || !(dropdown?.bg || dropdown?.fg)) return cf
  const rest = { ...cf }
  delete rest.bg
  delete rest.fg
  return rest
}

/**
 * 한 칸에 걸리는 조건부 서식. 걸리는 사용자 규칙 중 **가장 위의 것 하나만** 쓴다(팀장님 2026-12-03).
 * 기본 규칙(당일/과일)은 그 규칙이 정하지 않은 속성만 채운다. `defaults` 가 false 면 기본 규칙을 끈다.
 */
export function conditionalStyle(args: {
  rules: PmCondRule[]
  colKey: string
  read: CellReader
  defaultKind: 'date' | 'hour' | null
  defaultState: 'today' | 'past' | 'now' | null
  defaults: boolean
  now?: Date
  /** 맞춤 수식의 `[열 이름]` → 열 키. */
  labels?: ReadonlyMap<string, string>
}): PmStyle | null {
  const layers: PmStyle[] = []
  for (const rule of args.rules) {
    const applies = rule.wholeRow || rule.columns.includes(args.colKey)
    if (applies && testRule(rule, args.colKey, args.read, args.now, args.labels)) {
      layers.push(rule.style)
      break
    }
  }
  if (args.defaults && args.defaultKind && args.defaultState) {
    layers.push(args.defaultState === 'past' ? PAST_STYLE : TODAY_STYLE)
  }
  if (layers.length === 0) return null
  const out: PmStyle = {}
  for (const layer of layers) {
    for (const [k, v] of Object.entries(layer)) {
      if (v !== null && v !== undefined && (out as Record<string, unknown>)[k] === undefined) {
        ;(out as Record<string, unknown>)[k] = v
      }
    }
  }
  return out
}

export { dayState }

/**
 * 적용할 열 요약 (팀장님 2026-12-03) — 화면 열 순서로 이어진 열은 `~`, 떨어진 열은 `·`.
 * 예: `행 전체`, `행ID·업체명`, `업체명~번역가`, `행ID~업체명·번역가~T-PO`.
 */
export function summarizeColumns(keys: readonly string[], columns: readonly { key: string; label: string }[], wholeRow?: boolean): string {
  if (wholeRow) return '행 전체'
  const idx = columns.map((c, i) => (keys.includes(c.key) ? i : -1)).filter((i) => i >= 0)
  if (idx.length === 0) return '고른 열 없음'
  const parts: string[] = []
  let start = idx[0]!
  let prev = start
  const push = () => parts.push(start === prev ? columns[start]!.label : `${columns[start]!.label}~${columns[prev]!.label}`)
  for (const i of idx.slice(1)) {
    if (i === prev + 1) {
      prev = i
      continue
    }
    push()
    start = i
    prev = i
  }
  push()
  return parts.join('·')
}

/**
 * 열 칸 누르기 (팀장님 2026-12-03 (가)) — 그냥 누르면 그 열 하나, Ctrl 은 하나씩 더하기·빼기,
 * Shift 는 마지막으로 누른 열(anchor)부터 이어서. Ctrl+Shift 는 이어진 범위를 더한다.
 */
export function pickColumns(
  order: readonly string[],
  selected: readonly string[],
  i: number,
  anchor: number | null,
  mods: { ctrl: boolean; shift: boolean },
): string[] {
  const key = order[i]!
  if (mods.shift && anchor !== null) {
    const [a, b] = anchor < i ? [anchor, i] : [i, anchor]
    const range = order.slice(a, b + 1)
    return mods.ctrl ? [...new Set([...selected, ...range])] : range
  }
  if (mods.ctrl) return selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key]
  return [key]
}
