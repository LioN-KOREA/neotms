/**
 * PO 승인·정산 표 엑셀 내려받기 (팀장님 2026-12-03).
 *
 * 열은 화면 표와 같다: PO 코드 / 담당PM / 번역가 / 프로젝트명 / 시작일 / 마감일 / 지급일 / 총액 / 지급액 / 승인 / 승인일 / 지급.
 * 날짜는 날짜만(시간 없이), 금액은 숫자 칸으로 두고 서식에 통화를 붙인다(총액·지급액 모두 PO 통화) —
 * 엑셀에서 그대로 더하고 거를 수 있게. exceljs 는 무거워서 누를 때만 불러온다.
 */
import type { PurchaseOrderRow } from '@/apis/neotms.types'
import { MONEY_STATE_UNPAID } from '@/apis/neotms.codes'
import { toDateInputValue } from '@/shared/utils/format'

/** 'YYYY-MM-DD…' → Date(그 날 0시, 시간 없음). */
function dayOf(value: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '')
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null
}

const num = (value: string | null | undefined): number | null => {
  const t = (value ?? '').replace(/,/g, '').trim()
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/** 금액 서식 — 세 자리 쉼표, 소수는 있을 때만(`#,##0.##` 은 정수 뒤에 점이 남아 칸마다 고른다), 뒤에 통화. */
const moneyFmt = (coin: string, n: number | null) =>
  `#,##0${n !== null && !Number.isInteger(n) ? '.00' : ''}" ${coin.replace(/"/g, '')}"`

export const PO_PAYMENT_HEADERS = ['PO 코드', '담당PM', '번역가', '프로젝트명', '시작일', '마감일', '지급일', '총액', '지급액', '승인', '승인일', '지급'] as const

export async function buildPoPaymentXlsx(rows: readonly PurchaseOrderRow[]): Promise<Blob> {
  const ExcelJS = (await import('exceljs-community')).default
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('PO 승인·정산')
  ws.columns = [
    { width: 16 },
    { width: 12 },
    { width: 16 },
    { width: 36 },
    { width: 12 },
    { width: 12 },
    { width: 12 },
    { width: 18 },
    { width: 18 },
    { width: 9 },
    { width: 12 },
    { width: 11 },
  ]
  const head = ws.addRow([...PO_PAYMENT_HEADERS])
  head.font = { bold: true }
  head.alignment = { horizontal: 'center', vertical: 'middle' }
  head.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDE7C4' } }
    c.border = { bottom: { style: 'thin', color: { argb: 'FF999999' } } }
  })
  for (const r of rows) {
    const coin = r.poCoinCode?.trim() || 'KRW'
    const row = ws.addRow([
      r.poCode,
      r.poPmName ?? '',
      r.poTranName ?? '',
      r.prjName ?? r.prjCode ?? '',
      dayOf(r.poSday),
      dayOf(r.poEday),
      dayOf(r.poMoneyDay),
      num(r.poPriceSum),
      num(r.poMoneyPrice),
      r.poApproved ? '승인' : '미승인',
      r.poApproved ? dayOf(toDateInputValue(r.poApprovedAt)) : null,
      r.poMoneyState?.trim() || MONEY_STATE_UNPAID,
    ])
    for (const i of [5, 6, 7, 11]) row.getCell(i).numFmt = 'yyyy-mm-dd'
    row.getCell(8).numFmt = moneyFmt(coin, num(r.poPriceSum))
    row.getCell(9).numFmt = moneyFmt(coin, num(r.poMoneyPrice))
    for (const i of [5, 6, 7, 10, 11, 12]) row.getCell(i).alignment = { horizontal: 'center' }
  }
  ws.views = [{ state: 'frozen', ySplit: 1 }]
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: PO_PAYMENT_HEADERS.length } }
  const buf = await wb.xlsx.writeBuffer()
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}
