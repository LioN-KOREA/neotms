/**
 * 시트 엑셀 다운로드 — 화면 칸을 엑셀 칸 모양으로 (팀장님 2026-12-09, 모든 시트 공통 규칙).
 *
 * 화면이 ReactGrid 에 넘기는 칸(SheetCell·SheetHeaderCell 의 text·style·inner·colspan·note·href)을 그대로 읽어
 * 엑셀 한 칸의 값·글꼴·음영·테두리·맞춤으로 바꾼다. 조건부 서식은 화면이 이미 칠한 결과 색을 그대로 쓴다
 * (엑셀에 규칙은 넣지 않음). 숫자 모양 글자(1,234 · 40%)는 엑셀 숫자로 넣고 보이는 모양을 맞춘다.
 *
 * 크기: 화면 글자 크기 숫자를 엑셀 pt 로 그대로 쓰고(도구모음의 숫자 = 엑셀의 숫자), 열 폭·행 높이를 같은
 * 비율(4/3)로 늘려 화면과 같은 모양이 되게 한다.
 *
 * 이 파일은 화면(DOM)·exceljs 를 가져오지 않는다 — jest 가 그대로 시험한다(상대 경로 import 만).
 */
import { cellLink } from './sheetLink'

/** 화면 px → 엑셀: 글자 px 숫자를 pt 로 쓰므로 폭·높이도 4/3 배. */
export const XLSX_SCALE = 4 / 3
/** 시트 기본 글자 크기(px) — PmSheet.module.css `.rg-cell` 12px. */
export const SHEET_BASE_FONT = 11
export const SHEET_FONT_NAME = '맑은 고딕'

export interface XCellIn {
  text?: string
  style?: Record<string, unknown>
  inner?: Record<string, unknown>
  colspan?: number
  /** 세로로 합친 모양 (산출내역서 A6:A7 등) — 엑셀에서는 진짜로 합친다. */
  rowspan?: number
  note?: string
  href?: string
  internal?: boolean
  linkStored?: string | null
  linkText?: string | null
  looseLink?: boolean
  wrap?: 'wrap' | 'clip' | null
  multiline?: boolean
  extra?: string
  muted?: string
  badge?: { text: string; tone?: 'tag' }
  type?: string
  /** 단추만 있는 칸 (산출내역서 생성 등) — 엑셀에는 빈칸. */
  buttonOnly?: boolean
}

export interface XSheetIn {
  /** 엑셀 탭 이름 (31자까지, 금지 글자는 바꿈). */
  name: string
  /** 화면 확대 배율 — 폭·높이를 1 배로 되돌린다. */
  zoom: number
  /** 행 번호 열을 뺀 열들 — 화면 px(확대 포함). */
  columns: { width: number; hidden?: boolean }[]
  /** 열 글자 줄(A·B·C)을 뺀 행들 — 칸 수 = columns 수. */
  rows: { height?: number; hidden?: boolean; cells: (XCellIn | null | undefined)[] }[]
  freezeRows?: number
  freezeCols?: number
  /** 앱 안 링크(internal) 앞에 붙일 주소 (예: https://…cloudfront.net). */
  origin: string
}

export interface XFont {
  name: string
  size: number
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  color?: string
}
export interface XBorderSide {
  style: 'thin' | 'medium' | 'thick' | 'dashed' | 'dotted'
  color: string
}
export interface XCellOut {
  value: string | number | null
  numFmt?: string
  /** 글자 뒤에 다른 색으로 붙는 글 (덧붙임 파랑·회색 노트·꼬리표). */
  rich?: { text: string; color?: string }[]
  font: XFont
  fill?: string
  border?: Partial<Record<'top' | 'bottom' | 'left' | 'right', XBorderSide>>
  align: { horizontal?: 'left' | 'center' | 'right'; vertical: 'top' | 'middle' | 'bottom'; wrapText?: boolean }
  note?: string
  link?: string
  colspan: number
  rowspan?: number
}

const NAMED: Record<string, string> = { white: 'FFFFFF', black: '000000', red: 'FF0000', blue: '0000FF', green: '008000', gray: '808080', grey: '808080' }

