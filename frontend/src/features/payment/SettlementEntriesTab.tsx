/**
 * 결제 > 정산 확인 › 정산 등록 내역 (팀장님 2026-12-15, db/044).
 *
 * TMS 에서 등록한 정산(프로젝트 상세·수정창의 정산 줄, 정산 등록 창 — PRCODE 줄은 프로젝트, 없는 줄은 업체 정산)을
 * 한 줄씩 (이월금은 2026-12-15 부터 [이월금 등록 내역] 탭). 해외 업체가 그 통화로 넣은 줄은 금액 칸에 'USD 200' 처럼 (원화는 말풍선): 등록일시 / 정산일 / 거래처명 / PRCODE / 프로젝트명 / 유형 / 금액(부가세 포함) / 등록자 / [삭제].
 * 삭제는 경영지원부 역할과 시스템관리자만 (서버가 canDelete 로 알려 줌, 확인창). 프로젝트 정산 줄을 지우면 그 프로젝트 정산상태가 다시 계산된다.
 */
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { deleteSettlementEntry, ENTRY_TYPES, settlementKeys, useSettlementEntries, type EntryFilter, type SettlementEntry } from '@/apis/settlement.api'
import { askConfirm } from '@/shared/ui/dialogs'
import { DateField } from '@/shared/ui/DateField'
import { ErrorNotice, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import ui from '@/shared/ui/ui.module.css'
import { todayKst } from '@/shared/utils/format'
import { downloadXlsx } from '@/shared/utils/downloadXlsx'
import type { XlsxSheet } from '@/shared/utils/xlsx'
import { matchQuick, QUICK_RANGES, quickRange, stamp } from './settlementView'

const money = (v: string | number) => Number(v).toLocaleString('ko-KR', { maximumFractionDigits: 2 })
const COLS = 9

export function SettlementEntriesTab({ enabled }: { enabled: boolean }) {
  const qc = useQueryClient()
  const today = todayKst()
  const [draft, setDraft] = useState<EntryFilter>(() => ({ ...quickRange('thisYear', today), type: '', q: '' }))
  const [filter, setFilter] = useState(draft)
  const list = useSettlementEntries(filter, enabled)
  const rows = list.data?.items ?? []
  const canDelete = list.data?.canDelete ?? false
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const quick = matchQuick(draft.from, draft.to, today)
  const total = rows.reduce((s, r) => s + Number(r.amount), 0)

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    setFilter(draft)
  }

  const onDelete = async (r: SettlementEntry) => {
    const what = r.prjCode ? `${r.prjCode} ${r.prjName ?? ''}` : (r.customerName ?? '')
    const ok = await askConfirm({
      title: '정산 등록 내역 삭제',
      message: `${r.type} ${r.coin && r.amountFx !== null ? `${r.coin} ${money(r.amountFx)} (원화 ${money(r.amount)}원)` : `${money(r.amount)}원`}을 지울까요?`,
      detail: `${what.trim()} · ${r.day ?? ''}${r.projectId ? ' — 지우면 이 프로젝트의 정산상태가 다시 계산됩니다.' : ''}`,
      confirmLabel: '삭제',
      tone: 'danger',
    })
    if (!ok) return
    setBusy(r.key)
    setError(null)
    try {
      await deleteSettlementEntry(r.key)
      void qc.invalidateQueries({ queryKey: settlementKeys.list })
      void qc.invalidateQueries({ queryKey: ['billing'] })
      setNotice('정산 등록 내역을 지웠습니다.')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const onDownload = () => {
    const head = ['등록일시', '정산일', '거래처명', 'PRCODE', '프로젝트명', '유형', '금액(원화, 부가세 포함)', '통화', '외화 금액', '등록자']
    const sheet: XlsxSheet = {
      name: '정산 등록 내역',
      widths: [17, 11, 24, 14, 30, 10, 18, 7, 13, 12],
      rows: [
        head.map((v) => ({ v, bold: true })),
        ...rows.map((r) => [
          stamp(r.createdAt),
          r.day ?? '',
          r.customerName ?? '',
          r.prjCode ?? '',
          r.prjName ?? '',
          r.type,
          Number(r.amount),
          r.coin ?? '',
          r.amountFx !== null ? Number(r.amountFx) : '',
          r.createdBy ?? '',
        ]),
      ],
    }
    downloadXlsx(`정산 등록 내역_${filter.from || '처음'}~${filter.to || '끝'}`, sheet)
  }

  return (
    <>
      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}
      {error ? <ErrorNotice error={error} /> : null}
      <form className={`${ui.filterBar} ${ui.poSearchBar}`} onSubmit={onSearch}>
        <div className={ui.filterField}>
          <span className={ui.label}>유형</span>
          <span className={ui.payToggles} style={{ width: 216 }}>
            <span className={ui.jobTabs} role="group" aria-label="유형">
              {['', ...ENTRY_TYPES].map((t) => (
                <button
                  key={t || 'all'}
                  type="button"
                  className={`${ui.jobTab} ${draft.type === t ? ui.jobTabOn : ''}`}
                  aria-pressed={draft.type === t}
                  onClick={() => {
                    const next = { ...draft, type: t }
                    setDraft(next)
                    setFilter(next)
                  }}
                >
                  {t || '전체'}
                </button>
              ))}
            </span>
          </span>
        </div>
        <div className={ui.filterField}>
          <div className={ui.poDateRange}>
            <DateField id="ste-from" label="정산일 범위" value={draft.from} onChange={(v) => setDraft((p) => ({ ...p, from: v }))} />
            <DateField id="ste-to" label="까지" quietLabel value={draft.to} onChange={(v) => setDraft((p) => ({ ...p, to: v }))} />
          </div>
          <span style={{ display: 'flex', gap: 4, marginTop: 4 }}>
            {QUICK_RANGES.map((k) => (
              <button
                key={k.value}
                type="button"
                className={`${ui.btn} ${ui.btnSm} ${quick === k.value ? ui.btnPrimary : ui.btnGhost}`}
                onClick={() => {
                  const next = { ...draft, ...quickRange(k.value, today) }
                  setDraft(next)
                  setFilter(next)
                }}
              >
                {k.label}
              </button>
            ))}
          </span>
        </div>
        <div className={ui.filterField}>
          <label className={ui.label} htmlFor="ste-q">
            검색어
          </label>
          <input
            id="ste-q"
            className={`${ui.input} ${ui.searchInput}`}
            type="search"
            placeholder="거래처명 · PRCODE · 프로젝트명 · 등록자"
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
            <button type="button" className={ui.btn} disabled={rows.length === 0} onClick={onDownload} title="지금 보이는 표를 엑셀로">
              다운로드
            </button>
          </div>
        </div>
      </form>

      <div className={ui.cardHeader} style={{ borderTop: '1px solid #eceff3' }}>
        <span>
          {rows.length}건 · 금액 합 {money(total)}원 (부가세 포함{rows.some((r) => r.coin) ? ', 외화 줄은 원화로 바꿔 더함' : ''})
        </span>
        <span className={ui.spacer} />
        {canDelete ? null : <span className={ui.hint}>삭제는 경영지원부와 시스템관리자만 할 수 있습니다.</span>}
      </div>

      <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th>등록일시</th>
              <th>정산일</th>
              <th>거래처명</th>
              <th>PRCODE</th>
              <th>프로젝트명</th>
              <th>유형</th>
              <th style={{ textAlign: 'right' }}>금액 (부가세 포함)</th>
              <th>등록자</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <TableState isLoading={list.isLoading} error={list.error} isEmpty={rows.length === 0} emptyText="조건에 맞는 정산 등록 내역이 없습니다." colSpan={COLS} />
            {rows.map((r) => (
              <tr key={r.key}>
                <td style={{ whiteSpace: 'nowrap' }}>{stamp(r.createdAt) || <span className={ui.cellMuted}>-</span>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{r.day ?? <span className={ui.cellMuted}>-</span>}</td>
                <td>{r.customerName || <span className={ui.cellMuted}>-</span>}</td>
                <td className={ui.cellMono}>
                  {r.projectId && r.prjCode ? (
                    <Link to={`/projects/${r.projectId}`} title="프로젝트 상세 열기">
                      {r.prjCode}
                    </Link>
                  ) : (
                    <span className={ui.cellMuted}>-</span>
                  )}
                </td>
                <td>{r.prjName || <span className={ui.cellMuted}>-</span>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{r.type}</td>
                <td
                  style={{ textAlign: 'right', whiteSpace: 'nowrap', color: Number(r.amount) < 0 ? '#d93025' : undefined }}
                  title={r.coin && r.amountFx !== null ? `원화로 ${money(r.amount)}원 (작업 환율)` : undefined}
                >
                  {r.coin && r.amountFx !== null ? `${r.coin} ${money(r.amountFx)}` : money(r.amount)}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>{r.createdBy || <span className={ui.cellMuted}>-</span>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {canDelete ? (
                    <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnGhost}`} style={{ color: '#d93025' }} disabled={busy === r.key} onClick={() => void onDelete(r)}>
                      {busy === r.key ? '…' : '삭제'}
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
