/**
 * 결제 > 번역가 인보이스 › '외부 제출 인보이스 검토' (팀장님 2026-12-07, db/029) — 경영지원부·시스템관리자.
 *
 *   PM 이 업무 > 인보이스 확인·제출에서 제출한 벤더 인보이스. 열:
 *   제출일 / 벤더 / 제출자 / PO / 인보이스 금액 / 원본 / 상태 / 지급 / 관리
 *   관리: [전체지급] [일부지급] [지급보류] [취소] — 취소는 사유를 적어 제출자에게 돌려보낸다(다시 작성중).
 *         처리한 것은 [되돌리기] 로 '제출' 로.
 *   PO 칸을 누르면 그 인보이스의 PO 줄(금액 비교)이 펼쳐진다.
 *   지급 처리 (팀장님 2026-12-10): 맨 왼쪽 '선택' 체크박스('제출' 상태만)로 한 건·여러 건을 고르고 제목 줄의
 *   [지급 처리] → BulkPayModal (지급일 일괄 입력 + 지급액·지급일 개별 입력 시트). 청구 요청 [발행 처리]와 같은 방식.
 */
import { Fragment, useState } from 'react'
import { SUBMISSION_STATES_UI, useActOnInvoice, useInvoiceSubmissions, type InvoiceAction, type InvoiceSubmission } from '@/apis/invoiceSubmission.api'
import { openInvoiceFile } from '@/features/invoices/invoiceFile'
import { InvoiceLinesTable } from '@/features/invoices/InvoiceLinesTable'
import { formatAmount, linesSum } from '@/features/invoices/invoiceView'
import { DateField } from '@/shared/ui/DateField'
import { ErrorNotice, SuccessNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { NumberInput } from '@/shared/ui/NumberInput'
import { StatusChip } from '@/shared/ui/StatusChip'
import ui from '@/shared/ui/ui.module.css'
import { todayKst } from '@/shared/utils/format'
import { BulkPayModal } from './BulkPayModal'

type Decision = 'pay' | 'partial' | 'hold' | 'return'
const TITLE: Record<Decision, string> = { pay: '전체지급', partial: '일부지급', hold: '지급보류', return: '취소 (제출자에게 돌려보냄)' }

export function SubmittedInvoicesCard({ me }: { me: string | undefined }) {
  const [states, setStates] = useState<string[]>(['제출'])
  const q = useInvoiceSubmissions('finance', states)
  const act = useActOnInvoice()
  const [open, setOpen] = useState<string | null>(null)
  const [deciding, setDeciding] = useState<{ sub: InvoiceSubmission; kind: Decision } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const rows = q.data?.items ?? []
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [bulk, setBulk] = useState<InvoiceSubmission[] | null>(null)
  const pickable = rows.filter((r) => r.state === '제출')
  const pickedRows = pickable.filter((r) => picked.has(r.id))
  const allPicked = pickable.length > 0 && pickedRows.length === pickable.length
  const togglePick = (id: string) =>
    setPicked((p) => {
      const n = new Set(p)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const toggle = (s: string) => setStates((p) => (p.includes(s) ? p.filter((x) => x !== s) : [...p, s]))

  const run = async (sub: InvoiceSubmission, input: InvoiceAction, done: string) => {
    setError(null)
    setNotice(null)
    try {
      await act.mutateAsync({ id: sub.id, input })
      setNotice(`${sub.vendorName ?? sub.fileName} — ${done}`)
      setDeciding(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className={ui.card}>
      <div className={ui.cardHeader} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span>외부 제출 인보이스 검토 ({rows.length}건)</span>
        <span className={ui.hint}>PM 이 업무 &gt; 인보이스 확인·제출에서 보낸 것</span>
        <span className={ui.spacer} />
        <button
          type="button"
          className={`${ui.btn} ${ui.btnSm} ${ui.btnPrimary}`}
          disabled={pickedRows.length === 0}
          onClick={() => setBulk(pickedRows)}
          title={pickedRows.length === 0 ? "맨 왼쪽 '선택' 칸에서 제출 상태인 인보이스를 골라 주세요" : '고른 인보이스를 한 번에 지급 처리'}
        >
          지급 처리{pickedRows.length > 0 ? ` (${String(pickedRows.length)})` : ''}
        </button>
      </div>
      <div className={ui.filterBar}>
        <div className={ui.filterField}>
          <span className={ui.label}>상태</span>
          <span className={ui.jobTabs} role="group" aria-label="상태 (여러 개 선택)">
            {SUBMISSION_STATES_UI.filter((s) => s !== '작성중').map((s) => (
              <button key={s} type="button" className={`${ui.jobTab} ${states.includes(s) ? ui.jobTabOn : ''}`} aria-pressed={states.includes(s)} onClick={() => toggle(s)}>
                {s}
              </button>
            ))}
          </span>
        </div>
      </div>
      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}
      {error && !deciding ? <ErrorNotice error={error} /> : null}
      <ErrorNotice error={q.error} />
      <div className={`${ui.cardBodyFlush} ${ui.tableWrap}`}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th style={{ width: 44, textAlign: 'center' }}>
                <input
                  type="checkbox"
                  aria-label="제출 상태인 인보이스 모두 선택"
                  title="제출 상태인 건 모두 선택·해제"
                  checked={allPicked}
                  disabled={pickable.length === 0}
                  onChange={() => setPicked(allPicked ? new Set() : new Set(pickable.map((r) => r.id)))}
                />
              </th>
              <th>제출일</th>
              <th>벤더</th>
              <th>제출자</th>
              <th>PO</th>
              <th style={{ textAlign: 'right' }}>인보이스 금액</th>
              <th>원본</th>
              <th>상태</th>
              <th>지급</th>
              <th>관리</th>
            </tr>
          </thead>
          <tbody>
            {q.isLoading ? (
              <tr>
                <td colSpan={10} className={ui.cellMuted}>
                  불러오는 중…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={10} className={ui.cellMuted}>
                  조건에 맞는 인보이스가 없습니다.
                </td>
              </tr>
            ) : (
              rows.map((r) => {
                const amount = r.total ?? String(linesSum(r))
                const decided = r.state !== '제출'
                return (
                  <Fragment key={r.id}>
                    <tr>
                      <td style={{ textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          aria-label={`${r.vendorName ?? r.fileName} 선택`}
                          title={decided ? '제출 상태인 건만 고를 수 있습니다' : '지급 처리할 건 고르기'}
                          disabled={decided}
                          checked={!decided && picked.has(r.id)}
                          onChange={() => togglePick(r.id)}
                        />
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{r.submittedAt ?? '-'}</td>
                      <td>{r.vendorName ?? '-'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {r.submittedName ?? '-'}
                        {r.mailSent ? <span className={ui.hint} title="제출·메일송부로 보냄"> ✉</span> : null}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button type="button" className={ui.btnLink} onClick={() => setOpen((p) => (p === r.id ? null : r.id))} aria-expanded={open === r.id}>
                          {r.lines.map((l) => l.poCode).slice(0, 2).join(', ')}
                          {r.lines.length > 2 ? ` 외 ${String(r.lines.length - 2)}건` : ''} {open === r.id ? '▾' : '▸'}
                        </button>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatAmount(amount, r.currency)}</td>
                      <td>
                        <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => void openInvoiceFile(r.id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))} title={r.fileName}>
                          보기
                        </button>
                      </td>
                      <td title={r.decisionNote ?? undefined}>
                        <StatusChip value={r.state} />
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {r.paidDay || r.paidAmount ? `${r.paidDay ?? ''} ${r.paidAmount ? formatAmount(r.paidAmount, r.currency) : ''}` : <span className={ui.cellMuted}>-</span>}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {decided ? (
                          <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={act.isPending} onClick={() => void run(r, { action: 'reopen' }, '제출 상태로 되돌렸습니다.')}>
                            되돌리기
                          </button>
                        ) : (
                          <span style={{ display: 'inline-flex', gap: 4 }}>
                            <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnPrimary}`} disabled={act.isPending} onClick={() => setDeciding({ sub: r, kind: 'pay' })}>
                              전체지급
                            </button>
                            <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnBilling}`} disabled={act.isPending} onClick={() => setDeciding({ sub: r, kind: 'partial' })}>
                              일부지급
                            </button>
                            <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={act.isPending} onClick={() => setDeciding({ sub: r, kind: 'hold' })}>
                              지급보류
                            </button>
                            <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={act.isPending} onClick={() => setDeciding({ sub: r, kind: 'return' })}>
                              취소
                            </button>
                          </span>
                        )}
                      </td>
                    </tr>
                    {open === r.id ? (
                      <tr>
                        <td colSpan={10} style={{ background: '#fafafc' }}>
                          <InvoiceLinesTable sub={r} me={me} mode="finance" pending onAct={() => undefined} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                )
              })
            )}
          </tbody>
        </table>
      </div>
      {bulk ? (
        <BulkPayModal
          rows={bulk}
          onClose={() => setBulk(null)}
          onDone={(m) => {
            setNotice(m)
            setPicked(new Set())
          }}
        />
      ) : null}
      {deciding ? (
        <DecisionDialog
          sub={deciding.sub}
          kind={deciding.kind}
          pending={act.isPending}
          error={error}
          onClose={() => {
            setDeciding(null)
            setError(null)
          }}
          onDone={(input, done) => void run(deciding.sub, input, done)}
        />
      ) : null}
    </div>
  )
}

function DecisionDialog(props: {
  sub: InvoiceSubmission
  kind: Decision
  pending: boolean
  error: string | null
  onClose: () => void
  onDone: (input: InvoiceAction, done: string) => void
}) {
  const { sub, kind } = props
  const [day, setDay] = useState(todayKst())
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const total = sub.total ?? String(linesSum(sub))
  const amt = amount.replace(/,/g, '')
  const valid = kind === 'return' ? note.trim().length > 0 : kind === 'partial' ? Number(amt) > 0 && !!day : kind === 'pay' ? !!day : true
  const go = () => {
    if (!valid) return
    if (kind === 'pay') props.onDone({ action: 'pay', day, note: note.trim() || null }, '전체지급으로 처리했습니다.')
    else if (kind === 'partial') props.onDone({ action: 'partial', day, amount: amt, note: note.trim() || null }, '일부지급으로 처리했습니다.')
    else if (kind === 'hold') props.onDone({ action: 'hold', note: note.trim() || null }, '지급보류로 처리했습니다.')
    else props.onDone({ action: 'return', reason: note.trim() }, '제출자에게 돌려보냈습니다.')
  }
  return (
    <Modal
      title={`${TITLE[kind]} — ${sub.vendorName ?? sub.fileName}`}
      onClose={props.onClose}
      width={480}
      footer={
        <>
          <button type="button" className={`${ui.btn} ${kind === 'return' ? ui.btnDanger : ui.btnPrimary}`} onClick={go} disabled={!valid || props.pending}>
            {kind === 'return' ? '돌려보내기' : TITLE[kind]}
          </button>
          <button type="button" className={ui.btn} onClick={props.onClose} disabled={props.pending}>
            닫기
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <p className={ui.hint} style={{ margin: 0 }}>
          인보이스 금액 <b>{formatAmount(total, sub.currency)}</b> · PO {sub.lines.length}건 · 제출 {sub.submittedName ?? ''}
        </p>
        {kind === 'pay' || kind === 'partial' ? <DateField id="inv-pay-day" label="지급일" value={day} onChange={setDay} /> : null}
        {kind === 'partial' ? (
          <div className={ui.field}>
            <label className={`${ui.label} ${ui.required}`} htmlFor="inv-pay-amount">
              지급액 ({sub.currency ?? '통화'})
            </label>
            <NumberInput id="inv-pay-amount" value={amount} onValueChange={setAmount} />
          </div>
        ) : null}
        <div className={ui.field}>
          <label className={`${ui.label} ${kind === 'return' ? ui.required : ''}`} htmlFor="inv-pay-note">
            {kind === 'return' ? '사유 (제출자에게 보입니다)' : '메모'}
          </label>
          <textarea id="inv-pay-note" className={ui.textarea} rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
        </div>
        {props.error ? <ErrorNotice error={props.error} /> : null}
      </div>
    </Modal>
  )
}