/** CSS 색 → 'FFRRGGBB' (못 읽거나 투명이면 null). 그라데이션·무늬는 처음 나오는 색 하나(단색 띠). */
export function cssColorToArgb(css: unknown): string | null {
  if (typeof css !== 'string') return null
  const s = css.trim().toLowerCase()
  if (!s || s === 'transparent' || s === 'none' || s === 'inherit') return null
  const hex = /#([0-9a-f]{3,8})\b/.exec(s)
  const rgb = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?\s*\)/.exec(s)
  const hexAt = hex ? hex.index : Infinity
  const rgbAt = rgb ? rgb.index : Infinity
  if (hex && hexAt <= rgbAt) {
    let h = hex[1]!
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('')
    if (h.length === 8) {
      if (h.slice(6) === '00') return null
      h = h.slice(0, 6)
    }
    if (h.length !== 6) return null
    return `FF${h.toUpperCase()}`
  }
  if (rgb) {
    if (rgb[4] !== undefined && Number(rgb[4]) === 0) return null
    const to = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0')
    return `FF${(to(rgb[1]!) + to(rgb[2]!) + to(rgb[3]!)).toUpperCase()}`
  }
  const named = NAMED[s]
  return named ? `FF${named}` : null
}

/** '13px' · 'calc(11px * var(--pm-zoom, 1))' · 13 → 13. */
export function fontPx(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v !== 'string') return null
  const m = /(\d+(?:\.\d+)?)px/.exec(v)
  return m ? Number(m[1]) : null
}

/** 보이는 글자가 숫자 모양이면 엑셀 숫자 + 같은 모양 서식. 날짜·코드·전화는 글자 그대로. */
export function numberOf(text: string): { value: number; numFmt: string } | null {
  const t = text.trim()
  const pct = /^(-?\d{1,3}(?:,\d{3})*|-?\d+)(\.\d+)?%$/.exec(t)
  if (pct) {
    const n = Number((pct[1]! + (pct[2] ?? '')).replace(/,/g, ''))
    const dec = pct[2] ? pct[2].length - 1 : 0
    return { value: n / 100, numFmt: dec > 0 ? `0.${'0'.repeat(dec)}%` : '0%' }
  }
  const m = /^-?(0|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*)(\.\d+)?$/.exec(t)
  if (!m) return null
  // 15자리 넘는 숫자(코드 등)는 엑셀이 끝자리를 잃으므로 글자로.
  if (t.replace(/[^0-9]/g, '').length > 15) return null
  const value = Number(t.replace(/,/g, ''))
  if (!Number.isFinite(value)) return null
  const dec = m[2] ? m[2].length - 1 : 0
  const grouped = t.includes(',') || Math.abs(value) >= 1000
  const base = grouped ? '#,##0' : '0'
  return { value, numFmt: dec > 0 ? `${base}.${'0'.repeat(dec)}` : base }
}

const borderOf = (b: unknown): XBorderSide | null => {
  if (!b || typeof b !== 'object') return null
  const o = b as { color?: unknown; width?: unknown; style?: unknown }
  const color = cssColorToArgb(o.color) ?? 'FF000000'
  const w = fontPx(o.width) ?? 1
  const st = typeof o.style === 'string' ? o.style : 'solid'
  if (st === 'none' || w <= 0) return null
  if (st === 'dashed') return { style: 'dashed', color }
  if (st === 'dotted') return { style: 'dotted', color }
  return { style: w >= 3 ? 'thick' : w >= 2 ? 'medium' : 'thin', color }
}

