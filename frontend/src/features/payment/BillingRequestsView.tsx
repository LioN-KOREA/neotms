/**
 * 결제 > 청구요청 (팀장님 2026-12-04, db/027) — 경영지원부·시스템관리자.
 *
 * 영업담당이 프로젝트 상세(또는 영업 시트)의 [청구] 로 보낸 요청을 처리한다.
 *   * 요청 → [발행 완료] (발행일·승인번호) → 발행 → [입금 확인] (입금일·금액) → 입금
 *   * 카드결제: 요청 → [결제 완료] (결제일) → 입금 — 결제가 곧 입금이라 한 번에.
 *   * [반려] (사유) → 요청한 영업담당에게 알림.   [되돌리기] 로 한 단계 뒤로 (잘못 누른 것 바로잡기).
 *   발행·입금은 프로젝트 청구·정산 탭의 줄로 남고, 프로젝트 청구상태·정산상태가 저절로 바뀐다.
 * 열은 경영지원부가 발행할 때 필요한 것만: 업체·고객 담당자 연락처·공급가/부가세/합계·요청 일정·요청자·메모.
 */
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { REQUEST_METHODS, REQUEST_STATES, useBillingRequestAction, useBillingRequests, type BillingRequest } from '@/apis/billing.api'
import { useProfile } from '@/apis/queries/neotms.query'
import { mayProcessBilling } from '@/shared/billingAccess'
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { DateField } from '@/shared/ui/DateField'
import { ErrorNotice, SuccessNotice, TableState } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { NumberInput } from '@/shared/ui/NumberInput'
import { StatusChip } from '@/shared/ui/StatusChip'
import ui from '@/shared/ui/ui.module.css'
import { todayKst } from '@/shared/utils/format'
import { downloadXlsx } from '@/shared/utils/downloadXlsx'
import type { XlsxSheet } from '@/shared/utils/xlsx'
import { billStateText, resultText, settleStateText } from '@/features/projects/billingRequestMath'

const won = (n: number | string | null | undefined) =>
  n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('ko-KR', { maximumFractionDigits: 2 })
const total = (r: BillingRequest) => Number(r.amount) + Number(r.vat)
const dueWord = (m: string) => (m === '카드결제' ? '결제요청일' : '발행요청일')

type Act = { kind: 'issue' | 'card' | 'paid' | 'reject' | 'undo'; row: BillingRequest }

