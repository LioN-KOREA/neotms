/* xlsx 내려받기 — 브라우저 전용(DOM). 만드는 쪽(xlsx.ts)은 테스트가 쓰므로 DOM 을 두지 않는다. */
import { buildXlsx, type XlsxSheet } from './xlsx'

/** 브라우저에서 내려받기. */
export function downloadXlsx(fileName: string, sheet: XlsxSheet): void {
  const bytes = buildXlsx(sheet)
  const blob = new Blob([bytes as BlobPart], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName.endsWith('.xlsx') ? fileName : `${fileName}.xlsx`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
