import { useMemo, useState, type FormEvent } from 'react'
import { useQueries } from '@tanstack/react-query'
import { Link } from 'react-router'
import { billingKeys, fetchProjectBilling } from '@/apis/billing.api'
import { useProfile, useProjects } from '@/apis/queries/neotms.query'
import { codeOptions, PROJECT_FILTER_STATES } from '@/apis/neotms.codes'
import { isL10nUser, mayWriteBilling } from '@/shared/billingAccess'
import { LIST_PAGE_SIZE } from '@/shared/config'
import { ErrorNotice, LoadMore, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import { StatusChip } from '@/shared/ui/StatusChip'
import { formatDate } from '@/shared/utils/format'
import { formatMoney } from '@/shared/utils/money'
import ui from '@/shared/ui/ui.module.css'
import { BillingLinesModal } from './BillingLinesModal'
import { BillingRequestModal } from './BillingRequestModal'
import { BulkBillModal } from './BulkBillModal'
import { dueOfBilling, savedSum } from './billingDraft'
import { BulkBillingRequestModal } from './BulkBillingRequestModal'
import { L10N_CORP_PREFIX, PROJECT_CORPS } from './corps'

/**
 * 업무 > 프로젝트 청구 (팀장님 2026-12-17, db/049 PROJECT_BILLING_READ — L10N·시스템관리자).
 *
 * 프로젝트 목록 + 왼쪽 선택 체크박스 + 오른쪽 관리 열의 [청구 요청]·[청구]. 표 위쪽에도 같은 두 단추가 있어 고른 프로젝트(하나 또는 여러 개)에 적용한다.
 *   * 한 줄의 [청구 요청] / 하나만 고르고 위쪽 [청구 요청] → 그 프로젝트의 청구 요청창(BillingRequestModal)
 *   * 여러 개를 고르고 [청구 요청] → 일괄 청구 요청창(BulkBillingRequestModal) — 청구 방식·발행요청일·메모 한 번, 접힌 칸에서 프로젝트별, [다음] 으로 메일
 *   * 한 줄의 [청구] / 하나만 고르고 위쪽 [청구] → 청구·정산 탭의 청구 부분만 뗀 창(BillingLinesModal)
 *   * 여러 개를 고르고 [청구] → 일괄 청구창(BulkBillModal) — 일괄 입력란 + 접힌 프로젝트별 칸
 * 청구 요청·청구 권한은 서버가 다시 확인한다(영업담당·L10N·시스템관리자).
 */

type SearchField = 'all' | 'prjCode' | 'prjName' | 'customer'
const SEARCH_FIELDS: { value: SearchField; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'prjCode', label: 'PRCODE' },
  { value: 'prjName', label: '프로젝트명' },
  { value: 'customer', label: '고객사' },
]

type Modal = { kind: 'request' | 'bill'; ids: string[] } | null

