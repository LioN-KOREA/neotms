/**
 * 인보이스 파일 → 글자 줄 + 원본 보기 쪽 그림·글자 위치 (팀장님 2026-12-07, 2026-12-08).
 * 파일은 브라우저 밖으로 나가지 않는다 — 읽기는 모두 이 컴퓨터에서.
 *
 *   * PDF: pdf.js 로 글자를 위치와 함께 읽어, 같은 높이의 글자를 왼쪽부터 이어 한 줄로 만든다.
 *          글자가 거의 없는 쪽(스캔본)은 그 쪽 그림을 OCR. 쪽마다 그림(원래 크기의 2배 해상도)을 만들어 둔다.
 *   * 엑셀(xlsx): 행마다 칸 값을 ' | ' 로 잇는다. 숫자는 소수 셋째 자리로 반올림 (81.13499999… → 81.135).
 *          원본 보기에는 시트마다 데이터가 있는 범위만 엑셀처럼 그린 쪽 (invoiceSheet.ts).
 *   * 그림(png·jpg·webp 등): OCR.
 *   OCR 은 tesseract.js (영어). 처음 쓸 때 인식 데이터(몇 MB)를 내려받아 시간이 조금 걸린다.
 *   무거운 라이브러리는 이 기능을 쓸 때만 불러온다 (첫 화면을 무겁게 하지 않게).
 *
 *   쪽 크기·글자 위치의 단위는 '원래 크기' CSS px (PDF 는 1pt = 4/3px). 원본 보기가 여기에 배율을 곱한다.
 */

import type { Token } from './invoiceBoxes'
import { argbColor, formatNumber, layoutSheet, type SheetCell, type SheetLayout } from './invoiceSheet'
import { cellText, pdfLines, type PdfTextItem } from './invoiceText'

export type ExtractStep = 'pdf' | 'ocr' | 'xlsx'

export interface InvoicePage {
  /** 쪽 그림 (blob: 주소 — 다 쓰면 releaseInvoiceDoc 로 놓는다). */
  url: string
  width: number
  height: number
}

export interface Extracted {
  lines: string[]
  /** OCR 로 읽었는지 — 결과를 한 번 더 보라고 알린다. */
  ocr: boolean
  pages: InvoicePage[]
  tokens: Token[]
}

const PDF = /\.pdf$/i
const XLSX = /\.xlsx$/i
const IMAGE = /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i

export const ACCEPT = '.pdf,.xlsx,.png,.jpg,.jpeg,.webp,.bmp,.gif,.tif,.tiff'

export function fileKindOf(name: string): 'pdf' | 'xlsx' | 'image' | null {
  if (PDF.test(name)) return 'pdf'
  if (XLSX.test(name)) return 'xlsx'
  if (IMAGE.test(name)) return 'image'
  return null
}

/** PDF 1pt → CSS px. */
const PT = 4 / 3
/** 쪽 그림 해상도 (원래 크기의 몇 배) — 확대해도 글자가 흐리지 않게. */
const HI = 2

const toUrl = (canvas: HTMLCanvasElement) =>
  new Promise<string>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(URL.createObjectURL(b)) : reject(new Error('쪽 그림을 만들지 못했습니다.'))), 'image/png')
  })

/** 첫 쪽이 가로로 긴가 — 그러면 [원본 | 표] 대신 위아래 배치. */
export const isLandscape = (doc: { pages: InvoicePage[] } | undefined) => {
  const p = doc?.pages[0]
  return !!p && p.width > p.height
}

/** 원본 보기 쪽 그림을 놓는다 (창을 닫을 때). */
export function releaseInvoiceDoc(doc: { pages: InvoicePage[] } | null | undefined) {
  for (const p of doc?.pages ?? []) if (p.url.startsWith('blob:')) URL.revokeObjectURL(p.url)
}

type OcrTarget = HTMLCanvasElement | File
interface OcrJob {
  target: OcrTarget
  page: number
  /** 그림 px → 원래 크기 px. */
  scale: number
}

