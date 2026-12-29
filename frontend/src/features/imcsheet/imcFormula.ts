/**
 * IMC 업무 워크시트 수식 계산기 (팀장님 2026-12-08). 화면을 가져오지 않는다 — jest 가 그대로 시험한다(상대 경로 import 만).
 *
 * PM 시트(sheetFormula.ts)의 모든 함수·연산자에 더해, 엑셀식 셀 주소(`C5`, `$C$5`)와 범위(`C5:C10`)를 지원한다.
 * 같은 행의 `[열 이름]` 참조도 함께 지원한다.
 */
import { asNumber, isYmd, parseSheetDate, todayYmd } from '../pmsheet/sheetFormat'
import type { FormulaValue } from '../pmsheet/sheetFormula'

export { isFormula } from '../pmsheet/sheetFormula'
export type { FormulaValue } from '../pmsheet/sheetFormula'

/** 0 → 'A', 25 → 'Z', 26 → 'AA'. */
export function colIndexToLetter(idx: number): string {
  let n = idx
  let out = ''
  do {
    out = String.fromCharCode(65 + (n % 26)) + out
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return out
}

/** 'A' → 0, 'Z' → 25, 'AA' → 26. */
export function letterToColIndex(letters: string): number {
  let n = 0
  const up = letters.toUpperCase()
  for (let i = 0; i < up.length; i++) {
    n = n * 26 + (up.charCodeAt(i) - 64)
  }
  return n - 1
}

export interface CellCoord {
  col: number // 0-based
  row: number // 0-based
}

/** '$C$5' / 'C5' → { col: 2, row: 4 }. 아니면 null. */
export function parseCellRef(raw: string): CellCoord | null {
  const m = /^\$?([A-Za-z]{1,3})\$?([1-9]\d*)$/.exec(raw)
  if (!m) return null
  return { col: letterToColIndex(m[1]!), row: Number(m[2]!) - 1 }
}

type Token =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'ref'; v: string }
  | { t: 'cell'; v: CellCoord; raw: string }
  | { t: 'range'; from: CellCoord; to: CellCoord }
  | { t: 'id'; v: string }
  | { t: 'op'; v: string }

class FormulaError extends Error {}

function tokenize(src: string): Token[] {
  const out: Token[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]!
    if (/\s/.test(c)) {
      i += 1
      continue
    }
    if (/[0-9.]/.test(c)) {
      let j = i
      while (j < src.length && /[0-9.]/.test(src[j]!)) j += 1
      const n = Number(src.slice(i, j))
      if (!Number.isFinite(n)) throw new FormulaError(`숫자를 읽을 수 없습니다: ${src.slice(i, j)}`)
      out.push({ t: 'num', v: n })
      i = j
      continue
    }
    if (c === '"') {
      const j = src.indexOf('"', i + 1)
      if (j < 0) throw new FormulaError('따옴표가 닫히지 않았습니다.')
      out.push({ t: 'str', v: src.slice(i + 1, j) })
      i = j + 1
      continue
    }
    if (c === '[') {
      const j = src.indexOf(']', i + 1)
      if (j < 0) throw new FormulaError('[열 이름] 의 ] 가 없습니다.')
      out.push({ t: 'ref', v: src.slice(i + 1, j).trim() })
      i = j + 1
      continue
    }
    const two = src.slice(i, i + 2)
    if (two === '<=' || two === '>=' || two === '<>') {
      out.push({ t: 'op', v: two })
      i += 2
      continue
    }
    if ('+-*/^&=<>(),'.includes(c)) {
      out.push({ t: 'op', v: c })
      i += 1
      continue
    }
    // 엑셀 셀 주소 또는 범위: $A$1:$B$5, C5:C10, C5
    if (c === '$' || /[A-Za-z]/.test(c)) {
      const rest = src.slice(i)
      const rangeM = /^(\$?[A-Za-z]{1,3}\$?[1-9]\d*):(\$?[A-Za-z]{1,3}\$?[1-9]\d*)(?![A-Za-z0-9_(])/.exec(rest)
      if (rangeM) {
        const from = parseCellRef(rangeM[1]!)
        const to = parseCellRef(rangeM[2]!)
        if (from && to) {
          out.push({ t: 'range', from, to })
          i += rangeM[0]!.length
          continue
        }
      }
      const cellM = /^(\$?[A-Za-z]{1,3}\$?[1-9]\d*)(?![A-Za-z0-9_(])/.exec(rest)
      if (cellM) {
        const coord = parseCellRef(cellM[1]!)
        if (coord) {
          out.push({ t: 'cell', v: coord, raw: cellM[1]! })
          i += cellM[0]!.length
          continue
        }
      }
    }
    if (/[A-Za-z가-힣_]/.test(c)) {
      let j = i
      while (j < src.length && /[A-Za-z0-9가-힣_]/.test(src[j]!)) j += 1
      out.push({ t: 'id', v: src.slice(i, j).toUpperCase() })
      i = j
      continue
    }
    throw new FormulaError(`알 수 없는 글자: ${c}`)
  }
  return out
}

const toNum = (v: FormulaValue): number => {
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  if (v.trim() === '') return 0
  const n = asNumber(v)
  if (n === null) throw new FormulaError(`'${v}' 는 숫자가 아닙니다.`)
  return n
}
const tryNum = (v: FormulaValue): number | null => {
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return null
  if (v.trim() === '') return null
  return asNumber(v)
}
const toStr = (v: FormulaValue): string => (typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v))
const toBool = (v: FormulaValue): boolean => (typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : v.length > 0)

