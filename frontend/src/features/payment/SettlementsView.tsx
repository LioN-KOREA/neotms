/**
 * 결제 > 정산 확인 (팀장님 2026-12-07) — 경영지원부·시스템관리자. DB 변경 없음.
 *
 * 세금계산서·나라빌로 발행한 청구 줄이 있는 프로젝트를 프로젝트마다 한 줄로 모은다 (팀장님 결정).
 *   열: 최근 발행일 / PRCODE / 업체명 / 프로젝트명 / 영업담당 / 발행 방식 / 발행액 / 정산액 / 정산 잔액 / 정산상태 / 최근 정산일 / 정산 방식
 *   검색: 발행일 범위 · 발행 방식 · 정산상태 · 검색어 → [조회]. [다운로드] 는 지금 표를 엑셀로.
 *   [정산 내역 일괄 등록] — SettlementBulkModal (붙여넣기 시트).
 */
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useProfile } from '@/apis/queries/neotms.query'
import { ISSUED_METHODS, SETTLE_FILTERS, useSettlements, type SettlementFilter } from '@/apis/settlement.api'
import { mayHandleSettlements } from '@/shared/billingAccess'
import { DateField } from '@/shared/ui/DateField'
import { ErrorNotice, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import { StatusChip } from '@/shared/ui/StatusChip'
import ui from '@/shared/ui/ui.module.css'
import { todayKst } from '@/shared/utils/format'
import { downloadXlsx } from '@/shared/utils/downloadXlsx'
import type { XlsxSheet } from '@/shared/utils/xlsx'
import { SettlementBulkModal } from './SettlementBulkModal'

const money = (v: string | number) => Number(v).toLocaleString('ko-KR', { maximumFractionDigits: 3 })
const EMPTY: SettlementFilter = { from: '', to: '', method: '', settle: '', q: '' }

export function SettlementsView() {
  const { data: profile } = useProfile()
  const allowed = mayHandleSettlements(profile)
  const [draft, setDraft] = useState<SettlementFilter>({ ...EMPTY, settle: '미정산' })
  const [filter, setFilter] = useState(draft)
  const list = useSettlements(filter, allowed)
  const rows = list.data?.items ?? []
  const [bulk, setBulk] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  if (profile && !allowed) {
    return (
      <div className={ui.page}>
        <ErrorNotice sticky error="정산 확인 권한이 없습니다. 시스템관리자에게 역할 관리에서 권한을 받아 주세요." />
      </div>
    )
  }

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    setFilter(draft)
  }

  const totals = rows.reduce((t, r) => ({ issued: t.issued + Number(r.issuedAmount), settled: t.settled + Number(r.settledAmount), left: t.left + Number(r.settleLeft) }), {
    issued: 0,
    settled: 0,
    left: 0,
  })

  const onDownload = () => {
    const head = ['최근 발행일', '첫 발행일', '발행 건수', 'PRCODE', '업체명', '프로젝트명', '영업담당', 'PM', '발행 방식', '발행액', '청구·정산할 금액', '정산액', '정산 잔액', '정산상태', '최근 정산일', '정산 방식']
    const sheet: XlsxSheet = {
      name: '정산 확인',
      widths: [11, 11, 8, 13, 20, 28, 10, 10, 16, 13, 14, 13, 13, 10, 11, 16],
      rows: [
        head.map((v) => ({ v, bold: true })),
        ...rows.map((r) => [
          r.lastIssued ?? '', r.firstIssued ?? '', r.issuedCount, r.prjCode, r.customerName ?? '', r.prjName ?? '', r.salesName ?? '', r.pmName ?? '', r.methods,
          Number(r.issuedAmount), Number(r.due), Number(r.settledAmount), Number(r.settleLeft), r.settleState ?? '미정산', r.lastSettled ?? '', r.settleMethods,
        ]),
      ],
    }
    downloadXlsx(`정산 확인_${todayKst()}`, sheet)
  }

  return (
    <div className={ui.page}>
      <div className={ui.pageBar}>
        <p className={ui.pageNote}>
          세금계산서·나라빌로 발행한 프로젝트의 정산 현황입니다 (프로젝트마다 한 줄, 금액은 공급가). 입금 내역은 <b>정산 내역 일괄 등록</b>으로 엑셀·구글 시트에서
          붙여넣어 한꺼번에 등록할 수 있고, 등록하면 프로젝트 청구·정산 탭의 정산 줄로 남습니다.
        </p>
      </div>

      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}

      <div className={ui.card}>
        <div className={ui.cardHeader}>
          <span>
            {rows.length}건 · 발행액 {money(totals.issued)} · 정산액 {money(totals.settled)} · 정산 잔액 <b style={{ color: totals.left > 0 ? '#EC9820' : undefined }}>{money(totals.left)}</b>
          </span>
          <span className={ui.spacer} />
        </div>

        <form className={`${ui.filterBar} ${ui.poSearchBar}`} onSubmit={onSearch}>
          <div className={ui.filterField}>
            <span className={ui.label}>정산상태</span>
            <span className={ui.payToggles}>
              <span className={ui.jobTabs} role="group" aria-label="정산상태">
                {['', ...SETTLE_FILTERS].map((s) => (
                  <button
                    key={s || 'all'}
                    type="button"
                    className={`${ui.jobTab} ${draft.settle === s ? ui.jobTabOn : ''}`}
                    aria-pressed={draft.settle === s}
                    onClick={() => {
                      const next = { ...draft, settle: s }
                      setDraft(next)
                      setFilter(next)
                    }}
                  >
                    {s || '전체'}
                  </button>
                ))}
              </span>
            </span>
          </div>
          <div className={ui.poDateRange}>
            <DateField id="stl-from" label="발행일 범위" value={draft.from} onChange={(v) => setDraft((p) => ({ ...p, from: v }))} />
            <DateField id="stl-to" label="까지" quietLabel value={draft.to} onChange={(v) => setDraft((p) => ({ ...p, to: v }))} />
          </div>
          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="stl-method">
              발행 방식
            </label>
            <select id="stl-method" className={ui.select} value={draft.method} onChange={(e) => setDraft((p) => ({ ...p, method: e.target.value }))}>
              <option value="">전체</option>
              {ISSUED_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="stl-q">
              검색어
            </label>
            <input
              id="stl-q"
              className={`${ui.input} ${ui.searchInput}`}
              type="search"
              placeholder="PRCODE · 프로젝트명 · 업체명 · 영업담당"
              value={draft.q}
              onChange={(e) => setDraft((p) => ({ ...p, q: e.target.value }))}
              autoComplete="off"
            />
          </div>
          <div className={ui.spacer} />
          <div className={ui.payActions}>
            <div className={ui.payActionsTop}>
              <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`}>
                조회
              </button>
              <button type="button" className={ui.btn} disabled={rows.length === 0} onClick={onDownload} title="지금 조건의 표를 엑셀로">
                다운로드
              </button>
              <button type="button" className={ui.btn} onClick={() => setBulk(true)} title="엑셀·구글 시트에서 복사한 정산 내역을 붙여넣어 한꺼번에 등록">
                정산 내역 일괄 등록
              </button>
            </div>
          </div>
        </form>

        <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th>최근 발행일</th>
                <th>PRCODE</th>
                <th>업체명</th>
                <th>프로젝트명</th>
                <th>영업담당</th>
                <th>발행 방식</th>
                <th style={{ textAlign: 'right' }}>발행액</th>
                <th style={{ textAlign: 'right' }}>정산액</th>
                <th style={{ textAlign: 'right' }}>정산 잔액</th>
                <th>정산상태</th>
                <th>최근 정산일</th>
                <th>정산 방식</th>
              </tr>
            </thead>
            <tbody>
              <TableState isLoading={list.isLoading} error={list.error} isEmpty={rows.length === 0} emptyText="조건에 맞는 발행 건이 없습니다." colSpan={12} />
              {rows.map((r) => (
                <tr key={r.projectId}>
                  <td style={{ whiteSpace: 'nowrap' }} title={r.issuedCount > 1 ? `발행 ${String(r.issuedCount)}건 · 첫 발행 ${r.firstIssued ?? '-'}` : undefined}>
                    {r.lastIssued ?? <span className={ui.cellMuted}>-</span>}
                    {r.issuedCount > 1 ? <span className={ui.hint}> ({r.issuedCount}건)</span> : null}
                  </td>
                  <td className={ui.cellMono}>
                    <Link to={`/projects/${r.projectId}`} title="프로젝트 상세 열기">
                      {r.prjCode}
                    </Link>
                  </td>
                  <td>{r.customerName || <span className={ui.cellMuted}>-</span>}</td>
                  <td>{r.prjName}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.salesName || <span className={ui.cellMuted}>-</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.methods}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{money(r.issuedAmount)}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{money(r.settledAmount)}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: Number(r.settleLeft) > 0 ? '#EC9820' : undefined }}>{money(r.settleLeft)}</td>
                  <td>
                    <StatusChip value={r.settleState ?? '미정산'} />
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.lastSettled ?? <span className={ui.cellMuted}>-</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.settleMethods || <span className={ui.cellMuted}>-</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {bulk ? <SettlementBulkModal onClose={() => setBulk(false)} onDone={setNotice} /> : null}
    </div>
  )
}
