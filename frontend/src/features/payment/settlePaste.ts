/**
 * 정산 등록 — 붙여넣기 풀기·값 맞추기 (팀장님 2026-12-07, 2026-12-15 거래처명 열). 가져오는 것이 없다 — jest 가 그대로 시험한다.
 *
 * 엑셀·구글 시트에서 복사하면 탭으로 칸, 줄바꿈으로 줄이 나뉜 글이 온다. 열 순서는 PRCODE · 거래처명 · 정산 유형 · 정산일 · 정산액.
 *   * PRCODE 는 없어도 된다 — 그러면 거래처명으로 업체 정산이 된다 (팀장님 2026-12-15). 둘 다 비면 문제 줄.
 *   * 정산액은 부가세 포함가.
 *   * 정산 유형: 비슷한 말은 맞춘다 (팀장님 결정) — 카드·신용카드·법인카드 → 카드결제, 송금·계좌·이체·입금·현금 → 계좌송금.
 *   * 정산일: 2026-12-07 · 2026.12.07 · 2026. 12. 7. · 2026/12/7 · 20261207 · 12/7 · 12.7 · 12-7 · 1207(mmdd) (해는 올해) · 엑셀 날짜 숫자(45998).
 *            뒤에 요일이 붙어 있어도 된다 (팀장님 2026-12-07): 12/7(월) · 2026-12-07 (Mon) · 12.07 월요일 · 1207（월） · 12/7 Mon.
 *   * 정산액: 1,234,000 · ₩1,234,000 · 1234000원 · 1,234.5 — 쉼표·통화 기호·'원' 을 뗀다.
 */

export const SETTLE_COLUMNS = ['PRCODE', '거래처명', '정산 유형', '정산일', '정산액'] as const
export type Cells = [string, string, string, string, string]
export const COL = { code: 0, customer: 1, method: 2, day: 3, amount: 4 } as const

export const emptyCells = (): Cells => ['', '', '', '', '']

/** 붙여넣은 글 → 줄·칸. 끝의 빈 줄은 버린다. 따옴표로 묶인 칸(줄바꿈 포함)도 푼다. */
export function parseClipboard(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const src = text.replace(/\r\n?/g, '\n')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === '\t') {
      row.push(cell)
      cell = ''
    } else if (ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  row.push(cell)
  rows.push(row)
  while (rows.length && rows[rows.length - 1]!.every((c) => c.trim() === '')) rows.pop()
  return rows.map((r) => r.map((c) => c.trim()))
}

/** 붙여넣기를 (row, col) 자리부터 덮어쓴다. 모자라면 줄을 늘린다. */
export function pasteInto(grid: readonly Cells[], row: number, col: number, text: string): Cells[] {
  const data = parseClipboard(text)
  const next = grid.map((r) => [...r] as Cells)
  data.forEach((cells, i) => {
    const at = row + i
    while (next.length <= at) next.push(emptyCells())
    cells.forEach((v, j) => {
      const c = col + j
      if (c < SETTLE_COLUMNS.length) next[at]![c] = v
    })
  })
  return next
}

/** 첫 줄이 머리글(PRCODE·정산 유형 …)이면 true — 머리글까지 복사한 경우 뺀다. */
export const isHeaderRow = (cells: readonly string[]): boolean =>
  /^(prcode|prj ?code|프로젝트 ?코드)$/i.test((cells[0] ?? '').trim()) || /^(거래처명?|업체명?|고객사명?)$/.test((cells[1] ?? '').trim())

export function normalizeMethod(raw: string): '카드결제' | '계좌송금' | null {
  const s = raw.replace(/\s+/g, '')
  if (!s) return null
  if (/카드|card/i.test(s)) return '카드결제'
  if (/송금|계좌|이체|입금|현금|transfer|bank|wire/i.test(s)) return '계좌송금'
  return null
}