/** 화면 칸 하나 → 엑셀 칸 하나. */
export function toXlsxCell(c: XCellIn | null | undefined, origin: string): XCellOut {
  const style = c?.style ?? {}
  const inner = c?.inner ?? {}
  const header = c?.type === 'sheetHeader'
  const text = c?.buttonOnly ? '' : (c?.text ?? '')
  const weight = inner.fontWeight
  const bold = header || weight === 'bold' || weight === 'bolder' || (typeof weight === 'number' && weight >= 600) || (typeof weight === 'string' && Number(weight) >= 600)
  const deco = String(inner.textDecoration ?? inner.textDecorationLine ?? '')
  const font: XFont = {
    name: SHEET_FONT_NAME,
    size: Math.round((fontPx(inner.fontSize) ?? SHEET_BASE_FONT) * 2) / 2,
    ...(bold ? { bold: true } : {}),
    ...(inner.fontStyle === 'italic' ? { italic: true } : {}),
    ...(deco.includes('underline') ? { underline: true } : {}),
    ...(deco.includes('line-through') ? { strike: true } : {}),
  }
  const fg = cssColorToArgb(inner.color) ?? cssColorToArgb(style.color)
  if (fg) font.color = fg
  // 음영: 칸 배경, 없으면 안쪽 배경(구분선 무늬 등 — 첫 색 하나로 단색 띠).
  const fill = cssColorToArgb(style.background) ?? cssColorToArgb(style.backgroundColor) ?? cssColorToArgb(inner.background) ?? cssColorToArgb(inner.backgroundColor) ?? undefined
  const border: XCellOut['border'] = {}
  const b = style.border as Record<string, unknown> | undefined
  if (b) {
    for (const side of ['top', 'bottom', 'left', 'right'] as const) {
      const s = borderOf(b[side])
      if (s) border[side] = s
    }
  }
  const ta = String(inner.textAlign ?? '')
  const jc = String(inner.justifyContent ?? '')
  const horizontal: XCellOut['align']['horizontal'] =
    ta === 'center' || jc === 'center' ? 'center' : ta === 'right' || ta === 'end' || jc === 'flex-end' || jc === 'end' ? 'right' : ta === 'left' || jc === 'flex-start' ? 'left' : header ? 'center' : undefined
  const ai = String(inner.alignItems ?? '')
  const vertical: XCellOut['align']['vertical'] = ai === 'flex-start' || ai === 'start' ? 'top' : ai === 'flex-end' || ai === 'end' ? 'bottom' : 'middle'
  const wrapText = c?.wrap === 'wrap' || c?.multiline === true || text.includes('\n')
  const tail: { text: string; color?: string }[] = []
  if (c?.extra) tail.push({ text: ` ${c.extra}`, color: 'FF1A73E8' })
  if (c?.muted) tail.push({ text: ` ${c.muted}`, color: 'FF80868B' })
  if (c?.badge?.tone === 'tag' && c.badge.text) tail.push({ text: ` [${c.badge.text}]`, color: 'FF8A5A00' })
  const num = tail.length === 0 ? numberOf(text) : null
  const out: XCellOut = {
    value: num ? num.value : text === '' && tail.length === 0 ? null : text,
    font,
    align: { ...(horizontal ? { horizontal } : num ? { horizontal: 'right' as const } : {}), vertical, ...(wrapText ? { wrapText: true } : {}) },
    colspan: Math.max(1, c?.colspan ?? 1),
    ...(c?.rowspan && c.rowspan > 1 ? { rowspan: c.rowspan } : {}),
  }
  if (num) out.numFmt = num.numFmt
  if (tail.length > 0) out.rich = [{ text }, ...tail]
  if (fill) out.fill = fill
  if (Object.keys(border).length > 0) out.border = border
  if (c?.note) out.note = c.note
  if (c?.href) out.link = c.internal || c.href.startsWith('/') ? `${origin.replace(/\/$/, '')}${c.href}` : c.href
  else {
    const found = c ? cellLink(typeof c.text === 'string' ? c.text : '', c.linkStored, c.looseLink, c.linkText) : null
    if (found) out.link = found.url
  }
  return out
}

/** 엑셀 탭 이름 — 금지 글자(\ / ? * [ ] :) 바꾸고 31자. */
export function safeSheetName(name: string): string {
  const s = name.replace(/[\\/?*[\]:]/g, '-').trim() || 'Sheet1'
  return s.slice(0, 31)
}

/** 파일 이름 — 금지 글자 빼고 `이름_YYYYMMDD.xlsx`. */
export function xlsxFileName(parts: (string | null | undefined)[], today: Date = new Date()): string {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(today).replace(/-/g, '')
  const base = parts.map((p) => (p ?? '').trim()).filter(Boolean).join('_').replace(/[\\/:*?"<>|]/g, '-')
  return `${base || '시트'}_${ymd}.xlsx`
}

/** 화면 px(확대 포함) → 엑셀 열 폭(글자 수). */
export const colWidthChars = (px: number, zoom: number) => Math.max(1, Math.round(((px / (zoom || 1)) * XLSX_SCALE) / 7 * 100) / 100)
/** 화면 px(확대 포함) → 엑셀 행 높이(pt). */
export const rowHeightPt = (px: number, zoom: number) => Math.max(3, Math.round((px / (zoom || 1)) * XLSX_SCALE * 0.75 * 10) / 10)