const DAY = 86_400_000
const ymdDays = (ymd: string) => Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10))) / DAY
const daysYmd = (n: number) => new Date(n * DAY).toISOString().slice(0, 10)
const asYmd = (v: FormulaValue): string | null => {
  if (typeof v !== 'string') return null
  if (isYmd(v)) return v
  const p = parseSheetDate(v, false)
  return p.ok && p.value ? p.value : null
}

function compare(a: FormulaValue, b: FormulaValue): number {
  if ((typeof a === 'string' && isYmd(a)) || (typeof b === 'string' && isYmd(b))) {
    const da = asYmd(a)
    const db = asYmd(b)
    if (da && db) return da < db ? -1 : da > db ? 1 : 0
  }
  const na = typeof a === 'number' ? a : asNumber(toStr(a))
  const nb = typeof b === 'number' ? b : asNumber(toStr(b))
  if (na !== null && nb !== null) return na - nb
  return toStr(a).localeCompare(toStr(b))
}

export interface ImcFormulaResolver {
  /** (col 0-based, row 0-based) 셀 값. 범위 밖이면 ''. */
  cell: (col: number, row: number) => FormulaValue
  /** 같은 행의 `[열 이름]` 값. */
  named?: (name: string) => FormulaValue
}

type ArgItem = { kind: 'single'; value: FormulaValue } | { kind: 'range'; values: FormulaValue[]; width: number }

class Parser {
  private i = 0
  private readonly tokens: Token[]
  private readonly resolver: ImcFormulaResolver
  private readonly now: Date

  constructor(tokens: Token[], resolver: ImcFormulaResolver, now: Date) {
    this.tokens = tokens
    this.resolver = resolver
    this.now = now
  }

  private peek(): Token | undefined {
    return this.tokens[this.i]
  }
  private isOp(v: string): boolean {
    const tk = this.peek()
    return !!tk && tk.t === 'op' && tk.v === v
  }
  private expect(v: string) {
    if (!this.isOp(v)) throw new FormulaError(`'${v}' 가 필요합니다.`)
    this.i += 1
  }

  parse(): FormulaValue {
    const v = this.comparison()
    if (this.i < this.tokens.length) throw new FormulaError('수식 끝에 남은 글자가 있습니다.')
    return v
  }

  private comparison(): FormulaValue {
    let left = this.concat()
    for (;;) {
      const tk = this.peek()
      if (!tk || tk.t !== 'op' || !['=', '<>', '<', '>', '<=', '>='].includes(tk.v)) return left
      this.i += 1
      const right = this.concat()
      const c = compare(left, right)
      left =
        tk.v === '=' ? c === 0 : tk.v === '<>' ? c !== 0 : tk.v === '<' ? c < 0 : tk.v === '>' ? c > 0 : tk.v === '<=' ? c <= 0 : c >= 0
    }
  }
  private concat(): FormulaValue {
    let left = this.additive()
    while (this.isOp('&')) {
      this.i += 1
      left = toStr(left) + toStr(this.additive())
    }
    return left
  }
  private additive(): FormulaValue {
    let left = this.term()
    for (;;) {
      if (this.isOp('+') || this.isOp('-')) {
        const sign = this.isOp('+') ? 1 : -1
        this.i += 1
        const right = this.term()
        if (typeof left === 'string' && isYmd(left)) {
          if (sign < 0 && typeof right === 'string' && isYmd(right)) left = ymdDays(left) - ymdDays(right)
          else left = daysYmd(ymdDays(left) + sign * toNum(right))
        } else left = toNum(left) + sign * toNum(right)
      } else return left
    }
  }
  private term(): FormulaValue {
    let left = this.power()
    for (;;) {
      if (this.isOp('*')) {
        this.i += 1
        left = toNum(left) * toNum(this.power())
      } else if (this.isOp('/')) {
        this.i += 1
        const d = toNum(this.power())
        if (d === 0) throw new FormulaError('0 으로 나눌 수 없습니다.')
        left = toNum(left) / d
      } else return left
    }
  }
  private power(): FormulaValue {
    const base = this.unary()
    if (this.isOp('^')) {
      this.i += 1
      return toNum(base) ** toNum(this.power())
    }
    return base
  }
  private unary(): FormulaValue {
    if (this.isOp('-')) {
      this.i += 1
      return -toNum(this.unary())
    }
    if (this.isOp('+')) {
      this.i += 1
      return toNum(this.unary())
    }
    return this.primary()
  }

