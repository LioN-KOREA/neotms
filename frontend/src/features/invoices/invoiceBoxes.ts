/**
 * 인보이스 원본 위 표시 상자 (팀장님 2026-12-08) — DOM 없는 순수 함수 (jest 가 그대로 시험한다).
 *
 *   읽어 낸 PO 번호와 그 PO 금액이 원본의 어디에 있는지 찾아 상자를 만든다.
 *   * 글자 조각(Token): PDF 글자 묶음 · OCR 낱말 · 엑셀 칸 — 쪽 번호와 쪽 안 위치(원래 크기 CSS px).
 *   * 조각 안 일부만 맞으면 글자 수 비율로 그 부분만 상자를 친다 (PDF 는 한 줄이 한 조각인 일이 많다).
 *   * 찾은 PO (hit) = 빨간 상자, DB 에 없거나 여럿인 번호 (miss) = 주황 점선.
 *   * 금액은 그 번호와 같은 줄에서 가장 오른쪽의 같은 값. 같은 줄에 없으면(합계에서 가져온 금액 등) 문서에서 같은 값을 아래쪽부터 둘까지.
 */
import { parseAmount } from './invoiceParse'

export interface Token {
  page: number
  x: number
  y: number
  w: number
  h: number
  text: string
}

export interface Box {
  page: number
  x: number
  y: number
  w: number
  h: number
  kind: 'hit' | 'miss'
  /** 상자에 마우스를 올리면 보이는 글. */
  label: string
}

export interface BoxTarget {
  code: string
  amount: number | null
  kind: 'hit' | 'miss'
}

/** 조각 안 [from, to) 글자 부분의 상자. */
function part(t: Token, from: number, to: number): Omit<Box, 'kind' | 'label'> {
  const n = Math.max(t.text.length, 1)
  const a = Math.max(0, Math.min(from, n))
  const b = Math.max(a, Math.min(to, n))
  if (a === 0 && b === n) return { page: t.page, x: t.x, y: t.y, w: t.w, h: t.h }
  return { page: t.page, x: t.x + (t.w * a) / n, y: t.y, w: Math.max((t.w * (b - a)) / n, 4), h: t.h }
}

const sameLine = (a: { page: number; y: number; h: number }, b: { page: number; y: number; h: number }) =>
  a.page === b.page && Math.abs(a.y + a.h / 2 - (b.y + b.h / 2)) <= Math.max(a.h, b.h) * 0.6

const union = (a: Omit<Box, 'kind' | 'label'>, b: Omit<Box, 'kind' | 'label'>) => {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { page: a.page, x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

const PREFIX_TAIL = /[LWJ]\s?P\s?[O0]\s?[_\-\s]?\s?$/i
const PREFIX_ONLY = /^[LWJ]\s?P\s?[O0]\s?[_-]?$/i

/** 번호(6자리)가 있는 곳 — 앞 글자(LPO_)가 같은 조각이나 바로 앞 조각에 있으면 함께. */
export function codeSpots(tokens: readonly Token[], code: string): Omit<Box, 'kind' | 'label'>[] {
  const digits = /(\d{6})/.exec(code)?.[1]
  if (!digits) return []
  const re = new RegExp(`(?<!\\d)${digits}(?!\\d)`, 'g')
  const out: Omit<Box, 'kind' | 'label'>[] = []
  tokens.forEach((t, i) => {
    for (const m of t.text.matchAll(re)) {
      const start = m.index
      const head = PREFIX_TAIL.exec(t.text.slice(0, start))
      let box = part(t, head ? head.index : start, start + 6)
      if (!head && start === 0) {
        const prev = tokens[i - 1]
        if (prev && PREFIX_ONLY.test(prev.text.trim()) && sameLine(prev, t)) box = union(part(prev, 0, prev.text.length), box)
      }
      out.push(box)
    }
  })
  return out
}

const NUMBER = /\s*[($€£₩¥]?\s?-?\d[\d.,]*/g

/** 조각 안에서 그 금액인 부분들. */
export function amountSpots(tokens: readonly Token[], amount: number): { token: Token; box: Omit<Box, 'kind' | 'label'> }[] {
  const out: { token: Token; box: Omit<Box, 'kind' | 'label'> }[] = []
  for (const t of tokens) {
    for (const m of t.text.matchAll(NUMBER)) {
      const lead = /^\s*/.exec(m[0])?.[0].length ?? 0
      const raw = m[0].slice(lead).replace(/[.,]+$/, '')
      const n = parseAmount(raw.replace(/\s/g, ''))
      const at = m.index + lead
      if (n !== null && Math.abs(n - amount) < 0.0005) out.push({ token: t, box: part(t, at, at + raw.length) })
    }
  }
  return out
}

export function locateBoxes(tokens: readonly Token[], targets: readonly BoxTarget[]): Box[] {
  const boxes: Box[] = []
  const seen = new Set<string>()
  const push = (b: Omit<Box, 'kind' | 'label'>, kind: Box['kind'], label: string) => {
    const k = `${String(b.page)}:${b.x.toFixed(1)}:${b.y.toFixed(1)}:${b.w.toFixed(1)}`
    if (seen.has(k)) return
    seen.add(k)
    boxes.push({ ...b, kind, label })
  }
  for (const t of targets) {
    const spots = codeSpots(tokens, t.code)
    const label = t.kind === 'hit' ? `PO ${t.code}` : `${t.code} — 찾지 못한 PO 번호`
    for (const s of spots) push(s, t.kind, label)
    if (t.amount === null || t.kind === 'miss') continue
    const amounts = amountSpots(tokens, t.amount)
    const amountLabel = `${t.code} 금액 ${String(t.amount)}`
    let found = false
    for (const s of spots) {
      // 같은 줄, 번호보다 오른쪽 — 가장 오른쪽 것.
      const onLine = amounts.filter((a) => sameLine(a.box, s) && a.box.x >= s.x + s.w - 1).sort((a, b) => b.box.x - a.box.x)[0]
      if (onLine) {
        push(onLine.box, 'hit', amountLabel)
        found = true
      }
    }
    if (!found) {
      const lower = [...amounts].sort((a, b) => b.box.page - a.box.page || b.box.y - a.box.y).slice(0, 2)
      for (const a of lower) push(a.box, 'hit', amountLabel)
    }
  }
  return boxes
}
