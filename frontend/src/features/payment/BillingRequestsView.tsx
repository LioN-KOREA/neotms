/**
 * 결제 > 청구 요청 (팀장님 2026-12-04, db/027) — 경영지원부·시스템관리자.
 *
 * 영업담당이 프로젝트 상세(또는 영업 시트)의 [청구] 로 보낸 요청을 처리한다.
 *   * 요청 → [발행 완료] (발행일·승인번호) → 발행 → [입금 확인] (입금일·금액) → 입금
 *   * 카드결제: 요청 → [결제 완료] (결제일) → 입금 — 결제가 곧 입금이라 한 번에.
 *   * [반려] (사유) → 요청한 영업담당에게 알림.   [되돌리기] 로 한 단계 뒤로 (잘못 누른 것 바로잡기).
 *   발행·입금은 프로젝트 청구·정산 탭의 줄로 남고, 프로젝트 청구상태·정산상태가 저절로 바뀐다.
 * 열 (팀장님 2026-12-07): 청구요청일 / 발행요청일 / 상태 / 청구방식 / PRCODE / 업체명 / 프로젝트명 / 고객담당자(이름) /
 *   청구요청액(공급가, 일부면 전체 매출도) / 요청자 / 메모([보기]) / 처리내용 / 관리([발행 완료]·[반려]). 엑셀은 예전 열 그대로.
 * 발행 처리 (팀장님 2026-12-10): 맨 왼쪽 '선택' 체크박스(요청 상태만)로 여러 건을 고르고 조회 옆 [발행 처리] → BulkIssueModal.
 */
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { REQUEST_METHODS, REQUEST_STATES, useBillingRequests, type BillingRequest } from '@/apis/billing.api'
import { useProfile } from '@/apis/queries/neotms.query'
import { mayHandleBillingRequests } from '@/shared/billingAccess'
import { DateField } from '@/shared/ui/DateField'
import { ErrorNotice, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import { StatusChip } from '@/shared/ui/StatusChip'
import ui from '@/shared/ui/ui.module.css'
import { todayKst } from '@/shared/utils/format'
import { downloadXlsx } from '@/shared/utils/downloadXlsx'
import type { XlsxSheet } from '@/shared/utils/xlsx'
import { billStateText, resultText, settleStateText } from '@/features/projects/billingRequestMath'
import { ActDialog, MemoButton, RequestAmount, RowButtons, type Act } from './BillingRequestParts'
import { BulkIssueModal } from './BulkIssueModal'

const total = (r: BillingRequest) => Number(r.amount) + Number(r.vat)


export function BillingRequestsView() {
  const { data: profile } = useProfile()
  const allowed = mayHandleBillingRequests(profile)
  const [states, setStates] = useState<string[]>(['요청', '발행'])
  const [draft, setDraft] = useState({ from: '', to: '', method: '', q: '' })
  const [filter, setFilter] = useState(draft)
  const list = useBillingRequests({ states, ...filter }, allowed && states.length > 0)
  const rows = states.length > 0 ? (list.data?.items ?? []) : []
  const [act, setAct] = useState<Act | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [bulk, setBulk] = useState<BillingRequest[] | null>(null)
  const pickable = rows.filter((r) => r.state === '요청')
  const pickedRows = pickable.filter((r) => picked.has(r.id))
  const allPicked = pickable.length > 0 && pickedRows.length === pickable.length
  const togglePick = (id: string) =>
    setPicked((p) => {
      const n = new Set(p)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  if (profile && !allowed) {
    return (
      <div className={ui.page}>
        <ErrorNotice sticky error="청구 요청 권한이 없습니다. 시스템관리자에게 역할 관리에서 권한을 받아 주세요." />
      </div>
    )
  }

  const toggle = (s: string) => setStates((p) => (p.includes(s) ? p.filter((x) => x !== s) : [...p, s]))
  const onSearch = (e: FormEvent) => {
    e.preventDefault()
    setFilter(draft)
  }

  const onDownload = () => {
    const head = ['요청일', '상태', '청구 방식', 'PRCODE', '업체명', '프로젝트명', '고객 담당자', '담당자 메일', '담당자 연락처', '공급가', '부가세', '합계',
      '요청 일정', '요청자', '영업담당', '메모', '발행일', '승인번호', '입금일', '입금액', '반려 사유', '처리 메모', '청구상태', '정산상태']
    const sheet: XlsxSheet = {
      name: '청구 요청',
      widths: [16, 8, 11, 13, 20, 28, 12, 22, 14, 13, 11, 13, 11, 10, 10, 30, 11, 14, 11, 13, 24, 24, 13, 10],
      rows: [
        head.map((v) => ({ v, bold: true })),
        ...rows.map((r) => [
          r.requestedAt ?? '', r.state, r.method, r.prjCode ?? '', r.customerName ?? '', r.prjName ?? '', r.contactName ?? '', r.contactEmail ?? '',
          r.contactTel ?? '', Number(r.amount), Number(r.vat), total(r), r.dueDay ?? '', r.requestedName ?? '', r.salesName ?? '', r.memo ?? '',
          r.issuedDay ?? '', r.issueNo ?? '', r.paidDay ?? '', r.paidAmount === null ? '' : Number(r.paidAmount), r.rejectReason ?? '', r.note ?? '',
          billStateText(r.billState), settleStateText(r.settleState),
        ]),
      ],
    }
    downloadXlsx(`청구 요청_${todayKst()}`, sheet)
  }

  return (
    <div className={ui.page}>
      <div className={ui.pageBar}>
        <p className={ui.pageNote}>
          영업담당이 [청구] 로 보낸 요청입니다. 요청 건은 <b>발행 완료</b>(카드결제는 <b>결제 완료</b>) 또는 <b>반려</b>로 처리합니다. 처리한 내용은 프로젝트
          청구·정산 탭에 남고 청구상태·정산상태가 저절로 바뀝니다. 금액은 공급가 기준이고 부가세는 프로젝트 작업의 세율로 어림합니다.
        </p>
      </div>

      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}

      <div className={ui.card}>
        <div className={ui.cardHeader}>
          <span>{rows.length}건 표시</span>
          <span className={ui.spacer} />
        </div>

        <form className={`${ui.filterBar} ${ui.poSearchBar}`} onSubmit={onSearch}>
          <div className={ui.filterField}>
            <span className={ui.label}>상태</span>
            <span className={ui.payToggles}>
              <span className={ui.jobTabs} role="group" aria-label="상태 (여러 개 선택)">
                {REQUEST_STATES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`${ui.jobTab} ${states.includes(s) ? ui.jobTabOn : ''}`}
                    aria-pressed={states.includes(s)}
                    title="눌러서 켜기·끄기 (여러 개 선택)"
                    onClick={() => toggle(s)}
                  >
                    {s}
                  </button>
                ))}
              </span>
            </span>
          </div>
          <div className={ui.poDateRange}>
            <DateField id="brq-from" label="요청일 범위" value={draft.from} onChange={(v) => setDraft((p) => ({ ...p, from: v }))} />
            <DateField id="brq-to" label="까지" quietLabel value={draft.to} onChange={(v) => setDraft((p) => ({ ...p, to: v }))} />
          </div>
          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="brq-f-method">
              청구 방식
            </label>
            <select id="brq-f-method" className={ui.select} value={draft.method} onChange={(e) => setDraft((p) => ({ ...p, method: e.target.value }))}>
              <option value="">전체</option>
              {REQUEST_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div className={ui.filterField}>
            <label className={ui.label} htmlFor="brq-q">
              검색어
            </label>
            <input
              id="brq-q"
              className={`${ui.input} ${ui.searchInput}`}
              type="search"
              placeholder="PRCODE · 프로젝트명 · 업체명 · 요청자"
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
              <button
                type="button"
                className={`${ui.btn} ${ui.btnBilling}`}
                disabled={pickedRows.length === 0}
                onClick={() => setBulk(pickedRows)}
                title={pickedRows.length === 0 ? "맨 왼쪽 '선택' 칸에서 요청 건을 골라 주세요" : '고른 요청 건을 한 번에 발행 처리'}
              >
                발행 처리{pickedRows.length > 0 ? ` (${String(pickedRows.length)})` : ''}
              </button>
              <button type="button" className={ui.btn} disabled={rows.length === 0} onClick={onDownload} title="지금 조건의 표를 엑셀로">
                다운로드
              </button>
            </div>
          </div>
        </form>

        <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th style={{ width: 44, textAlign: 'center' }}>
                  <input
                    type="checkbox"
                    aria-label="요청 건 모두 선택"
                    title="요청 상태인 건 모두 선택·해제"
                    checked={allPicked}
                    disabled={pickable.length === 0}
                    onChange={() => setPicked(allPicked ? new Set() : new Set(pickable.map((r) => r.id)))}
                  />
                </th>
                <th>청구요청일</th>
                <th>발행요청일</th>
                <th>상태</th>
                <th>청구방식</th>
                <th>PRCODE</th>
                <th>업체명</th>
                <th>프로젝트명</th>
                <th>고객담당자</th>
                <th style={{ textAlign: 'right' }}>청구요청액</th>
                <th>요청자</th>
                <th>메모</th>
                <th>처리내용</th>
                <th>관리</th>
              </tr>
            </thead>
            <tbody>
              <TableState
                isLoading={list.isLoading}
                error={list.error}
                isEmpty={rows.length === 0}
                emptyText={states.length === 0 ? '상태(요청·발행·입금·반려)를 하나 이상 켜 주세요.' : '조건에 맞는 청구 요청이 없습니다.'}
                colSpan={14}
              />
              {rows.map((r) => (
                <tr key={r.id}>
                  <td style={{ textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      aria-label={`${r.prjCode ?? ''} 선택`}
                      title={r.state === '요청' ? '발행 처리할 건 고르기' : '요청 상태인 건만 고를 수 있습니다'}
                      disabled={r.state !== '요청'}
                      checked={r.state === '요청' && picked.has(r.id)}
                      onChange={() => togglePick(r.id)}
                    />
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.requestedAt}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.dueDay || <span className={ui.cellMuted}>-</span>}</td>
                  <td>
                    <StatusChip value={r.state} />
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.method}</td>
                  <td className={ui.cellMono}>
                    <Link to={`/projects/${r.projectId}`} title="프로젝트 상세 열기">
                      {r.prjCode}
                    </Link>
                  </td>
                  <td>{r.customerName || <span className={ui.cellMuted}>-</span>}</td>
                  <td>{r.prjName}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.contactName || <span className={ui.cellMuted}>-</span>}</td>
                  <td style={{ textAlign: 'right' }}>
                    <RequestAmount row={r} />
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.requestedName}</td>
                  <td>
                    <MemoButton memo={r.memo} title={`메모 — ${r.prjCode ?? ''}`} />
                  </td>
                  <td style={{ maxWidth: 220 }}>
                    {resultText(r)}
                    {r.note ? <div className={ui.hint}>{r.note}</div> : null}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <RowButtons row={r} onAct={setAct} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {bulk ? (
        <BulkIssueModal
          rows={bulk}
          onClose={() => setBulk(null)}
          onDone={(m) => {
            setNotice(m)
            setPicked(new Set())
          }}
        />
      ) : null}
      {act ? <ActDialog act={act} onClose={() => setAct(null)} onDone={setNotice} /> : null}
    </div>
  )
}