  private expandRange(from: CellCoord, to: CellCoord): FormulaValue[] {
    const r0 = Math.min(from.row, to.row)
    const r1 = Math.max(from.row, to.row)
    const c0 = Math.min(from.col, to.col)
    const c1 = Math.max(from.col, to.col)
    if ((r1 - r0 + 1) * (c1 - c0 + 1) > 2000) throw new FormulaError('범위가 너무 큽니다.')
    const out: FormulaValue[] = []
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        out.push(this.resolver.cell(c, r))
      }
    }
    return out
  }

  private argItems(): ArgItem[] {
    this.expect('(')
    const list: ArgItem[] = []
    if (this.isOp(')')) {
      this.i += 1
      return list
    }
    for (;;) {
      const tk = this.peek()
      const next = this.tokens[this.i + 1]
      if (tk?.t === 'range' && next?.t === 'op' && (next.v === ',' || next.v === ')')) {
        this.i += 1
        list.push({ kind: 'range', values: this.expandRange(tk.from, tk.to), width: Math.abs(tk.to.col - tk.from.col) + 1 })
      } else {
        list.push({ kind: 'single', value: this.comparison() })
      }
      if (this.isOp(',')) {
        this.i += 1
        continue
      }
      this.expect(')')
      return list
    }
  }

  /** 범위 안의 빈 칸·글자는 무시하고 숫자만 모은다 (엑셀 SUM/AVERAGE/MIN/MAX 규칙). */
  private nums(items: ArgItem[]): number[] {
    const out: number[] = []
    for (const it of items) {
      if (it.kind === 'range') {
        for (const v of it.values) {
          const n = tryNum(v)
          if (n !== null) out.push(n)
        }
      } else {
        out.push(toNum(it.value))
      }
    }
    return out
  }

  private flatValues(items: ArgItem[]): FormulaValue[] {
    const out: FormulaValue[] = []
    for (const it of items) {
      if (it.kind === 'range') out.push(...it.values)
      else out.push(it.value)
    }
    return out
  }

  /** 계산하지 않고 인자 하나를 건너뛴다 — 같은 깊이의 ',' 또는 ')' 앞까지. */
  private skipArg() {
    let depth = 0
    while (this.i < this.tokens.length) {
      const cur = this.tokens[this.i]!
      if (cur.t === 'op' && cur.v === '(') depth++
      else if (cur.t === 'op' && cur.v === ')') {
        if (depth === 0) break
        depth--
      } else if (cur.t === 'op' && cur.v === ',' && depth === 0) break
      this.i++
    }
  }

  private primary(): FormulaValue {
    const tk = this.peek()
    if (!tk) throw new FormulaError('수식이 끝났습니다.')
    if (tk.t === 'num' || tk.t === 'str') {
      this.i += 1
      return tk.v
    }
    if (tk.t === 'cell') {
      this.i += 1
      return this.resolver.cell(tk.v.col, tk.v.row)
    }
    if (tk.t === 'range') {
      throw new FormulaError('범위(A1:B2)는 SUM·AVERAGE 같은 함수 안에서 사용해 주세요.')
    }
    if (tk.t === 'ref') {
      this.i += 1
      if (!this.resolver.named) throw new FormulaError(`열 [${tk.v}] 을(를) 찾을 수 없습니다.`)
      return this.resolver.named(tk.v)
    }
    if (tk.t === 'op' && tk.v === '(') {
      this.i += 1
      const v = this.comparison()
      this.expect(')')
      return v
    }
    if (tk.t === 'id') {
      this.i += 1
      if (tk.v === 'TRUE') return true
      if (tk.v === 'FALSE') return false
      if (tk.v === 'IFERROR') {
        this.expect('(')
        const start = this.i
        let first: FormulaValue | null = null
        let failed = false
        try {
          first = this.comparison()
        } catch {
          failed = true
          this.i = start
          this.skipArg()
        }
        this.expect(',')
        const fallback = this.comparison()
        this.expect(')')
        return failed ? fallback : (first ?? '')
      }
      switch (tk.v) {
        case 'VLOOKUP': {
          // VLOOKUP(검색할_값, 표_범위, 열_번호, [범위_검색]) — 범위_검색이 참(기본)이면 첫 열이 오름차순일 때 '그 이하의 마지막 값'.
          const [key, table, col, approx] = this.argItems()
          if (key?.kind !== 'single' || table?.kind !== 'range' || col?.kind !== 'single') throw new FormulaError('VLOOKUP(검색할_값, A1:C9 같은 표_범위, 열_번호, [범위_검색])')
          const n = Math.floor(toNum(col.value))
          if (n < 1 || n > table.width) throw new FormulaError('VLOOKUP 의 열 번호가 표 범위를 벗어났습니다.')
          const near = approx?.kind === 'single' ? toBool(approx.value) && toStr(approx.value).toUpperCase() !== 'FALSE' : true
          let found = -1
          for (let r = 0; r * table.width < table.values.length; r += 1) {
            const head = table.values[r * table.width]!
            if (toStr(head).trim() === '') continue
            const c = compare(head, key.value)
            if (near ? c <= 0 : c === 0) found = r
            if (!near && c === 0) break
            if (near && c > 0) break
          }
          if (found < 0) throw new FormulaError(`VLOOKUP: '${toStr(key.value)}' 을(를) 찾지 못했습니다.`)
          return table.values[found * table.width + n - 1]!
        }
        case 'SUM':
          return this.nums(this.argItems()).reduce((s, v) => s + v, 0)
        case 'CONCATENATE':
          return this.flatValues(this.argItems()).map(toStr).join('')
        case 'AVERAGE': {
          const xs = this.nums(this.argItems())
          if (xs.length === 0) throw new FormulaError('AVERAGE 에 숫자가 없습니다.')
          return xs.reduce((s, v) => s + v, 0) / xs.length
        }
        case 'MIN': {
          const xs = this.nums(this.argItems())
          return xs.length === 0 ? 0 : Math.min(...xs)
        }
        case 'MAX': {
          const xs = this.nums(this.argItems())
          return xs.length === 0 ? 0 : Math.max(...xs)
        }
        case 'COUNT':
          return this.nums(this.argItems()).length
        case 'COUNTA':
          return this.flatValues(this.argItems()).filter((v) => toStr(v).trim() !== '').length
        case 'ABS': {
          const [x] = this.flatValues(this.argItems())
          return Math.abs(toNum(x ?? 0))
        }
        case 'INT': {
          const [x] = this.flatValues(this.argItems())
          return Math.floor(toNum(x ?? 0))
        }
        case 'ROUND': {
          const [x, d] = this.flatValues(this.argItems())
          const p = 10 ** toNum(d ?? 0)
          return Math.round(toNum(x ?? 0) * p) / p
        }
        case 'ROUNDUP': {
          const [x, d] = this.flatValues(this.argItems())
          const p = 10 ** toNum(d ?? 0)
          const n = toNum(x ?? 0)
          return (n >= 0 ? Math.ceil(n * p) : Math.floor(n * p)) / p
        }
        case 'ROUNDDOWN': {
          const [x, d] = this.flatValues(this.argItems())
          const p = 10 ** toNum(d ?? 0)
          const n = toNum(x ?? 0)
          return (n >= 0 ? Math.floor(n * p) : Math.ceil(n * p)) / p
        }
        case 'IF': {
          // 고른 쪽만 계산한다 (엑셀·구글 시트처럼) — =IF(A1=0,0,100/A1) 이 오류가 되지 않게.
          this.expect('(')
          const test = toBool(this.comparison())
          let out: FormulaValue = ''
          for (const wanted of [true, false]) {
            if (!this.isOp(',')) break
            this.i += 1
            if (test === wanted && !this.isOp(',') && !this.isOp(')')) out = this.comparison()
            else this.skipArg()
          }
          this.expect(')')
          return out
        }
        case 'AND':
          return this.flatValues(this.argItems()).every(toBool)
        case 'OR':
          return this.flatValues(this.argItems()).some(toBool)
        case 'NOT':
          return !toBool(this.flatValues(this.argItems())[0] ?? false)
        case 'LEN':
          return toStr(this.flatValues(this.argItems())[0] ?? '').length
        case 'TODAY':
          this.argItems()
          return todayYmd(this.now)
        case 'NOW':
          this.argItems()
          return `${todayYmd(this.now)} ${String(this.now.getHours()).padStart(2, '0')}:${String(this.now.getMinutes()).padStart(2, '0')}`
        case 'HOUR': {
          const v = this.flatValues(this.argItems())[0] ?? ''
          if (typeof v === 'number') return Math.floor(v)
          const m = /(\d{1,2}):\d{2}/.exec(toStr(v))
          if (m) return Number(m[1])
          if (toStr(v).trim() === '') return 0
          return Math.floor(toNum(v))
        }
        case 'SEARCH': {
          const [n, h] = this.flatValues(this.argItems())
          const at = toStr(h ?? '').toLowerCase().indexOf(toStr(n ?? '').toLowerCase())
          return at < 0 ? '' : at + 1
        }
        case 'ISNUMBER':
          return typeof (this.flatValues(this.argItems())[0] ?? '') === 'number'
        case 'ISBLANK':
          return toStr(this.flatValues(this.argItems())[0] ?? '').trim() === ''
        case 'CONTAINS': {
          const [h, n] = this.flatValues(this.argItems())
          const needle = toStr(n ?? '').toLowerCase()
          return needle !== '' && toStr(h ?? '').toLowerCase().includes(needle)
        }
        default:
          throw new FormulaError(`모르는 함수: ${tk.v}`)
      }
    }
    throw new FormulaError(`여기에 '${tk.v}' 가 올 수 없습니다.`)
  }
}