async function ocr(jobs: OcrJob[], onStep?: (s: ExtractStep) => void): Promise<{ lines: string[]; tokens: Token[] }> {
  onStep?.('ocr')
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng')
  try {
    const lines: string[] = []
    const tokens: Token[] = []
    for (const j of jobs) {
      const { data } = await worker.recognize(j.target)
      lines.push(...data.text.split(/\r?\n/))
      for (const w of data.words ?? []) {
        const b = w.bbox
        if (!w.text.trim()) continue
        tokens.push({ page: j.page, x: b.x0 * j.scale, y: b.y0 * j.scale, w: (b.x1 - b.x0) * j.scale, h: (b.y1 - b.y0) * j.scale, text: w.text })
      }
    }
    return { lines, tokens }
  } finally {
    await worker.terminate()
  }
}

async function fromPdf(file: File, onStep?: (s: ExtractStep) => void): Promise<Extracted> {
  onStep?.('pdf')
  const pdfjs = await import('pdfjs-dist')
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise
  const lines: string[] = []
  const tokens: Token[] = []
  const pages: InvoicePage[] = []
  const scans: OcrJob[] = []
  try {
    for (let p = 1; p <= Math.min(doc.numPages, 20); p++) {
      const page = await doc.getPage(p)
      const view = page.getViewport({ scale: PT })
      const hi = page.getViewport({ scale: PT * HI })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(hi.width)
      canvas.height = Math.ceil(hi.height)
      const ctx = canvas.getContext('2d')
      if (ctx) await page.render({ canvasContext: ctx, viewport: hi }).promise
      const index = pages.length
      const content = await page.getTextContent()
      const items = (content.items as unknown as PdfTextItem[]).filter((i) => typeof i.str === 'string' && i.str.trim() !== '')
      const chars = items.reduce((a, i) => a + i.str.trim().length, 0)
      if (chars < 20) {
        // 스캔본 — 그 쪽 그림을 OCR (원래 크기의 2배라 OCR 이 읽기 좋다).
        scans.push({ target: canvas, page: index, scale: 1 / HI })
      } else {
        lines.push(...pdfLines(items))
        for (const it of items) {
          const t = pdfjs.Util.transform(view.transform, it.transform) as number[]
          const fh = Math.hypot(t[2] ?? 0, t[3] ?? 0) || (it.height || 8) * PT
          tokens.push({ page: index, x: t[4] ?? 0, y: (t[5] ?? 0) - fh, w: (it.width || 0) * PT, h: fh * 1.2, text: it.str })
        }
      }
      pages.push({ url: await toUrl(canvas), width: view.width, height: view.height })
    }
  } finally {
    void doc.destroy()
  }
  if (scans.length === 0) return { lines, ocr: false, pages, tokens }
  const read = await ocr(scans, onStep)
  return { lines: [...lines, ...read.lines], ocr: true, pages, tokens: [...tokens, ...read.tokens] }
}

function drawSheet(layout: SheetLayout): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(layout.width * HI) + 2
  canvas.height = Math.ceil(layout.height * HI) + 2
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  ctx.scale(HI, HI)
  ctx.translate(0.5, 0.5)
  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(-1, -1, layout.width + 2, layout.height + 2)
  for (const c of layout.cells) {
    if (!c.fill) continue
    ctx.fillStyle = c.fill
    ctx.fillRect(c.x, c.y, c.w, c.h)
  }
  // 엑셀 눈금선 — 합친 칸 안쪽은 지운다.
  ctx.strokeStyle = '#D9D9D9'
  ctx.lineWidth = 0.5
  ctx.beginPath()
  for (const x of layout.cols) {
    ctx.moveTo(x, 0)
    ctx.lineTo(x, layout.height)
  }
  for (const y of layout.rows) {
    ctx.moveTo(0, y)
    ctx.lineTo(layout.width, y)
  }
  ctx.stroke()
  for (const m of layout.merged) {
    const inside = layout.cells.find((c) => c.x === m.x && c.y === m.y)
    ctx.fillStyle = inside?.fill ?? '#FFFFFF'
    ctx.fillRect(m.x + 0.5, m.y + 0.5, m.w - 1, m.h - 1)
  }
  ctx.textBaseline = 'middle'
  for (const c of layout.cells) {
    ctx.font = `${c.bold ? 'bold ' : ''}14.5px Calibri, "맑은 고딕", "Malgun Gothic", sans-serif`
    ctx.fillStyle = c.color ?? '#000000'
    ctx.save()
    ctx.beginPath()
    ctx.rect(c.x, c.y, c.w, c.h)
    ctx.clip()
    const align = c.align ?? 'left'
    ctx.textAlign = align
    const x = align === 'right' ? c.x + c.w - 3 : align === 'center' ? c.x + c.w / 2 : c.x + 3
    ctx.fillText(c.text, x, c.y + c.h / 2)
    ctx.restore()
  }
  return canvas
}

