/**
 * 시트 엑셀 다운로드 — exceljs 로 파일을 만들어 내려받는다 (팀장님 2026-12-09, 모든 시트 공통).
 * 칸 바꾸기는 sheetXlsxModel.ts (jest), 여기는 exceljs 에 쓰기만.
 */
import { colWidthChars, rowHeightPt, safeSheetName, toXlsxCell, type XSheetIn } from './sheetXlsxModel'

export async function downloadSheetXlsx(fileName: string, sheet: XSheetIn): Promise<void> {
  const { downloadBlob } = await import('@/features/quotes/quoteXlsx')
  const buf = await buildSheetXlsx(sheet)
  downloadBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), fileName)
}

/** 엑셀 파일 내용 (화면 없이 — Node 시험에서도 부른다). */
export async function buildSheetXlsx(sheet: XSheetIn): Promise<ArrayBuffer> {
  const ExcelJS = (await import('exceljs-community')).default
  const wb = new ExcelJS.Workbook()
  wb.creator = 'neoTMS'
  const ws = wb.addWorksheet(safeSheetName(sheet.name), {
    views: [
      {
        state: sheet.freezeRows || sheet.freezeCols ? 'frozen' : 'normal',
        xSplit: sheet.freezeCols ?? 0,
        ySplit: sheet.freezeRows ?? 0,
        showGridLines: true,
      },
    ],
  })
  sheet.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1)
    col.width = colWidthChars(c.width, sheet.zoom)
    if (c.hidden) col.hidden = true
  })
  const merges: [number, number, number, number][] = []
  sheet.rows.forEach((r, ri) => {
    const row = ws.getRow(ri + 1)
    if (r.height) row.height = rowHeightPt(r.height, sheet.zoom)
    if (r.hidden) row.hidden = true
    for (let ci = 0; ci < sheet.columns.length; ci++) {
      const src = r.cells[ci]
      const x = toXlsxCell(src, sheet.origin)
      const cell = row.getCell(ci + 1)
      if (x.rich) {
        cell.value = { richText: x.rich.map((p) => ({ text: p.text, font: { ...x.font, ...(p.color ? { color: { argb: p.color } } : x.font.color ? { color: { argb: x.font.color } } : {}) } })) } as never
      } else if (x.link && x.value !== null) {
        cell.value = { text: String(x.value), hyperlink: x.link }
      } else {
        cell.value = x.value
      }
      cell.font = { ...x.font, ...(x.font.color ? { color: { argb: x.font.color } } : {}) } as never
      if (x.numFmt) cell.numFmt = x.numFmt
      if (x.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: x.fill } }
      if (x.border) {
        const b: Record<string, unknown> = {}
        for (const [side, s] of Object.entries(x.border)) b[side] = { style: s.style, color: { argb: s.color } }
        cell.border = b as never
      }
      cell.alignment = x.align
      if (x.note) cell.note = x.note
      const down = Math.max(1, x.rowspan ?? 1)
      if (x.colspan > 1 || down > 1) {
        const end = Math.min(sheet.columns.length, ci + x.colspan)
        const bottom = ri + down
        if (end > ci + 1 || down > 1) merges.push([ri + 1, ci + 1, bottom, end])
      }
    }
    row.commit()
  })
  for (const [t, l, b, r] of merges) {
    try {
      ws.mergeCells(t, l, b, r)
    } catch {
      // 겹치는 합침은 건너뛴다 (화면에서도 앞 칸이 이긴다).
    }
  }
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer
}