export function evaluateImcFormula(
  text: string,
  resolver: ImcFormulaResolver,
  now: Date = new Date(),
): { ok: true; value: FormulaValue } | { ok: false; reason: string } {
  try {
    const tokens = tokenize(text.trim().slice(1))
    const value = new Parser(tokens, resolver, now).parse()
    if (typeof value === 'number' && !Number.isFinite(value)) return { ok: false, reason: '계산 결과가 숫자가 아닙니다.' }
    return { ok: true, value }
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : '수식을 계산할 수 없습니다.' }
  }
}

/**
 * 열을 옮긴 뒤 수식의 칸 주소를 따라 바꾼다 (엑셀처럼 — 팀장님 2026-12-09 '열 끌어 옮기기').
 * `map` = 옛 열 글자 → 새 열 글자. 따옴표 안 글자와 함수 이름은 건드리지 않는다. 수식(`=` 로 시작)이 아니면 그대로.
 */
/**
 * 수식 칸 주소의 행 번호를 행 ID 로 바꿔 저장한다 (대시보드, 팀장님 2026-12-14) — 위에 줄이 끼거나 빠져도
 * 엑셀처럼 주소가 따라간다. `R3` → `R⟦p:abc⟧`. `idAt(n)` 이 모르는 줄 번호는 그대로 둔다. 따옴표 안 글은 건드리지 않는다.
 */
