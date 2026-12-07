/**
 * 인보이스 파일 → 글자 줄 (팀장님 2026-12-07). 파일은 브라우저 밖으로 나가지 않는다 — 읽기는 모두 이 컴퓨터에서.
 *
 *   * PDF: pdf.js 로 글자를 위치와 함께 읽어, 같은 높이의 글자를 왼쪽부터 이어 한 줄로 만든다.
 *          글자가 거의 없는 쪽(스캔본)은 그 쪽을 그림으로 그려 OCR.
 *   * 엑셀(xlsx): 행마다 칸 값을 ' | ' 로 잇는다. 숫자는 소수 셋째 자리로 반올림 (81.13499999… → 81.135).
 *   * 그림(png·jpg·webp 등): OCR.
 *   OCR 은 tesseract.js (영어). 처음 쓸 때 인식 데이터(몇 MB)를 내려받아 시간이 조금 걸린다.
 *   무거운 라이브러리는 이 기능을 쓸 때만 불러온다 (첫 화면을 무겁게 하지 않게).
 */

import { cellText, pdfLines, type PdfTextItem } from './invoiceText'

export type ExtractStep = 'pdf' | 'ocr' | 'xlsx'

export interface Extracted {
  lines: string[]
  /** OCR 로 읽었는지 — 결과를 한 번 더 보라고 알린다. */
  ocr: boolean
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

type OcrTarget = HTMLCanvasElement | File

async function ocr(targets: OcrTarget[], onStep?: (s: ExtractStep) => void): Promise<string[]> {
  onStep?.('ocr')
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng')
  try {
    const out: string[] = []
    for (const t of targets) {
      const { data } = await worker.recognize(t)
      out.push(...data.text.split(/\r?\n/))
    }
    return out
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
  const scans: HTMLCanvasElement[] = []
  try {
    for (let p = 1; p <= Math.min(doc.numPages, 20); p++) {
      const page = await doc.getPage(p)
      const content = await page.getTextContent()
      const items = (content.items as unknown as PdfTextItem[]).filter((i) => typeof i.str === 'string' && i.str.trim() !== '')
      const chars = items.reduce((a, i) => a + i.str.trim().length, 0)
      if (chars < 20) {
        // 스캔본 — 그 쪽을 그림으로 (OCR 이 읽기 좋게 크게).
        const viewport = page.getViewport({ scale: 2.5 })
        const canvas = document.createElement('canvas')
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        const ctx = canvas.getContext('2d')
        if (ctx) {
          await page.render({ canvasContext: ctx, viewport }).promise
          scans.push(canvas)
        }
        continue
      }
      lines.push(...pdfLines(items))
    }
  } finally {
    void doc.destroy()
  }
  if (scans.length === 0) return { lines, ocr: false }
  return { lines: [...lines, ...(await ocr(scans, onStep))], ocr: true }
}

async function fromXlsx(file: File, onStep?: (s: ExtractStep) => void): Promise<Extracted> {
  onStep?.('xlsx')
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await file.arrayBuffer())
  const lines: string[] = []
  wb.eachSheet((ws) => {
    ws.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = []
      row.eachCell({ includeEmpty: false }, (cell) => {
        const t = cellText(cell.value)
        if (t.trim()) cells.push(t.trim())
      })
      if (cells.length) lines.push(cells.join(' | '))
    })
  })
  return { lines, ocr: false }
}

export async function extractInvoiceText(file: File, onStep?: (s: ExtractStep) => void): Promise<Extracted> {
  const kind = fileKindOf(file.name)
  if (kind === 'pdf') return fromPdf(file, onStep)
  if (kind === 'xlsx') return fromXlsx(file, onStep)
  if (kind === 'image') return { lines: await ocr([file], onStep), ocr: true }
  throw new Error('PDF, 엑셀(xlsx), 그림 파일만 읽을 수 있습니다.')
}
