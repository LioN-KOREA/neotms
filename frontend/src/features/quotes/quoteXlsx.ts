/**
 * 견적서 XLSX (팀장님 2026-12-01) — `LioNKOREA_견적서_샘플.xlsx` 의 칸 배치·글꼴·색·테두리를 그대로 따른다.
 *
 * exceljs 는 무거워서(수백 KB) 이 단추를 누를 때만 불러온다. 금액·합계 칸은 손으로 적지 않았으면
 * 엑셀 수식(F×G, SUM …)으로 넣어 받은 사람이 엑셀에서 고쳐도 계산이 이어진다.
 */
import certsUrl from './quote_certs.png'
import logoUrl from './quote_logo.png'
import sealUrl from './quote_seal.png'
import { COMPANY, MERGE_KEYS, mergeSpans, num, quoteTotals, type QuoteDoc } from './quoteModel'

const FONT = '맑은 고딕'
const ORANGE = 'FFFFC000'
const RED = 'FFFF0000'

async function dataUrl(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob()
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error ?? new Error('그림을 읽지 못했습니다.'))
    r.readAsDataURL(blob)
  })
}

export async function buildQuoteXlsx(doc: QuoteDoc): Promise<Blob> {
  const ExcelJS = (await import('exceljs-community')).default
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('견적서', {
    views: [{ showGridLines: false }],
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1, margins: { left: 0.51, right: 0.51, top: 0.55, bottom: 0.55, header: 0.3, footer: 0.3 } },
  })
  const widths = [3.625, 4.75, 15, 18.125, 10.25, 8.375, 11.25, 15.5]
  ws.columns = widths.map((width) => ({ width }))

  const t = quoteTotals(doc)
  type Cell = ReturnType<typeof ws.getCell>
  const cell = (addr: string, value: unknown, opt: { size?: number; bold?: boolean; color?: string; h?: 'left' | 'center' | 'right'; wrap?: boolean; v?: 'top' | 'middle'; fmt?: string } = {}): Cell => {
    const c = ws.getCell(addr)
    c.value = value as never
    c.font = { name: FONT, size: opt.size ?? 10, bold: opt.bold ?? false, ...(opt.color ? { color: { argb: opt.color } } : {}) }
    c.alignment = { horizontal: opt.h, vertical: opt.v ?? 'middle', wrapText: opt.wrap ?? false }
    if (opt.fmt) c.numFmt = opt.fmt
    return c
  }
  const thin = { style: 'thin' as const }
  const line = (row: number, side: 'top' | 'bottom') => {
    for (const col of 'ABCDEFGH') {
      const c = ws.getCell(`${col}${String(row)}`)
      c.border = { ...(c.border ?? {}), [side]: thin }
    }
  }
  const fill = (row: number) => {
    for (const col of 'ABCDEFGH') ws.getCell(`${col}${String(row)}`).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ORANGE } }
  }
  const fmtOf = (n: number) => (Number.isInteger(n) ? '#,##0' : '#,##0.0#')
  const numOrText = (v: string) => num(v) ?? (v.trim() || null)

  // 1~4: 로고 · 제목
  for (const r of [1, 2, 3, 4]) ws.mergeCells(`A${String(r)}:H${String(r)}`)
  ws.getRow(3).height = 30
  cell('A3', '견적서', { size: 28, bold: true, h: 'right' })
  line(4, 'bottom')
  ws.mergeCells('A5:H5')

  // 6~9: 발행 정보 · 회사 정보
  const label = (addr: string, text: string) => cell(addr, ` ${text}`)
  const pair = (row: number, k: string, v: string, wrap = false) => {
    ws.mergeCells(`A${String(row)}:B${String(row)}`)
    ws.mergeCells(`C${String(row)}:E${String(row)}`)
    label(`A${String(row)}`, k)
    cell(`C${String(row)}`, v, { wrap })
  }
  const right = (row: number, k: string, v: string, opt: { size?: number; bold?: boolean; wrap?: boolean; link?: boolean } = {}) => {
    ws.mergeCells(`G${String(row)}:H${String(row)}`)
    cell(`F${String(row)}`, k)
    const c = cell(`G${String(row)}`, opt.link && v ? { text: v, hyperlink: `mailto:${v}` } : v, { size: opt.size, bold: opt.bold, wrap: opt.wrap })
    if (opt.link && v) c.font = { name: FONT, size: 11, color: { argb: 'FF0563C1' }, underline: true }
  }
  pair(6, '발행일:', doc.issueDay)
  right(6, '사업자:', COMPANY.bizNo, { size: 14, bold: true })
  pair(7, '납품방식:', doc.delivery)
  right(7, '상  호:', COMPANY.name)
  pair(8, '결제방식:', doc.payMethod)
  right(8, '대표자:', COMPANY.ceo)
  pair(9, '협의사항:', doc.terms, true)
  right(9, '', COMPANY.address, { size: 9, wrap: true })
  // 협의사항이 여러 줄이면 줄 수만큼 높게 (팀장님 2026-12-02).
  ws.getRow(9).height = Math.max(30.75, 15 * doc.terms.split('\n').length)
  ws.mergeCells('A10:H10')

  // 11~14: 고객 · 담당자
  for (const r of [11, 12, 13, 14]) ws.getRow(r).height = 16.5
  pair(11, '회사명:', doc.company)
  right(11, '담당자:', doc.staff)
  pair(12, '고객명:', doc.customer)
  right(12, '직통번호:', doc.staffPhone)
  pair(13, '연락처:', doc.customerPhone)
  right(13, 'Fax:', COMPANY.fax)
  pair(14, 'E-Mail:', '')
  if (doc.customerEmail) {
    const c = ws.getCell('C14')
    c.value = { text: doc.customerEmail, hyperlink: `mailto:${doc.customerEmail}` }
    c.font = { name: FONT, size: 11, color: { argb: 'FF0563C1' }, underline: true }
  }
  right(14, 'E-Mail:', doc.staffEmail, { link: true })
  ws.mergeCells('A15:H15')
  line(15, 'bottom')

  // 16~17: 표 머리
  ws.mergeCells('A16:A17')
  ws.mergeCells('B16:C16')
  ws.mergeCells('B17:C17')
  const heads: [string, string, string][] = [
    ['B', 'Material', '서비스 항목'],
    ['D', 'Language', '언어'],
    ['E', 'Deadline', '마감일'],
    ['F', 'Page', '페이지'],
    ['G', 'Unit Price', '단가'],
    ['H', 'Amount', '금액'],
  ]
  for (const [col, en, ko] of heads) {
    cell(`${col}16`, en, { h: 'center' })
    cell(`${col}17`, ko, { h: 'center', bold: true })
  }
  fill(16)
  fill(17)
  line(16, 'top')
  line(17, 'bottom')

  // 18~: 품목 줄 (샘플처럼 적어도 6줄)
  const first = 18
  const rows = Math.max(doc.lines.length, 6)
  const last = first + rows - 1
  doc.lines.forEach((l, i) => {
    const r = first + i
    const R = String(r)
    ws.getRow(r).height = 20.1
    cell(`A${R}`, i + 1, { h: 'center' })
    cell(`B${R}`, l.item, { h: 'center', wrap: true })
    cell(`D${R}`, l.lang, { h: 'center' })
    cell(`E${R}`, l.deadline, { h: 'center' })
    const vol = numOrText(l.volume)
    const price = numOrText(l.price)
    cell(`F${R}`, vol, { h: 'right', fmt: typeof vol === 'number' ? fmtOf(vol) : undefined })
    // 부가세 포함 단가는 숫자 그대로(금액 수식이 맞게) 표시 형식에만 ' (VAT 포함)' (팀장님 2026-12-02).
    cell(`G${R}`, price, { h: 'right', fmt: typeof price === 'number' ? `${fmtOf(price)}${l.vatIncl ? '" (VAT 포함)"' : ''}` : undefined })
    const amount = t.amounts[i] ?? 0
    const autoLine = l.amount === null && typeof vol === 'number' && typeof price === 'number'
    cell(`H${R}`, autoLine ? { formula: `F${R}*G${R}`, result: amount } : amount, { h: 'right', fmt: fmtOf(amount) })
  })
  for (let r = first; r <= last; r++) {
    ws.getRow(r).height = 20.1
    if (r >= first + doc.lines.length) ws.mergeCells(`B${String(r)}:C${String(r)}`)
  }
  // 서비스 항목 · 언어 · 마감일 — 윗줄과 같으면 합친다 (서비스 항목은 B:C 두 칸).
  for (const key of MERGE_KEYS) {
    const spans = mergeSpans(doc.lines, key)
    spans.forEach((n, i) => {
      if (n === 0) return
      const r = first + i
      if (key === 'item') ws.mergeCells(`B${String(r)}:C${String(r + Math.max(n, 1) - 1)}`)
      else if (n > 1) ws.mergeCells(`${key === 'lang' ? 'D' : 'E'}${String(r)}:${key === 'lang' ? 'D' : 'E'}${String(r + n - 1)}`)
    })
  }

  // 합계 다섯 줄
  const S = last + 1
  const s = (k: number) => String(S + k)
  for (let k = 0; k < 5; k++) {
    ws.getRow(S + k).height = 18.75
    ws.mergeCells(`A${s(k)}:C${s(k)}`)
  }
  const sumVal = (manual: string | undefined, formula: string, result: number) => (manual !== undefined && num(manual) !== null ? result : { formula, result })
  const o = doc.overrides
  const coin = doc.coin && doc.coin !== 'KRW' ? ` (${doc.coin})` : ''
  label(`A${s(0)}`, '합  계')
  cell(`F${s(0)}`, sumVal(o.volume, `SUM(F${String(first)}:F${String(last)})`, t.volume), { h: 'right', fmt: fmtOf(t.volume) })
  cell(`H${s(0)}`, sumVal(o.sum, `SUM(H${String(first)}:H${String(last)})`, t.sum), { h: 'right', bold: true, fmt: fmtOf(t.sum) })
  cell(`A${s(1)}`, ' 절  사', { bold: true, color: RED })
  cell(`H${s(1)}`, t.discount, { h: 'right', bold: true, color: RED, fmt: fmtOf(t.discount) })
  label(`A${s(2)}`, `공급가액${coin}`)
  // 부가세 포함 줄이 있으면 역산한 값 그대로 (수식으로는 줄마다의 포함 여부를 나타낼 수 없다).
  cell(`H${s(2)}`, t.inclusive ? t.supply : sumVal(o.supply, `H${s(0)}-H${s(1)}`, t.supply), { h: 'right', fmt: fmtOf(t.supply) })
  label(`A${s(3)}`, '부가세(VAT)')
  cell(`H${s(3)}`, doc.coin === 'KRW' && !t.inclusive ? sumVal(o.vat, `ROUND(H${s(2)}*0.1,0)`, t.vat) : t.vat, { h: 'right', fmt: fmtOf(t.vat) })
  cell(`A${s(4)}`, ` 총합계(부가세 포함)${coin}`, { bold: true })
  cell(`H${s(4)}`, sumVal(o.total, `H${s(2)}+H${s(3)}`, t.total), { h: 'right', bold: true, size: 11, fmt: fmtOf(t.total) })
  fill(S + 4)
  line(S, 'top')
  line(S, 'bottom')
  line(S + 4, 'bottom')

  // 결제정보 · 비고
  ws.mergeCells(`A${s(5)}:H${s(5)}`)
  ws.mergeCells(`A${s(6)}:B${s(6)}`)
  ws.mergeCells(`C${s(6)}:H${s(6)}`)
  ws.mergeCells(`A${s(7)}:B${s(7)}`)
  ws.mergeCells(`C${s(7)}:H${s(7)}`)
  ws.getRow(S + 6).height = Math.max(70.5, 16 * (doc.payInfo.split('\n').length + 1))
  ws.getRow(S + 7).height = Math.max(78, 16 * (doc.note.split('\n').length + 1))
  cell(`A${s(6)}`, ' 결제정보', { bold: true, v: 'top' })
  cell(`C${s(6)}`, `\n${doc.payInfo}`, { wrap: true, v: 'top' })
  cell(`A${s(7)}`, ' 비고', { bold: true, v: 'top' })
  const [head, ...rest] = doc.note.split('\n')
  cell(`C${s(7)}`, { richText: [{ text: head ?? '', font: { name: FONT, size: 10, color: { argb: RED } } }, ...(rest.length ? [{ text: `\n${rest.join('\n')}`, font: { name: FONT, size: 10 } }] : [])] }, { wrap: true, v: 'top' })
  ws.mergeCells(`A${s(8)}:H${s(8)}`)
  ws.mergeCells(`A${s(9)}:H${s(9)}`)
  ws.getRow(S + 9).height = 46.5

  // 그림 — 로고, 직인, 인증 로고
  const [logo, seal, certs] = await Promise.all([dataUrl(logoUrl), dataUrl(sealUrl), dataUrl(certsUrl)])
  ws.addImage(wb.addImage({ base64: logo, extension: 'png' }), { tl: { col: 0, row: 0.15 }, ext: { width: 205, height: 80 } })
  ws.addImage(wb.addImage({ base64: seal, extension: 'png' }), { tl: { nativeCol: 7, nativeColOff: 460000, nativeRow: 4, nativeRowOff: 85725 } as never, ext: { width: 62, height: 64 } })
  ws.addImage(wb.addImage({ base64: certs, extension: 'png' }), { tl: { col: 4.6, row: S + 8.2 }, ext: { width: 270, height: 53 } })

  ws.pageSetup.printArea = `A1:H${s(9)}`
  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

/** 받은 Blob 을 파일로 내려받게 한다. */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
