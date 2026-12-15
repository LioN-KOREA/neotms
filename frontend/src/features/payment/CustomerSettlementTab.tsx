/**
 * 결제 > 정산 확인 › 업체별 정산 내역 (팀장님 2026-12-15, db/044).
 *
 * 업체마다 한 줄: 순번 / 거래처명 / 전기 이월(매출 기준 ⇄ 발행 기준) / 매출액 / 청구액 / 카드결제액 / 계좌송금액 /
 * 매출 대비 잔액 / 청구 대비 잔액 / 상태 / 영업담당자. 금액은 모두 부가세 포함가. 계산은 서버 customerSettlementModel.ts.
 * 두 잔액에는 각자의 전기 이월이 더해져 있다 (매출 대비 = 매출 이월, 청구 대비 = 발행 이월).
 * 검색: 정산상태 · 날짜 범위(기준 드롭다운 시작일/종료일/발행일 + ‹연›‹반기›‹분기›‹월› + 날짜 두 칸) → 서버, 거래처명/상태/영업담당자 + 검색어 → 화면에서 거름.
 * 처음 화면 = 금년·발행일 기준 (팀장님 결정).
 *
 * 국내/해외 (팀장님 2026-12-15, db/045) — 업체 통화(cus_coin)가 KRW·없음이면 국내, 그 밖이면 해외.
 *   * 국내 탭 = 위 그대로 (해외 업체만 빠짐).
 *   * 해외 탭 = 카드결제액·청구 대비 잔액 없음, 전기 이월은 매출 기준만, 계좌송금액 오른쪽에 통화 열, 금액은 모두 그 업체 통화.
 *     통화가 섞이므로 합계는 통화마다 한 줄.
 */
import { useState, type FormEvent } from 'react'
import { SETTLE_BASES, useCustomerSettlements, type CustomerSettlementRow, type SettleBasis, type SettlementRange, type SettlementScope } from '@/apis/settlement.api'
import { DateField } from '@/shared/ui/DateField'
import { TableState } from '@/shared/ui/Feedback'
import { StatusChip } from '@/shared/ui/StatusChip'
import ui from '@/shared/ui/ui.module.css'
import { todayKst } from '@/shared/utils/format'
import { downloadXlsx } from '@/shared/utils/downloadXlsx'
import type { XlsxSheet } from '@/shared/utils/xlsx'
import { PeriodButtons } from './PeriodButtons'
import { filterCustomers, quickRange, SEARCH_FIELDS, SETTLE_FILTERS, type SearchField, type SettleFilter } from './settlementView'

const money = (v: number) => v.toLocaleString('ko-KR', { maximumFractionDigits: 2 })
const ORANGE = '#EC9820'

type CarryMode = 'sales' | 'issued'

