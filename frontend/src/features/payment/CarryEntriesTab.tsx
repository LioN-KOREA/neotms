/**
 * 결제 > 정산 확인 › 이월금 등록 내역 (팀장님 2026-12-15, db/045).
 *
 * [이월금 설정] 으로 넣은 이월금 한 줄씩: 순번 / 등록일 / 거래처명 / 이월금 / 통화 / 원화 환산 / 메모 / 등록자 / 마지막 수정 / [수정] [삭제].
 *   * 이월금 + = 받을 돈(전기 이월에 더함), − = 미리 받은 돈. 해외 업체는 그 업체 통화로, 원화 환산은 넣을 때의 작업 환율.
 *   * 합계는 통화마다 한 줄 (통화가 섞이면 더할 수 없음).
 *   * [수정] = 넣은 사람과 경영지원부·시스템관리자 (서버가 canEdit 로 알려 줌). [삭제] = 경영지원부·시스템관리자 (canDelete).
 *   * 검색 줄 (팀장님 2026-12-15) — 통화(전체/원화/외화) · 등록일 범위(오늘 +2 +4 +7 밑에 날짜 두 칸) · 검색(거래처명/메모/등록자 토글 밑에 검색어) · 조회 · 다운로드.
 *   * 탭 안 [이월금 설정] 으로 바로 넣을 수 있다.
 */
import { useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { deleteSettlementEntry, settlementKeys, useCarries, type CarryEntry, type CarryField, type CarryFilter } from '@/apis/settlement.api'
import { askConfirm } from '@/shared/ui/dialogs'
import { DateField } from '@/shared/ui/DateField'
import { ErrorNotice, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import ui from '@/shared/ui/ui.module.css'
import { todayKst } from '@/shared/utils/format'
import { downloadXlsx } from '@/shared/utils/downloadXlsx'
import type { XlsxSheet } from '@/shared/utils/xlsx'
import { CarryModal } from './CarryModal'
import { quickRange, stamp } from './settlementView'

const money = (v: string | number) => Number(v).toLocaleString('ko-KR', { maximumFractionDigits: 2 })
const COLS = 11
/** 보이는 금액 — 해외 업체 줄은 그 통화 금액, 국내는 원화. */
const shown = (r: CarryEntry) => (r.coin && r.amountFx !== null ? Number(r.amountFx) : Number(r.amount))
const coinOf = (r: CarryEntry) => (r.coin && r.amountFx !== null ? r.coin : 'KRW')
type CoinFilter = '' | 'KRW' | 'FX'
const CARRY_FIELDS: readonly { value: CarryField; label: string }[] = [
  { value: 'customer', label: '거래처명' },
  { value: 'memo', label: '메모' },
  { value: 'by', label: '등록자' },
]
const COIN_FILTERS: readonly { value: CoinFilter; label: string }[] = [
  { value: '', label: '전체' },
  { value: 'KRW', label: '원화 (국내)' },
  { value: 'FX', label: '외화 (해외)' },
]

export function CarryEntriesTab({ enabled, onAdd }: { enabled: boolean; onAdd: () => void }) {
  const qc = useQueryClient()
  const today = todayKst()
  const [draft, setDraft] = useState<CarryFilter>(() => ({ ...quickRange('thisYear', today), q: '', field: 'customer' }))
  const [filter, setFilter] = useState(draft)
  const list = useCarries(filter, enabled)
  /** 통화 거르기 (화면에서) — 검색 줄 맨 왼쪽 칸. */
  const [coinFilter, setCoinFilter] = useState<CoinFilter>('')
  const rows = (list.data?.items ?? []).filter((r) => (coinFilter === '' ? true : coinFilter === 'KRW' ? coinOf(r) === 'KRW' : coinOf(r) !== 'KRW'))
  const canDelete = list.data?.canDelete ?? false
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<CarryEntry | null>(null)
  const totals = [...new Set(rows.map(coinOf))].sort((a, b) => (a === 'KRW' ? -1 : b === 'KRW' ? 1 : a.localeCompare(b))).map((coin) => {
    const rs = rows.filter((r) => coinOf(r) === coin)
    return { coin, sum: rs.reduce((s, r) => s + shown(r), 0), krw: rs.reduce((s, r) => s + Number(r.amount), 0), n: rs.length }
  })

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    setFilter(draft)
  }

  const onDelete = async (r: CarryEntry) => {
    const ok = await askConfirm({
      title: '이월금 삭제',
      message: `${r.customerName ?? ''} 이월금 ${r.coin && r.amountFx !== null ? `${r.coin} ${money(r.amountFx)}` : `${money(r.amount)}원`}을 지울까요?`,
      detail: `${r.day ?? ''}${r.memo ? ` · ${r.memo}` : ''} — 지우면 그 업체의 전기 이월에서 빠집니다.`,
      confirmLabel: '삭제',
      tone: 'danger',
    })
    if (!ok) return
    setBusy(r.key)
    setError(null)
    try {
      await deleteSettlementEntry(r.key)
      void qc.invalidateQueries({ queryKey: settlementKeys.list })
      setNotice('이월금을 지웠습니다.')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const onDownload = () => {
    const head = ['순번', '등록일', '거래처명', '이월금', '통화', '원화 환산', '메모', '등록자', '등록일시', '마지막 수정']
    const sheet: XlsxSheet = {
      name: '이월금 등록 내역',
      widths: [6, 11, 24, 15, 7, 15, 30, 10, 17, 24],
      rows: [
        head.map((v) => ({ v, bold: true })),
        ...rows.map((r, i) => [
          i + 1,
          r.day ?? '',
          r.customerName ?? '',
          shown(r),
          coinOf(r),
          Number(r.amount),
          r.memo ?? '',
          r.createdBy ?? '',
          stamp(r.createdAt),
          r.updatedAt ? `${stamp(r.updatedAt)} ${r.updatedBy ?? ''}`.trim() : '',
        ]),
        ...totals.map((t) => ['', '', { v: `합계 (${t.coin})`, bold: true }, t.sum, t.coin, t.krw, '', '', '', '']),
      ],
    }
    downloadXlsx(`이월금 등록 내역_${filter.from || '처음'}~${filter.to || '끝'}`, sheet)
  }

  return (
    <>
      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}
      {error ? <ErrorNotice error={error} /> : null}
      <form className={`${ui.filterBar} ${ui.poSearchBar}`} onSubmit={onSearch}>
        {/* 검색 줄 (팀장님 2026-12-15) — [통화] [등록일 범위] [검색] 세 칸, 줄마다 높이를 맞춘다:
            1줄 = 이름, 2줄 = 통화 토글 · 오늘 +2 +4 +7 · 검색 항목 토글, 3줄 = 날짜 두 칸 · 검색어 칸 (빈 자리 없이). */}
        <div className={ui.filterField}>
          <span className={ui.label}>통화</span>
          <span className={ui.payToggles}>
            <span className={ui.jobTabs} role="group" aria-label="통화">
              {COIN_FILTERS.map((f) => (
                <button key={f.value || 'all'} type="button" className={`${ui.jobTab} ${coinFilter === f.value ? ui.jobTabOn : ''}`} aria-pressed={coinFilter === f.value} onClick={() => setCoinFilter(f.value)}>
                  {f.label}
                </button>
              ))}
            </span>
          </span>
        </div>
        <div className={ui.filterField}>
          <label className={ui.label} htmlFor="cry-from">
            등록일 범위
          </label>
          <div className={ui.poDateRange}>
            <DateField id="cry-from" label="등록일 범위 부터" noLabel buttonsFirst value={draft.from} onChange={(v) => setDraft((p) => ({ ...p, from: v }))} />
            <DateField id="cry-to" label="등록일 범위 까지" noLabel buttonsFirst value={draft.to} onChange={(v) => setDraft((p) => ({ ...p, to: v }))} />
          </div>
        </div>
        <div className={ui.filterField}>
          <label className={ui.label} htmlFor="cry-q">
            검색
          </label>
          <span className={ui.payToggles}>
            <span className={ui.jobTabs} role="group" aria-label="검색 항목">
              {CARRY_FIELDS.map((f) => (
                <button key={f.value} type="button" className={`${ui.jobTab} ${draft.field === f.value ? ui.jobTabOn : ''}`} aria-pressed={draft.field === f.value} onClick={() => setDraft((p) => ({ ...p, field: f.value }))}>
                  {f.label}
                </button>
              ))}
            </span>
          </span>
          <input
            id="cry-q"
            className={`${ui.input} ${ui.searchInput}`}
            style={{ marginTop: 4 }}
            type="search"
            placeholder={`${CARRY_FIELDS.find((f) => f.value === draft.field)?.label ?? ''} 검색`}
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
            <button type="button" className={ui.btn} onClick={onAdd} title="업체의 전기 이월에 금액을 더합니다">
              이월금 설정
            </button>
          </div>
        </div>
      </form>

      <div className={ui.cardHeader} style={{ borderTop: '1px solid #eceff3' }}>
        <span>
          {rows.length}건{totals.length > 0 ? ' · ' : ''}
          {totals.map((t) => (t.coin === 'KRW' ? `${money(t.sum)}원` : `${t.coin} ${money(t.sum)}`)).join(' · ')}
        </span>
        <span className={ui.spacer} />
        <span className={ui.hint}>
          + 는 받을 돈(전기 이월에 더함), − 는 미리 받은 돈. 수정은 넣은 사람과 경영지원부·시스템관리자{canDelete ? '' : ', 삭제는 경영지원부·시스템관리자만'}.
        </span>
      </div>

      <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th style={{ textAlign: 'right' }}>순번</th>
              <th>등록일</th>
              <th>거래처명</th>
              <th style={{ textAlign: 'right' }}>이월금</th>
              <th>통화</th>
              <th style={{ textAlign: 'right' }}>원화 환산</th>
              <th>메모</th>
              <th>등록자</th>
              <th>마지막 수정</th>
              <th />
              <th />
            </tr>
          </thead>
          <tbody>
            <TableState isLoading={list.isLoading} error={list.error} isEmpty={rows.length === 0} emptyText="조건에 맞는 이월금이 없습니다." colSpan={COLS} />
            {rows.map((r, i) => {
              const v = shown(r)
              const foreign = coinOf(r) !== 'KRW'
              return (
                <tr key={r.key}>
                  <td style={{ textAlign: 'right' }} className={ui.cellMuted}>
                    {i + 1}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }} title={stamp(r.createdAt)}>
                    {r.day ?? <span className={ui.cellMuted}>-</span>}
                  </td>
                  <td>{r.customerName || <span className={ui.cellMuted}>-</span>}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: v < 0 ? '#d93025' : undefined, fontWeight: 600 }}>{money(v)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{coinOf(r)}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} className={foreign ? undefined : ui.cellMuted}>
                    {foreign ? money(r.amount) : '-'}
                  </td>
                  <td style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.memo ?? undefined}>
                    {r.memo || <span className={ui.cellMuted}>-</span>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.createdBy || <span className={ui.cellMuted}>-</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }} className={ui.cellMuted}>
                    {r.updatedAt ? `${stamp(r.updatedAt)} ${r.updatedBy ?? ''}` : '-'}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {r.canEdit ? (
                      <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnGhost}`} disabled={busy === r.key} onClick={() => setEditing(r)}>
                        수정
                      </button>
                    ) : null}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {canDelete ? (
                      <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnGhost}`} style={{ color: '#d93025' }} disabled={busy === r.key} onClick={() => void onDelete(r)}>
                        {busy === r.key ? '…' : '삭제'}
                      </button>
                    ) : null}
                  </td>
                </tr>
              )
            })}
            {totals.map((t) => (
              <tr key={`sum-${t.coin}`} style={{ fontWeight: 700, background: '#f7f8fa' }}>
                <td />
                <td />
                <td>
                  합계 ({t.coin}, {t.n}건)
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: t.sum < 0 ? '#d93025' : undefined }}>{money(t.sum)}</td>
                <td>{t.coin}</td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{t.coin === 'KRW' ? '' : money(t.krw)}</td>
                <td colSpan={5} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing ? <CarryModal edit={editing} onClose={() => setEditing(null)} onDone={setNotice} /> : null}
    </>
  )
}