export function encodeRowRefs(formula: string, idAt: (rowNo: number) => string | undefined): string {
  if (!formula.trimStart().startsWith('=')) return formula
  return formula
    .split(/("(?:[^"]|"")*")/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(/(?<![A-Za-z_0-9.])(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![A-Za-z_0-9(])/g, (all, d1: string, letters: string, d2: string, num: string) => {
            const id = idAt(Number(num))
            return id && !/[⟦⟧]/.test(id) ? `${d1}${letters}${d2}⟦${id}⟧` : all
          }),
    )
    .join('')
}

/** `encodeRowRefs` 를 되돌린다 — 지금 그 줄의 번호로. 없어진 줄을 가리키면 `#REF!`. */
export function decodeRowRefs(formula: string, numOf: (rowId: string) => number | undefined): string {
  if (!formula.includes('⟦')) return formula
  return formula.replace(/(\$?)([A-Za-z]{1,3})(\$?)⟦([^⟧]*)⟧/g, (_all, d1: string, letters: string, d2: string, id: string) => {
    const n = numOf(id)
    return n === undefined ? '#REF!' : `${d1}${letters}${d2}${String(n)}`
  })
}

export function remapFormulaColumns(formula: string, map: Readonly<Record<string, string>>): string {
  if (!formula.trimStart().startsWith('=')) return formula
  return formula
    .split(/("(?:[^"]|"")*")/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(/(?<![A-Za-z_0-9.])(\$?)([A-Za-z]{1,3})(\$?)(\d+|⟦[^⟧]*⟧)(?![A-Za-z_0-9(])/g, (all, d1: string, letters: string, d2: string, num: string) => {
            const to = map[letters.toUpperCase()]
            return to ? `${d1}${to}${d2}${num}` : all
          }),
    )
    .join('')
}
