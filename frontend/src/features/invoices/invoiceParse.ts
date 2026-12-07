/**
 * 벤더 인보이스 글자에서 PO 번호와 금액 읽기 (팀장님 2026-12-07) — 순수 함수, 화면과 시험이 같이 쓴다.
 *
 * 글자는 줄 단위로 받는다 (PDF 는 같은 높이의 글자를 한 줄로, 엑셀은 행을 ' | ' 로 이은 한 줄로, 스캔본은 OCR 줄).
 * `TMS 개발용 샘플` 9개 양식을 비교해 정한 규칙:
 *
 *   1. PO 번호
 *      * 1순위: LPO_/WPO_/JPO_ + 숫자 6자리. 뒤에 다른 글자가 붙어도 된다 ('LPO_118459_[거래처]Lionat').
 *        OCR 이 흔히 틀리는 모양도 받는다: 'LPO 141828', 'LPO-141828', 'LP0_141828'.
 *      * 2순위: 앞 글자 없이 숫자 6자리만 — 앞뒤에 숫자·날짜 구분자가 없는 것, 그리고 계좌·전화·세금번호 같은 줄이 아닌 것.
 *        이것은 '번호만' 표시가 붙고, 서버에서 PO 가 실제로 있을 때만 목록에 남는다.
 *   2. 금액: 같은 줄에서 PO 번호 **오른쪽의 마지막 숫자** (금액 열은 보통 맨 끝 — 수량·단가가 앞에 온다).
 *        * '$ 1 52.80' 처럼 숫자가 띄어 읽힌 것은 통화 기호 뒤에서 붙인다 (Localizera).
 *        * 독일식 '485,75' 는 485.75, '1.234,56' 은 1234.56 (KWS Media).
 *        * 엑셀의 81.13499999999999 같은 값은 소수 셋째 자리로 반올림.
 *        * 날짜(2026-03-30, 3/9/2026)와 백분율은 숫자로 치지 않는다.
 *   3. 같은 줄에 금액이 없고 PO 가 하나뿐이면 Total 금액을 쓴다 (PTSGI: PO 는 머리 부분, 금액은 표).
 *   4. Total: 'Total·Gesamt·Rechnungsbetrag·Tax-included amount·Grand total·Amount due·합계' 줄의 마지막 숫자.
 *        여러 줄이면 마지막 줄 (소계 → 합계 순서이므로).
 *   5. 검산: 줄 금액 합과 Total 이 다르면 경고. 금액을 못 읽은 줄도 경고.
 */

export interface InvoiceItem {
  /** 화면·서버가 쓰는 번호 — 'LPO_141828' 또는 '141828'(번호만). */
  code: string
  /** 앞 글자(LPO_ 등)가 있었는지. 없으면 서버에서 PO 가 있을 때만 남긴다. */
  prefixed: boolean
  /** 그 PO 의 금액. 못 읽으면 null. */
  amount: number | null
  /** Total 줄에서 가져온 금액인지 (같은 줄에 금액이 없던 경우). */
  fromTotal: boolean
  /** 번호를 찾은 줄 (보여 주기용). */
  line: string
}

export interface InvoiceParse {
  items: InvoiceItem[]
  total: number | null
  currency: string | null
  warnings: string[]
}

