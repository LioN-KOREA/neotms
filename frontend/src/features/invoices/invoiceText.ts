/** 인보이스 글자 줄 만들기 — DOM 없는 순수 함수 (시험도 쓴다). invoiceExtract.ts 가 PDF·엑셀에서 이것으로 줄을 만든다. */

export interface PdfTextItem {
  str: string
  transform: number[]
  height: number
  width: number
}

/** 같은 높이(글자 높이의 절반 안쪽)의 글자를 한 줄로, 왼쪽부터. 순수 함수 (시험용). */
export function pdfLines(items: PdfTextItem[]): string[] {
  const rows: { y: number; h: number; parts: { x: number; s: string }[] }[] = []
  for (const it of items) {
    const x = it.transform[4] ?? 0
    const y = it.transform[5] ?? 0
    const h = Math.max(it.height || Math.abs(it.transform[3] ?? 0) || 8, 4)
    const row = rows.find((r) => Math.abs(r.y - y) <= Math.min(r.h, h) * 0.5)
    if (row) row.parts.push({ x, s: it.str })
    else rows.push({ y, h, parts: [{ x, s: it.str }] })
  }
  rows.sort((a, b) => b.y - a.y)
  return rows.map((r) =>
    r.parts
      .sort((a, b) => a.x - b.x)
      .map((p) => p.s)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim(),
  )
}

/** 엑셀 칸 값 → 글자. 숫자는 소수 셋째 자리, 수식은 결과, 날짜는 YYYY-MM-DD. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') return String(Math.round(value * 1000) / 1000)
  if (typeof value === 'string') return value
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === 'object') {
    const o = value as { result?: unknown; richText?: { text: string }[]; text?: unknown; hyperlink?: string }
    if ('result' in o) return cellText(o.result)
    if (Array.isArray(o.richText)) return o.richText.map((r) => r.text).join('')
    if (typeof o.text === 'string') return o.text
  }
  return ''
}