export function BillingRequestsView() {
  const { data: profile } = useProfile()
  const allowed = mayProcessBilling(profile)
  const [states, setStates] = useState<string[]>(['요청', '발행'])
  const [draft, setDraft] = useState({ from: '', to: '', method: '', q: '' })
  const [filter, setFilter] = useState(draft)
  const list = useBillingRequests({ states, ...filter }, allowed && states.length > 0)
  const rows = states.length > 0 ? (list.data?.items ?? []) : []
  const [act, setAct] = useState<Act | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  if (profile && !allowed) {
    return (
      <div className={ui.page}>
        <ErrorNotice error="청구요청은 경영지원부와 시스템관리자만 볼 수 있습니다." />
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
      name: '청구요청',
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
    downloadXlsx(`청구요청_${todayKst()}`, sheet)
  }

  return (
    <div className={ui.page}>
      <div className={ui.pageBar}>
        <p className={ui.pageNote}>
          영업담당이 [청구] 로 보낸 요청입니다. <b>발행 완료 → 입금 확인</b> 순서로 처리하고, 카드결제는 <b>결제 완료</b> 한 번이면 됩니다. 처리한 내용은 프로젝트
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
                <th>요청일</th>
                <th>상태</th>
                <th>청구 방식</th>
                <th>PRCODE</th>
                <th>업체명</th>
                <th>프로젝트명</th>
                <th>고객 담당자</th>
                <th style={{ textAlign: 'right' }}>공급가</th>
                <th style={{ textAlign: 'right' }}>부가세</th>
                <th style={{ textAlign: 'right' }}>합계</th>
                <th>요청 일정</th>
                <th>요청자</th>
                <th>메모</th>
                <th>처리 내용</th>
                <th>처리</th>
              </tr>
            </thead>
            <tbody>
              <TableState
                isLoading={list.isLoading}
                error={list.error}
                isEmpty={rows.length === 0}
                emptyText={states.length === 0 ? '상태(요청·발행·입금·반려)를 하나 이상 켜 주세요.' : '조건에 맞는 청구 요청이 없습니다.'}
                colSpan={15}
              />
              {rows.map((r) => (
                <tr key={r.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.requestedAt}</td>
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
                  <td>
                    {r.contactName || <span className={ui.cellMuted}>-</span>}
                    {r.contactEmail ? <div className={ui.hint}>{r.contactEmail}</div> : null}
                    {r.contactTel ? <div className={ui.hint}>{r.contactTel}</div> : null}
                  </td>
                  <td style={{ textAlign: 'right' }}>{won(r.amount)}</td>
                  <td style={{ textAlign: 'right' }}>{won(r.vat)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>{won(total(r))}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.dueDay ? `${dueWord(r.method)} ${r.dueDay}` : <span className={ui.cellMuted}>-</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.requestedName}</td>
                  <td style={{ whiteSpace: 'pre-wrap', maxWidth: 220 }}>{r.memo}</td>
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

      {act ? <ActDialog act={act} onClose={() => setAct(null)} onDone={setNotice} /> : null}
    </div>
  )
}

function RowButtons({ row, onAct }: { row: BillingRequest; onAct: (a: Act) => void }) {
  const sm = `${ui.btn} ${ui.btnSm}`
  const card = row.method === '카드결제'
  return (
    <span style={{ display: 'inline-flex', gap: 4 }}>
      {row.state === '요청' ? (
        <>
          <button type="button" className={`${sm} ${ui.btnPrimary}`} onClick={() => onAct({ kind: card ? 'card' : 'issue', row })}>
            {card ? '결제 완료' : '발행 완료'}
          </button>
          <button type="button" className={sm} onClick={() => onAct({ kind: 'reject', row })}>
            반려
          </button>
        </>
      ) : null}
      {row.state === '발행' ? (
        <button type="button" className={`${sm} ${ui.btnPrimary}`} onClick={() => onAct({ kind: 'paid', row })}>
          입금 확인
        </button>
      ) : null}
      {row.state !== '요청' ? (
        <button type="button" className={`${sm} ${ui.btnGhost}`} title="한 단계 되돌리기" onClick={() => onAct({ kind: 'undo', row })}>
          되돌리기
        </button>
      ) : null}
    </span>
  )
}

const TITLES: Record<Act['kind'], string> = { issue: '발행 완료', card: '결제 완료', paid: '입금 확인', reject: '반려', undo: '되돌리기' }

function ActDialog({ act, onClose, onDone }: { act: Act; onClose: () => void; onDone: (m: string) => void }) {
  const run = useBillingRequestAction()
  const r = act.row
  const [day, setDay] = useState(todayKst())
  const [issueNo, setIssueNo] = useState('')
  const [amount, setAmount] = useState(r.amount)
  const [text, setText] = useState('')
  const label = `${r.prjCode ?? ''} ${r.method} ${won(r.amount)}원`

  const go = async () => {
    const body =
      act.kind === 'issue'
        ? { action: 'issue' as const, day, issueNo: issueNo.trim() || null, note: text.trim() || null }
        : act.kind === 'card'
          ? { action: 'card' as const, day, note: text.trim() || null }
          : act.kind === 'paid'
            ? { action: 'paid' as const, day, amount: amount.replace(/,/g, ''), note: text.trim() || null }
            : act.kind === 'reject'
              ? { action: 'reject' as const, reason: text.trim() }
              : { action: 'undo' as const }
    try {
      await run.mutateAsync({ id: r.id, body })
      onDone(`${label} — ${TITLES[act.kind]} 했습니다.`)
      onClose()
    } catch {
      /* 오류는 아래에 보인다 */
    }
  }

  if (act.kind === 'undo') {
    const back = r.state === '발행' ? '요청' : r.state === '반려' ? '요청' : r.method === '카드결제' ? '요청' : '발행'
    return (
      <ConfirmDialog
        title="되돌리기"
        message={`${label} 을(를) '${r.state}' 에서 '${back}' 로 되돌릴까요?`}
        detail={r.state === '반려' ? undefined : '이 단계에서 청구·정산 탭에 생긴 줄도 함께 지워집니다.'}
        confirmLabel="되돌리기"
        pending={run.isPending}
        onConfirm={() => void go()}
        onCancel={onClose}
      />
    )
  }

  const ready = act.kind === 'reject' ? text.trim().length > 0 : !!day && (act.kind !== 'paid' || Number(amount.replace(/,/g, '')) >= 0)
  return (
    <Modal
      title={`${TITLES[act.kind]} — ${label}`}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose} disabled={run.isPending}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={!ready || run.isPending} onClick={() => void go()}>
            {TITLES[act.kind]}
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <p className={ui.hint} style={{ margin: 0 }}>
          {r.customerName} · 공급가 {won(r.amount)}원 · 부가세 {won(r.vat)}원 · 합계 {won(total(r))}원
          {r.dueDay ? ` · ${dueWord(r.method)} ${r.dueDay}` : ''}
        </p>
        {act.kind === 'reject' ? (
          <div className={ui.field}>
            <label className={`${ui.label} ${ui.required}`} htmlFor="brq-act-text">
              반려 사유 (요청한 영업담당에게 알림으로 갑니다)
            </label>
            <textarea id="brq-act-text" className={ui.textarea} rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
          </div>
        ) : (
          <>
            <DateField id="brq-act-day" label={act.kind === 'issue' ? '발행일' : act.kind === 'card' ? '결제일' : '입금일'} value={day} onChange={setDay} />
            {act.kind === 'issue' ? (
              <div className={ui.field}>
                <label className={ui.label} htmlFor="brq-act-no">
                  승인번호 (있으면)
                </label>
                <input id="brq-act-no" className={ui.input} value={issueNo} onChange={(e) => setIssueNo(e.target.value)} maxLength={200} />
              </div>
            ) : null}
            {act.kind === 'paid' ? (
              <div className={ui.field}>
                <label className={`${ui.label} ${ui.required}`} htmlFor="brq-act-amount">
                  입금액 (공급가 기준 — 정산 기록에 이 금액이 들어갑니다)
                </label>
                <NumberInput id="brq-act-amount" value={amount} onValueChange={setAmount} />
              </div>
            ) : null}
            <div className={ui.field}>
              <label className={ui.label} htmlFor="brq-act-text">
                처리 메모
              </label>
              <input id="brq-act-text" className={ui.input} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
            </div>
          </>
        )}
        {run.error ? <ErrorNotice error={run.error} /> : null}
      </div>
    </Modal>
  )
}