const pad = (n: number) => String(n).padStart(2, '0')
const valid = (y: number, m: number, d: number): string | null => {
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${String(y)}-${pad(m)}-${pad(d)}` : null
}

/** 날짜 → YYYY-MM-DD. 해가 없으면 thisYear. 못 알아보면 null. */
/** 끝에 붙은 요일 떼기 — '(월)' '（화）' '[수]' '(Mon)' '월요일' 'Tue' 'Tues.' 등. */
const WEEKDAY = /[\s,]*[(（[]?\s*(월|화|수|목|금|토|일)(요일)?\s*[)）\]]?\.?$|[\s,]*[(（[]?\s*(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(day|nesday|sday|urday)?\.?\s*[)）\]]?\.?$/i

export function stripWeekday(raw: string): string {
  return raw.trim().replace(WEEKDAY, '').trim()
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const monthOf = (name: string): number => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1

export function normalizeDay(raw: string, thisYear: number): string | null {
  // 뒤에 붙은 시각(ISO 'T09:00', ' 14:30', ' 오후 2:30')은 뗀다 (2026-12-08).
  const noTime = stripWeekday(raw)
    .replace(/T\d{1,2}:\d{2}.*$/i, '')
    .replace(/\s+(오전|오후|am|pm)?\s*\d{1,2}:\d{2}(:\d{2})?\s*(am|pm)?$/i, '')
  const s = stripWeekday(noTime).replace(/\s+/g, '').replace(/\.$/, '')
  if (!s) return null
  let m = /^(\d{4})[-./년](\d{1,2})[-./월](\d{1,2})일?$/.exec(s)
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]))
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s)
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]))
  // 두 자리 해 — 26.12.7 · 26-12-07 · 26년 12월 7일 · 261207
  m = /^(\d{2})[-./년](\d{1,2})[-./월](\d{1,2})일?$/.exec(s)
  if (m) return valid(2000 + Number(m[1]), Number(m[2]), Number(m[3]))
  m = /^(\d{2})(\d{2})(\d{2})$/.exec(s)
  if (m) return valid(2000 + Number(m[1]), Number(m[2]), Number(m[3]))
  // 해가 맨 뒤 — 12/7/2026 (월/일, 앞이 12 보다 크면 일/월: 25/12/2026)
  m = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4})$/.exec(s)
  if (m) {
    const a = Number(m[1])
    const b = Number(m[2])
    return a > 12 ? valid(Number(m[3]), b, a) : valid(Number(m[3]), a, b)
  }
  // 영문 달 — Dec 7, 2026 · 7 Dec 2026 · 7-Dec-26 · December 7
  m = /^([a-z]{3,9})\.?-?(\d{1,2})(?:st|nd|rd|th)?,?-?(\d{2}|\d{4})?$/i.exec(s)
  if (m && monthOf(m[1]!) > 0) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : thisYear
    return valid(y, monthOf(m[1]!), Number(m[2]))
  }
  m = /^(\d{1,2})(?:st|nd|rd|th)?-?([a-z]{3,9})\.?,?-?(\d{2}|\d{4})?$/i.exec(s)
  if (m && monthOf(m[2]!) > 0) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : thisYear
    return valid(y, monthOf(m[2]!), Number(m[1]))
  }
  m = /^(\d{1,2})[-./월](\d{1,2})일?$/.exec(s)
  if (m) return valid(thisYear, Number(m[1]), Number(m[2]))
  // mmdd (네 자리) — 1207 → 올해 12월 7일.
  m = /^(\d{2})(\d{2})$/.exec(s)
  if (m) return valid(thisYear, Number(m[1]), Number(m[2]))
  // 엑셀 날짜 일련번호 (1900 날짜 체계, 2000~2099 범위만).
  if (/^\d{5}$/.test(s)) {
    const n = Number(s)
    if (n >= 36526 && n <= 73050) {
      const dt = new Date(Date.UTC(1899, 11, 30) + n * 86400000)
      return valid(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate())
    }
  }
  return null
}

/** 금액 → '1234000' / '1234.5'. 소수 둘째 자리까지 (서버 금액 칸과 같음). 못 알아보면 null. */
export function normalizeAmount(raw: string): string | null {
  const s = raw.replace(/[\s,₩원$￦]/g, '').replace(/^KRW/i, '')
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null
  const n = Math.round(Number(s) * 100) / 100
  return Number.isFinite(n) ? String(n) : null
}

export type LocalRow =
  | { line: number; ok: true; value: { prjCode: string; customerName: string; method: '카드결제' | '계좌송금'; day: string; amount: string } }
  | { line: number; ok: false; problem: string }

/** 채운 줄만 골라 값 맞추기. line = 시트의 줄 번호(1부터). */
export function readGrid(grid: readonly Cells[], thisYear: number): LocalRow[] {
  const out: LocalRow[] = []
  grid.forEach((cells, i) => {
    if (cells.every((c) => c.trim() === '')) return
    if (i === 0 && isHeaderRow(cells)) return
    const line = i + 1
    const prjCode = cells[COL.code].trim()
    const customerName = cells[COL.customer].trim()
    const rawMethod = cells[COL.method].trim()
    const rawDay = cells[COL.day].trim()
    const rawAmount = cells[COL.amount].trim()
    const method = normalizeMethod(rawMethod)
    const day = normalizeDay(rawDay, thisYear)
    const amount = normalizeAmount(rawAmount)
    const problems = [
      prjCode || customerName ? null : 'PRCODE 나 거래처명 중 하나는 있어야 함',
      method ? null : rawMethod ? `정산 유형 '${rawMethod}' 모름` : '정산 유형 없음',
      day ? null : rawDay ? `정산일 '${rawDay}' 모름` : '정산일 없음',
      amount ? (Number(amount) > 0 ? null : '정산액은 0보다 커야 함') : rawAmount ? `정산액 '${rawAmount}' 모름` : '정산액 없음',
    ].filter((p): p is string => !!p)
    out.push(
      problems.length || !method || !day || !amount
        ? { line, ok: false, problem: problems.join(' · ') }
        : { line, ok: true, value: { prjCode, customerName, method, day, amount } },
    )
  })
  return out
}

/* ---------------- 시트 칸 모양 (팀장님 2026-12-15) ---------------- */

const KO_WEEK = ['일', '월', '화', '수', '목', '금', '토'] as const

/** YYYY-MM-DD → 'MM/DD(요일)' (정산일 칸 표시 — 속으로는 전체 날짜를 들고 있다). */
export function dayShow(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return iso
  const w = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()
  return `${m[2]!}/${m[3]!}(${KO_WEEK[w]!})`
}

/** 칸을 떠날 때·붙여넣을 때 값 맞추기 — 정산일은 알아보면 YYYY-MM-DD, 정산액은 쉼표 없는 숫자. 못 알아보면 그대로. */
export function tidyCell(col: number, raw: string, thisYear: number): string {
  if (col === COL.day) return normalizeDay(raw, thisYear) ?? raw
  if (col === COL.amount) return raw.trim() === '' ? raw : (normalizeAmount(raw) ?? raw)
  return raw
}

export function tidyGrid(grid: readonly Cells[], thisYear: number): Cells[] {
  return grid.map((r) => r.map((v, c) => tidyCell(c, v, thisYear)) as Cells)
}

/** PRCODE 추천 열쇠 — 거래처명(띄어쓰기·(주) 무시)과 정산액. PRCODE 가 비어 있고 둘 다 있어야 한다. */
export function suggestKey(cells: Cells): string | null {
  if (cells[COL.code].trim()) return null
  const name = cells[COL.customer].replace(/\(주\)|㈜|주식회사|\(유\)|유한회사/g, '').replace(/\s+/g, '').toLowerCase()
  const amount = normalizeAmount(cells[COL.amount])
  return name && amount && Number(amount) > 0 ? `${name}|${amount}` : null
}

/**
 * 끌어서 복사 (팀장님 2026-12-15, 다른 등록창 시트와 같음) — (from) 칸 값을 (to) 까지 같은 열이나 같은 줄로 그대로.
 * 늘어나는 번호 없음. 끌기 범위는 더 많이 움직인 방향 하나로 맞춘다 (fillTarget).
 */
export function fillCells(grid: readonly Cells[], from: { r: number; c: number }, to: { r: number; c: number }): Cells[] {
  const value = grid[from.r]?.[from.c] ?? ''
  const next = grid.map((r) => [...r] as Cells)
  if (to.c === from.c) {
    const [a, b] = from.r <= to.r ? [from.r, to.r] : [to.r, from.r]
    for (let i = a; i <= b; i++) if (next[i]) next[i]![from.c] = value
  } else if (to.r === from.r) {
    const [a, b] = from.c <= to.c ? [from.c, to.c] : [to.c, from.c]
    for (let c = a; c <= b && c < SETTLE_COLUMNS.length; c++) next[from.r]![c] = value
  }
  return next
}

export function fillTarget(from: { r: number; c: number }, over: { r: number; c: number }): { r: number; c: number } {
  return Math.abs(over.r - from.r) >= Math.abs(over.c - from.c) ? { r: over.r, c: from.c } : { r: from.r, c: over.c }
}