export function ProjectBillingView() {
  /*
   * 법인 (팀장님 2026-12-18): L10N 이 들어오면 LioNKOREA 법인만 보인다 — 직접 고르기 전까지의 기본값이다.
   * corp 가 null 이면 '아직 안 골랐다' 라서 기본값을 따르고, '' 는 '전체' 를 직접 고른 것이다.
   * 프로필은 늦게 올 수 있어 기본값을 state 에 복사하지 않고 그때그때 계산한다.
   */
  const { data: profile } = useProfile()
  const defaultCorp = isL10nUser(profile) ? L10N_CORP_PREFIX : ''
  const [draft, setDraft] = useState({ field: 'all' as SearchField, term: '', state: '', corp: null as string | null })
  const [applied, setApplied] = useState(draft)
  const [picked, setPicked] = useState<string[]>([])
  const [modal, setModal] = useState<Modal>(null)
  const mayBilling = mayWriteBilling(profile) // [청구](청구 줄 적기)는 '청구·정산 등록' 권한 (팀장님 2026-12-29)
  const [notice, setNotice] = useState<string | null>(null)

  const query = useProjects({
    limit: LIST_PAGE_SIZE,
    searchField: applied.term ? applied.field : undefined,
    searchTerm: applied.term || undefined,
    state: applied.state || undefined,
    corpPrefix: (applied.corp ?? defaultCorp) || undefined,
  })
  const rows = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data])
  /*
   * 청구요청액/매출액 · 청구액/매출액 (팀장님 2026-12-18) — 프로젝트마다 청구·정산 탭과 같은 값을 읽는다.
   * 청구·청구 요청 창과 같은 쿼리 키라서, 거기서 저장하면 이 표도 바로 바뀐다.
   */
  const billings = useQueries({
    queries: rows.map((r) => ({
      queryKey: billingKeys.project(r.id),
      queryFn: ({ signal }: { signal?: AbortSignal }) => fetchProjectBilling(r.id, signal),
      staleTime: 30_000,
    })),
  })
  const allOn = rows.length > 0 && rows.every((r) => picked.includes(r.id))

  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    setApplied({ ...draft, term: draft.term.trim() })
    setPicked([])
  }
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const open = (kind: 'request' | 'bill', ids: string[]) => ids.length > 0 && setModal({ kind, ids })

  return (
    <div className={ui.page}>
      <div className={ui.pageBar}>
        <p className={ui.pageNote}>프로젝트를 골라 청구 요청이나 청구를 한 번에 처리합니다.</p>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className={`${ui.btn} ${ui.btnBilling}`} disabled={picked.length === 0} onClick={() => open('request', picked)} title="고른 프로젝트에 청구 요청">
            청구 요청{picked.length > 0 ? ` (${picked.length})` : ''}
          </button>
          {mayBilling ? (
            <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={picked.length === 0} onClick={() => open('bill', picked)} title="고른 프로젝트의 청구 줄 적기">
              청구{picked.length > 0 ? ` (${picked.length})` : ''}
            </button>
          ) : null}
        </div>
      </div>

      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}

      <div className={ui.card}>
        <div className={ui.cardHeader}>
          <span>{rows.length}건 표시</span>
        </div>

        <form className={`${ui.filterBar} ${ui.poSearchBar}`} onSubmit={onSearch}>
          {/* 검색분류 토글 위, 검색어 입력창 아래 (팀장님 2026-12-17) */}
          <div className={ui.filterField}>
            <span className={ui.label}>검색분류·검색어</span>
            <div className={`${ui.searchStack} ${ui.billSearchStack}`}>
              <span className={ui.jobTabs} role="group" aria-label="검색 분류">
                {SEARCH_FIELDS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    className={`${ui.jobTab} ${draft.field === f.value ? ui.jobTabOn : ''}`}
                    aria-pressed={draft.field === f.value}
                    onClick={() => setDraft((p) => ({ ...p, field: f.value }))}
                  >
                    {f.label}
                  </button>
                ))}
              </span>
              <input aria-label="검색어" className={`${ui.input} ${ui.searchInput}`} autoComplete="off" value={draft.term} onChange={(e) => setDraft((p) => ({ ...p, term: e.target.value }))} placeholder="검색어 입력" />
            </div>
          </div>
          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="pb-state">
              진행 상태
            </label>
            <select id="pb-state" className={ui.select} value={draft.state} onChange={(e) => setDraft((p) => ({ ...p, state: e.target.value }))}>
              <option value="">전체</option>
              {codeOptions(PROJECT_FILTER_STATES(), '').map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="pb-corp">
              법인
            </label>
            <select id="pb-corp" className={ui.select} value={draft.corp ?? defaultCorp} onChange={(e) => setDraft((p) => ({ ...p, corp: e.target.value }))}>
              <option value="">전체</option>
              {PROJECT_CORPS.map((c) => (
                <option key={c.prefix} value={c.prefix}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <span className={ui.spacer} />
          {/* 검색 버튼 — 1행(검색분류 줄)에 맞춰 오른쪽 끝 */}
          <div className={ui.filterField}>
            <span className={ui.label}>&nbsp;</span>
            <button type="submit" className={`${ui.btn} ${ui.btnPrimary}`}>
              검색
            </button>
          </div>
        </form>

        <ErrorNotice error={query.error} />

        <div className={ui.tableWrap}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th style={{ width: 32 }}>
                  <input
                    type="checkbox"
                    aria-label="모두 선택"
                    checked={allOn}
                    onChange={() => setPicked(allOn ? [] : rows.map((r) => r.id))}
                  />
                </th>
                <th>프로젝트 코드</th>
                <th>프로젝트명</th>
                <th>고객사</th>
                <th>청구요청액/매출액</th>
                <th>청구액/매출액</th>
                <th>진행 상태</th>
                <th>마감일</th>
                <th>관리</th>
              </tr>
            </thead>
            <tbody>
              <TableState isLoading={query.isLoading} error={query.error} isEmpty={rows.length === 0} emptyText="조건에 맞는 프로젝트가 없습니다." colSpan={9} />
              {rows.map((row, i) => {
                const b = billings[i]?.data
                const wait = billings[i]?.isError ? '-' : '…'
                const sales = b ? formatMoney(b.salesTotal) : wait
                const requested = b ? formatMoney(b.requested) : wait
                const billed = b ? savedSum(b.lines.filter((l) => l.kind === 'bill'), dueOfBilling(b)).toLocaleString('ko-KR', { maximumFractionDigits: 2 }) : wait
                return (
                <tr key={row.id}>
                  <td>
                    <input type="checkbox" aria-label={`${row.prjCode} 선택`} checked={picked.includes(row.id)} onChange={() => toggle(row.id)} />
                  </td>
                  <td className={ui.cellMono}>
                    <Link className={ui.btnLink} to={`/projects/${row.id}`}>
                      {row.prjCode}
                    </Link>
                  </td>
                  <td>{row.prjName || '(이름 없음)'}</td>
                  <td>{row.cusCodeName || '-'}</td>
                  <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                    {requested} / {sales}
                  </td>
                  <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                    {billed} / {sales}
                  </td>
                  <td>
                    <StatusChip value={row.prjState} />
                  </td>
                  <td className={ui.cellMuted}>{formatDate(row.prjEday)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnBilling}`} onClick={() => open('request', [row.id])}>
                      청구 요청
                    </button>{' '}
                    {mayBilling ? (
                      <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => open('bill', [row.id])}>
                        청구
                      </button>
                    ) : null}
                  </td>
                </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <LoadMore hasNextPage={!!query.hasNextPage} isFetchingNextPage={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()} />
      </div>

      {modal?.kind === 'request' && modal.ids.length === 1 ? (
        <BillingRequestModal
          projectId={modal.ids[0]!}
          prjCode={rows.find((r) => r.id === modal.ids[0])?.prjCode}
          onClose={() => setModal(null)}
          onDone={setNotice}
        />
      ) : null}
      {modal?.kind === 'request' && modal.ids.length > 1 ? <BulkBillingRequestModal projectIds={modal.ids} onClose={() => setModal(null)} onDone={setNotice} /> : null}
      {modal?.kind === 'bill' && modal.ids.length === 1 ? <BillingLinesModal projectId={modal.ids[0]!} kind="bill" onClose={() => setModal(null)} /> : null}
      {modal?.kind === 'bill' && modal.ids.length > 1 ? <BulkBillModal projectIds={modal.ids} onClose={() => setModal(null)} onDone={setNotice} /> : null}
    </div>
  )
}