const PREFIXED = /(?<![A-Za-z0-9])([LWJ])\s?P\s?[O0]\s?[_\-\s]?\s?(\d{6})(?!\d)/gi
const BARE = /(?<![\d.,/\-:])(\d{6})(?![\d.,/\-:]?\d)/g
/** 계좌·전화·세금번호·주소 등 — 번호만인 6자리를 여기서는 찾지 않는다. */
const NOISE_LINE =
  /(account|a\/c|iban|swift|bic|routing|bank|tel|phone|mobile|fax|vat|tax\s*(no|number|id)|registration|reg\.?\s*no|zip|postal|plz|st\.?nr|hrb|invoice\s*(no|#|number)|rechnungsnummer|address|e-?mail|@|http)/i
const TOTAL_LINE = /(grand\s*total|total|gesamt|rechnungsbetrag|tax-included\s*amount|amount\s*due|balance\s*due|합\s*계|총\s*액)/i
const CURRENCY_WORD = /\b(USD|EUR|KRW|CNY|RMB|JPY|GBP|TWD|HKD|SGD|PLN|CHF)\b/
const SYMBOL_CURRENCY: Record<string, string> = { $: 'USD', '€': 'EUR', '£': 'GBP', '₩': 'KRW', '¥': 'JPY' }

/** 통화 기호 뒤의 띄어 읽힌 숫자를 붙인다: '$ 1 52.80' → '$152.80', '$ 1 ,383.291' → '$1,383.291'. */
export function joinSplitAmounts(line: string): string {
  return line.replace(/([$€£₩¥])\s*(\d[\d ,.]*\d)/g, (_m, sym: string, num: string) => {
    // 금액 모양(소수점 또는 쉼표 묶음)이 있을 때만 붙인다 — 그냥 '$ 12 34' 같은 것은 건드리지 않는다.
    return /[.,]\d+$/.test(num) ? `${sym}${num.replace(/ /g, '')}` : `${sym}${num}`
  })
}

/** 숫자 하나를 읽는다. 금액 모양이 아니면 null. */
export function parseAmount(token: string): number | null {
  let t = token.trim().replace(/^[($€£₩¥]+|[)]+$/g, '')
  t = t.replace(/^(USD|EUR|KRW|CNY|RMB|JPY|GBP|TWD|HKD|SGD|PLN|CHF)/i, '')
  if (!/^-?\d[\d.,]*$/.test(t)) return null
  const lastDot = t.lastIndexOf('.')
  const lastComma = t.lastIndexOf(',')
  let normal: string
  if (lastDot >= 0 && lastComma >= 0) {
    // 둘 다 있으면 뒤에 오는 것이 소수점.
    normal = lastComma > lastDot ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '')
  } else if (lastComma >= 0) {
    const tail = t.length - lastComma - 1
    const groups = t.split(',')
    // '485,75' (끝 두 자리) → 소수. '5,201' '1,383' (세 자리씩) → 천 단위.
    normal = groups.length === 2 && tail !== 3 ? t.replace(',', '.') : t.replace(/,/g, '')
  } else {
    const dots = t.split('.').length - 1
    // '1.234.567' 처럼 점이 여럿이면 천 단위 점.
    normal = dots > 1 ? t.replace(/\./g, '') : t
  }
  const n = Number(normal)
  if (!Number.isFinite(n)) return null
  return Math.round(n * 1000) / 1000
}

/** 줄을 낱말로 나눠 금액이 될 수 있는 숫자만. 날짜·백분율·시간은 뺀다. */
export function amountsIn(text: string): number[] {
  const out: number[] = []
  for (const raw of joinSplitAmounts(text).split(/[\s|]+/)) {
    const tok = raw.replace(/[:;]+$/, '')
    if (!tok || /%$/.test(tok) || /\d[/-]\d/.test(tok) || /\d:\d/.test(tok)) continue
    const n = parseAmount(tok)
    if (n !== null) out.push(n)
  }
  return out
}

function detectCurrency(lines: string[]): string | null {
  for (const l of lines) {
    const w = CURRENCY_WORD.exec(l)
    if (w?.[1]) return w[1] === 'RMB' ? 'CNY' : w[1]
  }
  for (const l of lines) {
    for (const [sym, code] of Object.entries(SYMBOL_CURRENCY)) if (l.includes(sym)) return code
  }
  return null
}

function findTotal(lines: string[]): number | null {
  let total: number | null = null
  for (const l of lines) {
    PREFIXED.lastIndex = 0
    if (PREFIXED.test(l)) continue
    if (!TOTAL_LINE.test(l)) continue
    // 'Sub Total' 머리글처럼 숫자가 없는 줄은 건너뛴다. 줄에서 Total 낱말 뒤의 숫자만 본다.
    const m = TOTAL_LINE.exec(l)
    const after = m ? l.slice(m.index + m[0].length) : l
    const nums = amountsIn(after)
    const last = nums[nums.length - 1]
    if (last !== undefined && last > 0) total = last
  }
  return total
}

/** 줄들 → PO 번호·금액·합계·통화·경고. */
export function parseInvoiceLines(lines: string[]): InvoiceParse {
  const clean = lines.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const found = new Map<string, InvoiceItem>()
  const add = (code: string, prefixed: boolean, amount: number | null, line: string) => {
    const prev = found.get(code)
    if (!prev) {
      found.set(code, { code, prefixed, amount, fromTotal: false, line })
      return
    }
    // 같은 PO 가 여러 줄이면: 금액이 있는 줄끼리는 더한다(한 PO 의 여러 작업), 없던 금액은 채운다.
    if (amount !== null) prev.amount = prev.amount === null ? amount : Math.round((prev.amount + amount) * 1000) / 1000
  }

  let anyPrefixed = false
  for (const line of clean) {
    PREFIXED.lastIndex = 0
    const hits = [...line.matchAll(PREFIXED)]
    if (hits.length === 0) continue
    anyPrefixed = true
    hits.forEach((h, i) => {
      const code = `${(h[1] ?? 'L').toUpperCase()}PO_${h[2] ?? ''}`
      const start = (h.index ?? 0) + h[0].length
      const next = hits[i + 1]
      // 한 줄에 PO 가 둘 이상이면 다음 번호 앞까지만 그 PO 의 칸이다.
      const segment = line.slice(start, next ? next.index : undefined).replace(/^[_\w[\]가-힣()]*/, '')
      const nums = amountsIn(segment)
      add(code, true, nums.length ? (nums[nums.length - 1] ?? null) : null, line)
    })
  }

  if (!anyPrefixed) {
    for (const line of clean) {
      if (NOISE_LINE.test(line) || TOTAL_LINE.test(line)) continue
      BARE.lastIndex = 0
      const hits = [...line.matchAll(BARE)]
      hits.forEach((h, i) => {
        const code = h[1] ?? ''
        const start = (h.index ?? 0) + h[0].length
        const next = hits[i + 1]
        const nums = amountsIn(line.slice(start, next ? next.index : undefined))
        add(code, false, nums.length ? (nums[nums.length - 1] ?? null) : null, line)
      })
    }
  }

  const items = [...found.values()]
  const total = findTotal(clean)
  const currency = detectCurrency(clean)
  const warnings: string[] = []

  const only = items[0]
  if (items.length === 1 && only && only.amount === null && total !== null) {
    only.amount = total
    only.fromTotal = true
  }
  const missing = items.filter((i) => i.amount === null)
  if (items.length === 0) warnings.push('PO 번호를 찾지 못했습니다. 아래에서 직접 추가해 주세요.')
  if (missing.length) warnings.push(`금액을 읽지 못한 PO: ${missing.map((m) => m.code).join(', ')}`)
  if (total !== null && items.length > 0 && missing.length === 0) {
    const sum = Math.round(items.reduce((a, i) => a + (i.amount ?? 0), 0) * 1000) / 1000
    if (Math.abs(sum - total) > 0.011) warnings.push(`PO 금액 합 ${sum.toLocaleString('en-US')} 이(가) 인보이스 합계 ${total.toLocaleString('en-US')} 와 다릅니다.`)
  }
  return { items, total, currency, warnings }
}
