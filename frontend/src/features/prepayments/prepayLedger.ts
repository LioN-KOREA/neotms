/*
 * 선결제 장부 (팀장님 2026-11-30) — 화면 표와 엑셀 파일이 같은 줄을 쓴다.
 *
 *   맨 위: 선결제 정보 몇 줄 → 머리줄 → '선결제 입금' 줄(잔액 = 합계) → 연결된 작업(연결 순서) → 합계 줄.
 *   작업 줄: 날짜(연결일) / 프로젝트 / 작업 / 공급가 / 세액 / 합계 / 충당액 / 부족액(추가 정산) / 잔액.
 */
import type { PrepaymentDetail } from '../../apis/neotms.types'
import type { XlsxCell, XlsxSheet } from '../../shared/utils/xlsx'

export const LEDGER_HEADERS = [
  '날짜',
  '프로젝트 코드',
  '프로젝트명',
  '작업 코드',
  '작업명',
  '공급가',
  '세액',
  '합계',
  '충당액',
  '부족액(추가 정산)',
  '잔액',
] as const

export const LEDGER_WIDTHS = [12, 14, 28, 14, 30, 13, 11, 13, 13, 16, 13]

const num = (v: string | null | undefined): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
/** 한국 시각의 YYYY-MM-DD — 입금일 칸과 같은 모양. */
export const day = (v: string | null | undefined): string => {
  if (!v) return ''
  const t = Date.parse(v)
  return Number.isNaN(t) ? '' : new Date(t + 9 * 3600_000).toISOString().slice(0, 10)
}

export interface LedgerTable {
  info: [string, string][]
  /** 숫자 칸은 number, 굵은 줄은 bold. */
  rows: { cells: (string | number | null)[]; kind: 'deposit' | 'job' | 'total' }[]
}

export function ledgerTable(d: PrepaymentDetail): LedgerTable {
  const p = d.prepayment
  const total = num(p.totalAmount) ?? 0
  const rows: LedgerTable['rows'] = [
    {
      kind: 'deposit',
      cells: [p.paidDay ?? '', '', '선결제 입금', '', '', num(p.supplyAmount), num(p.vatAmount), total, null, null, total],
    },
  ]
  let sup = 0
  let vat = 0
  let tot = 0
  let alloc = 0
  let short = 0
  for (const r of d.ledger) {
    sup += num(r.supply) ?? 0
    vat += num(r.vat) ?? 0
    tot += num(r.total) ?? 0
    alloc += num(r.allocated) ?? 0
    short += num(r.shortfall) ?? 0
    rows.push({
      kind: 'job',
      cells: [
        day(r.linkedAt),
        r.prjCode ?? '',
        r.prjName ?? '',
        r.jobCode ?? '',
        r.jobName ?? '',
        num(r.supply),
        num(r.vat),
        num(r.total),
        num(r.allocated),
        num(r.shortfall),
        num(r.balanceAfter),
      ],
    })
  }
  rows.push({
    kind: 'total',
    cells: ['합계', '', `작업 ${d.ledger.length}건`, '', '', sup, vat, tot, alloc, short, Math.max(0, total - alloc)],
  })
  return {
    info: [
      ['선결제', `${p.prepayCode} ${p.prepayName}`],
      ['업체', p.customerName ?? ''],
      ['담당자', p.contactName ?? ''],
      ['선결제액', `${total.toLocaleString('ko-KR')}원 (공급가 ${Number(p.supplyAmount).toLocaleString('ko-KR')} + 세액 ${Number(p.vatAmount).toLocaleString('ko-KR')})`],
      ['입금일', p.paidDay ?? ''],
      ['결제 방식', p.payMethod ?? ''],
      ...(p.payMethod === '세금계산서' ? [['세금계산서 발행일', p.taxInvoiceDay ?? ''] as [string, string]] : []),
      ...(p.payMethod === '현금영수증' ? [['현금영수증 발행일', p.cashReceiptDay ?? ''] as [string, string]] : []),
    ],
    rows,
  }
}

export function ledgerSheet(d: PrepaymentDetail): XlsxSheet {
  const t = ledgerTable(d)
  const rows: XlsxCell[][] = [
    ...t.info.map(([k, v]) => [{ v: k, bold: true }, v] as XlsxCell[]),
    [],
    LEDGER_HEADERS.map((h) => ({ v: h, bold: true })),
    ...t.rows.map((r) => (r.kind === 'job' ? r.cells : r.cells.map((v) => ({ v, bold: true })))),
  ]
  return { name: `${d.prepayment.prepayCode} 장부`, widths: LEDGER_WIDTHS, rows }
}

export const ledgerFileName = (d: PrepaymentDetail): string =>
  `선결제 장부_${d.prepayment.prepayCode}_${d.prepayment.prepayName}`.replace(/[\\/:*?"<>|]/g, ' ')