export function CustomerSettlementTab({ enabled, scope = 'domestic' }: { enabled: boolean; scope?: SettlementScope }) {
  const abroad = scope === 'overseas'
  const COLS = abroad ? 10 : 11
  const idp = abroad ? 'csto' : 'cst'
  const today = todayKst()
  const [draft, setDraft] = useState<SettlementRange>(() => ({ basis: 'issue', ...quickRange('thisYear', today) }))
  const [range, setRange] = useState(draft)
  const [settle, setSettle] = useState<SettleFilter>('')
  const [field, setField] = useState<SearchField>('customer')
  const [q, setQ] = useState('')
  const [carry, setCarry] = useState<CarryMode>('sales')
  const list = useCustomerSettlements(range, scope, enabled)
  const rows = filterCustomers(list.data?.items ?? [], settle, field, q)

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    setRange(draft)
  }
  const carryOf = (r: CustomerSettlementRow) => (abroad || carry === 'sales' ? r.carrySales : r.carryIssued)
  const t = rows.reduce(
    (a, r) => ({
      carry: a.carry + carryOf(r),
      sales: a.sales + r.sales,
      billed: a.billed + r.billed,
      card: a.card + r.card,
      transfer: a.transfer + r.transfer,
      leftSales: a.leftSales + r.leftSales,
      leftBilled: a.leftBilled + r.leftBilled,
    }),
    { carry: 0, sales: 0, billed: 0, card: 0, transfer: 0, leftSales: 0, leftBilled: 0 },
  )
  const carryLabel = abroad || carry === 'sales' ? '전기 이월 (매출 기준)' : '전기 이월 (발행 기준)'
  /** 해외 탭 합계 — 통화마다 한 줄. */
  const coinTotals = abroad
    ? [...new Set(rows.map((r) => r.coin ?? ''))].sort().map((coin) => {
        const rs = rows.filter((r) => (r.coin ?? '') === coin)
        const sum = (f: (r: CustomerSettlementRow) => number) => rs.reduce((a, r) => a + f(r), 0)
        return { coin, carry: sum(carryOf), sales: sum((r) => r.sales), billed: sum((r) => r.billed), transfer: sum((r) => r.transfer), leftSales: sum((r) => r.leftSales) }
      })
    : []
  const basisLabel = SETTLE_BASES.find((b) => b.value === range.basis)?.label ?? ''

  const onDownload = () => {
    if (abroad) {
      const headA = ['순번', '거래처명', carryLabel, '매출액', '청구액', '계좌송금액', '통화', '매출 대비 잔액', '상태', '영업담당자']
      const sheetA: XlsxSheet = {
        name: '업체별 정산 내역(해외)',
        widths: [6, 24, 16, 14, 14, 14, 8, 15, 10, 10],
        rows: [
          headA.map((v) => ({ v, bold: true })),
          ...rows.map((r, i) => [i + 1, r.customerName, carryOf(r), r.sales, r.billed, r.transfer, r.coin ?? '', r.leftSales, r.state, r.salesName ?? '']),
          ...coinTotals.map((c) => ['', { v: `합계 (${c.coin})`, bold: true }, c.carry, c.sales, c.billed, c.transfer, c.coin, c.leftSales, '', '']),
        ],
      }
      downloadXlsx(`업체별 정산 내역(해외)_${basisLabel}_${range.from || '처음'}~${range.to || '끝'}`, sheetA)
      return
    }
    const head = ['순번', '거래처명', carryLabel, '매출액', '청구액', '카드결제액', '계좌송금액', '매출 대비 잔액', '청구 대비 잔액', '상태', '영업담당자']
    const sheet: XlsxSheet = {
      name: '업체별 정산 내역',
      widths: [6, 24, 16, 14, 14, 14, 14, 15, 15, 10, 10],
      rows: [
        head.map((v) => ({ v, bold: true })),
        ...rows.map((r, i) => [i + 1, r.customerName, carryOf(r), r.sales, r.billed, r.card, r.transfer, r.leftSales, r.leftBilled, r.state, r.salesName ?? '']),
        ['', { v: '합계', bold: true }, t.carry, t.sales, t.billed, t.card, t.transfer, t.leftSales, t.leftBilled, '', ''],
      ],
    }
    downloadXlsx(`업체별 정산 내역_${basisLabel}_${range.from || '처음'}~${range.to || '끝'}`, sheet)
  }

  const numTd = (v: number, warn = false) => (
    <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: warn && Math.abs(v) >= 1 ? ORANGE : undefined }}>{money(v)}</td>
  )

  return (
    <>
      <form className={`${ui.filterBar} ${ui.poSearchBar}`} onSubmit={onSearch}>
        <div className={ui.filterField}>
          <span className={ui.label}>정산상태</span>
          <span className={ui.payToggles}>
            <span className={ui.jobTabs} role="group" aria-label="정산상태">
              {SETTLE_FILTERS.map((s) => (
                <button key={s.value || 'all'} type="button" className={`${ui.jobTab} ${settle === s.value ? ui.jobTabOn : ''}`} aria-pressed={settle === s.value} onClick={() => setSettle(s.value)}>
                  {s.label}
                </button>
              ))}
            </span>
          </span>
        </div>
        {/* 날짜 범위 (팀장님 2026-12-15): [기준 ▾] ‹연›‹반기›‹분기›‹월› 밑에 날짜 두 칸 — 날짜 칸은 옆 검색어 칸과 같은 높이. */}
        <div className={ui.filterField}>
          <label className={ui.label} htmlFor={`${idp}-basis`}>
            날짜 범위
          </label>
          <div className={ui.settleDateTop}>
            <select
              id={`${idp}-basis`}
              className={`${ui.select} ${ui.settleBasisSelect}`}
              aria-label="날짜 기준"
              value={draft.basis}
              onChange={(e) => {
                const next = { ...draft, basis: e.target.value as SettleBasis }
                setDraft(next)
                setRange(next)
              }}
            >
              {SETTLE_BASES.map((b) => (
                <option key={b.value} value={b.value}>
                  {b.label}
                </option>
              ))}
            </select>
            <PeriodButtons
              inline
              from={draft.from}
              to={draft.to}
              today={today}
              onPick={(r) => {
                const next = { ...draft, ...r }
                setDraft(next)
                setRange(next)
              }}
            />
          </div>
          <div className={ui.poDateRange}>
            <DateField id={`${idp}-from`} label="부터" noLabel noButtons value={draft.from} onChange={(v) => setDraft((p) => ({ ...p, from: v }))} />
            <DateField id={`${idp}-to`} label="까지" noLabel noButtons value={draft.to} onChange={(v) => setDraft((p) => ({ ...p, to: v }))} />
          </div>
        </div>
        <div className={ui.filterField}>
          <span className={ui.label}>검색</span>
          <span className={ui.payToggles}>
            <span className={ui.jobTabs} role="group" aria-label="검색 항목">
              {SEARCH_FIELDS.map((f) => (
                <button key={f.value} type="button" className={`${ui.jobTab} ${field === f.value ? ui.jobTabOn : ''}`} aria-pressed={field === f.value} onClick={() => setField(f.value)}>
                  {f.label}
                </button>
              ))}
            </span>
          </span>
          <input
            className={`${ui.input} ${ui.searchInput}`}
            style={{ marginTop: 4 }}
            type="search"
            aria-label="검색어"
            placeholder={`${SEARCH_FIELDS.find((f) => f.value === field)?.label ?? ''} 검색`}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoComplete="off"
          />
        </div>
        <div className={ui.spacer} />
        <div className={ui.payActions}>
          <div className={ui.payActionsTop}>
            <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`}>
              조회
            </button>
            <button type="button" className={ui.btn} disabled={rows.length === 0} onClick={onDownload} title="지금 보이는 표를 엑셀로">
              다운로드
            </button>
          </div>
        </div>
      </form>

      <div className={ui.cardHeader} style={{ borderTop: '1px solid #eceff3' }}>
        <span>
          {rows.length}곳 · {basisLabel} {range.from || '처음'} ~ {range.to || '끝'} · {abroad ? '금액은 모두 그 업체 통화' : '금액은 부가세 포함'}
        </span>
        <span className={ui.spacer} />
        <span className={ui.hint}>
          {abroad
            ? '업체 통화가 원화가 아닌 업체입니다. 원화로 넣은 금액은 작업 환율로 바꿔 보입니다. 매출 대비 잔액에는 전기 이월이 더해져 있습니다.'
            : '두 잔액에는 전기 이월이 더해져 있습니다 (매출 대비 = 매출 기준 이월, 청구 대비 = 발행 기준 이월)'}
        </span>
      </div>

      <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th style={{ textAlign: 'right' }}>순번</th>
              <th>거래처명</th>
              {abroad ? (
                <th style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>전기 이월 (매출 기준)</th>
              ) : (
              <th style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                전기 이월{' '}
                <span className={ui.jobTabs} role="group" aria-label="전기 이월 기준" style={{ verticalAlign: 'middle' }}>
                  {(['sales', 'issued'] as const).map((m) => (
                    <button key={m} type="button" className={`${ui.jobTab} ${carry === m ? ui.jobTabOn : ''}`} aria-pressed={carry === m} onClick={() => setCarry(m)}>
                      {m === 'sales' ? '매출 기준' : '발행 기준'}
                    </button>
                  ))}
                </span>
              </th>
              )}
              <th style={{ textAlign: 'right' }}>매출액</th>
              <th style={{ textAlign: 'right' }}>청구액</th>
              {abroad ? null : <th style={{ textAlign: 'right' }}>카드결제액</th>}
              <th style={{ textAlign: 'right' }}>계좌송금액</th>
              {abroad ? <th>통화</th> : null}
              <th style={{ textAlign: 'right' }}>매출 대비 잔액</th>
              {abroad ? null : <th style={{ textAlign: 'right' }}>청구 대비 잔액</th>}
              <th>상태</th>
              <th>영업담당자</th>
            </tr>
          </thead>
          <tbody>
            <TableState isLoading={list.isLoading} error={list.error} isEmpty={rows.length === 0} emptyText="조건에 맞는 업체가 없습니다." colSpan={COLS} />
            {rows.map((r, i) => (
              <tr key={r.customerId}>
                <td style={{ textAlign: 'right' }} className={ui.cellMuted}>
                  {i + 1}
                </td>
                <td title={r.projects > 0 ? `이번 범위 프로젝트 ${String(r.projects)}개` : undefined}>{r.customerName || <span className={ui.cellMuted}>-</span>}</td>
                {numTd(carryOf(r))}
                {numTd(r.sales)}
                {numTd(r.billed)}
                {abroad ? null : numTd(r.card)}
                {numTd(r.transfer)}
                {abroad ? (
                  <td style={{ whiteSpace: 'nowrap' }} title={r.rateMissing ? '환율을 찾지 못해 원화 금액을 그대로 보입니다' : undefined}>
                    {r.coin}
                    {r.rateMissing ? <span style={{ color: ORANGE }}> (환율 없음)</span> : null}
                  </td>
                ) : null}
                {numTd(r.leftSales, true)}
                {abroad ? null : numTd(r.leftBilled, true)}
                <td>
                  <StatusChip value={r.state} />
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>{r.salesName || <span className={ui.cellMuted}>-</span>}</td>
              </tr>
            ))}
            {abroad
              ? coinTotals.map((c) => (
                  <tr key={`sum-${c.coin}`} style={{ fontWeight: 700, background: '#f7f8fa' }}>
                    <td />
                    <td>합계 ({c.coin})</td>
                    {numTd(c.carry)}
                    {numTd(c.sales)}
                    {numTd(c.billed)}
                    {numTd(c.transfer)}
                    <td>{c.coin}</td>
                    {numTd(c.leftSales, true)}
                    <td />
                    <td />
                  </tr>
                ))
              : null}
            {!abroad && rows.length > 0 ? (
              <tr style={{ fontWeight: 700, background: '#f7f8fa' }}>
                <td />
                <td>합계</td>
                {numTd(t.carry)}
                {numTd(t.sales)}
                {numTd(t.billed)}
                {numTd(t.card)}
                {numTd(t.transfer)}
                {numTd(t.leftSales, true)}
                {numTd(t.leftBilled, true)}
                <td />
                <td />
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </>
  )
}