async function fromXlsx(file: File, onStep?: (s: ExtractStep) => void): Promise<Extracted> {
  onStep?.('xlsx')
  const ExcelJS = (await import('exceljs-community')).default
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await file.arrayBuffer())
  const lines: string[] = []
  const pages: InvoicePage[] = []
  const tokens: Token[] = []
  const sheets: import('exceljs-community').Worksheet[] = []
  wb.eachSheet((ws) => sheets.push(ws))
  for (const ws of sheets) {
    const cells: SheetCell[] = []
    ws.eachRow({ includeEmpty: false }, (row, r) => {
      const texts: string[] = []
      row.eachCell({ includeEmpty: false }, (cell, c) => {
        const t = cellText(cell.value)
        if (t.trim()) texts.push(t.trim())
        if (ws.state !== 'visible') return
        const v = cell.value
        const num = typeof v === 'number' ? v : typeof v === 'object' && v !== null && 'result' in v && typeof v.result === 'number' ? v.result : null
        const shown = num !== null ? formatNumber(num, cell.numFmt) : t
        if (!shown.trim()) return
        const fill = cell.fill as { type?: string; pattern?: string; fgColor?: { argb?: string } } | undefined
        const h = cell.alignment?.horizontal
        cells.push({
          r,
          c,
          text: shown,
          bold: cell.font?.bold === true,
          color: argbColor(cell.font?.color?.argb),
          fill: fill?.type === 'pattern' && fill.pattern === 'solid' ? argbColor(fill.fgColor?.argb) : undefined,
          align: h === 'center' || h === 'centerContinuous' ? 'center' : h === 'right' ? 'right' : h === 'left' ? 'left' : num !== null ? 'right' : 'left',
        })
      })
      if (texts.length) lines.push(texts.join(' | '))
    })
    const merges = ((ws.model as { merges?: string[] }).merges ?? []).filter((m) => typeof m === 'string')
    const layout = layoutSheet(
      cells,
      (c) => ws.getColumn(c).width,
      (r) => ws.getRow(r).height,
      merges,
    )
    if (!layout) continue
    const index = pages.length
    pages.push({ url: await toUrl(drawSheet(layout)), width: layout.width + 1, height: layout.height + 1 })
    for (const c of layout.cells) tokens.push({ page: index, x: c.x, y: c.y, w: c.w, h: c.h, text: c.text })
  }
  return { lines, ocr: false, pages, tokens }
}

async function fromImage(file: File, onStep?: (s: ExtractStep) => void): Promise<Extracted> {
  const url = URL.createObjectURL(file)
  const size = await new Promise<{ width: number; height: number }>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
    img.onerror = () => reject(new Error('그림을 열 수 없습니다.'))
    img.src = url
  })
  const read = await ocr([{ target: file, page: 0, scale: 1 }], onStep)
  return { lines: read.lines, ocr: true, pages: [{ url, ...size }], tokens: read.tokens }
}

export async function extractInvoiceText(file: File, onStep?: (s: ExtractStep) => void): Promise<Extracted> {
  const kind = fileKindOf(file.name)
  if (kind === 'pdf') return fromPdf(file, onStep)
  if (kind === 'xlsx') return fromXlsx(file, onStep)
  if (kind === 'image') return fromImage(file, onStep)
  throw new Error('PDF, 엑셀(xlsx), 그림 파일만 읽을 수 있습니다.')
}
