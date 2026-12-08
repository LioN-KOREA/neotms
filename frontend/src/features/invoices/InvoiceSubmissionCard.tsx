/**
 * 인보이스 한 장 (팀장님 2026-12-07, db/029) — 등록 창과 업무 > 인보이스 확인·제출 목록이 같이 쓴다.
 *
 *   머리: 파일 이름 [인보이스 대조 검토] · 벤더 · 합계 · 상태 · (돌려받았으면 사유)
 *   PO 줄 표 (InvoiceLinesTable) · [PO 추가] (작성 중일 때)
 *   아래 버튼 (작성 중인 내 인보이스): [제출·메일송부] [제출] [취소] — 앞의 둘은 모든 PO 가 확인되어야 켜진다.
 */
import { useState } from 'react'
import { useActOnInvoice, type InvoiceAction, type InvoiceSubmission, type InvoiceSubmitMail } from '@/apis/invoiceSubmission.api'
import { ErrorNotice, InfoNotice, SuccessNotice } from '@/shared/ui/Feedback'
import { StatusChip } from '@/shared/ui/StatusChip'
import { askConfirm, askText } from '@/shared/ui/dialogs'
import ui from '@/shared/ui/ui.module.css'
import { InvoiceFileModal } from './InvoiceFileModal'
import { InvoiceLinesTable } from './InvoiceLinesTable'
import { InvoiceMailModal } from './InvoiceMailModal'
import { allConfirmed, formatAmount, linesSum } from './invoiceView'

interface Props {
  sub: InvoiceSubmission
  me: string | undefined
  mode: 'owner' | 'requested'
  /** 분석할 때 나온 안내 (등록 창에서만). */
  notes?: string[]
  /** 처음에 접어 둘지. */
  collapsed?: boolean
  /** [원본 보기] 를 숨긴다 — 이미 원본이 옆에 보이는 곳 (등록 창·원본 보기 창). */
  hideFileButton?: boolean
}

export function InvoiceSubmissionCard({ sub, me, mode, notes, collapsed, hideFileButton }: Props) {
  const act = useActOnInvoice()
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [open, setOpen] = useState(!collapsed)
  const [mailing, setMailing] = useState(false)
  const [code, setCode] = useState('')
  const [viewing, setViewing] = useState(false)
  const owner = mode === 'owner' && sub.submittedBy === me
  const draft = sub.state === '작성중'
  const ready = allConfirmed(sub)
  const sum = linesSum(sub)
  const pending = act.isPending

  const run = async (input: InvoiceAction, done?: string) => {
    setError(null)
    setNotice(null)
    try {
      const res = await act.mutateAsync({ id: sub.id, input })
      if (input.action === 'submit') {
        const m = res.mail
        setNotice(m ? (m.sent ? `제출했고 ${m.recipients.join(', ')} 에 메일을 보냈습니다.` : `제출했습니다. 메일은 보내지 못했습니다: ${m.error ?? ''}`) : '제출했습니다.')
        setMailing(false)
      } else if (done) setNotice(done)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const submit = async () => {
    const ok = await askConfirm({ message: '이 인보이스를 경영지원부에 제출할까요?', detail: '메일은 보내지 않습니다. 제출한 뒤에는 확인을 바꿀 수 없습니다.', confirmLabel: '제출' })
    if (ok) void run({ action: 'submit', sendMail: false })
  }
  const discard = async () => {
    const ok = await askConfirm({ message: '이 인보이스 등록을 취소할까요?', detail: '올린 파일과 확인한 내용이 목록에서 사라집니다.', confirmLabel: '등록 취소', cancelLabel: '돌아가기', tone: 'danger' })
    if (ok) void run({ action: 'discard' })
  }
  const editVendor = async () => {
    const text = await askText({ title: '벤더명', message: '메일 제목에 들어갈 벤더 이름입니다.', initial: sub.vendorName ?? '', confirmLabel: '저장' })
    if (text === null) return
    void run({ action: 'edit', vendorName: text.trim() || null, currency: sub.currency, total: sub.total })
  }
  const addPo = () => {
    const c = code.trim()
    if (!c) return
    void run({ action: 'addLine', code: c }).then(() => setCode(''))
  }

  return (
    <div className={ui.card}>
      <div className={ui.cardHeader} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <button type="button" className={ui.btnLink} onClick={() => setOpen((v) => !v)} aria-expanded={open} title={open ? '접기' : '펼치기'}>
          {open ? '▾' : '▸'}
        </button>
        <StatusChip value={sub.state} />
        <b>{sub.vendorName || '(벤더명 없음)'}</b>
        {owner && draft ? (
          <button type="button" className={ui.btnLink} onClick={() => void editVendor()} disabled={pending} title="벤더명 고치기">
            ✎
          </button>
        ) : null}
        <span className={ui.hint}>
          PO {sub.lines.length}건 · 합계 {formatAmount(sub.total ?? sum, sub.currency)}
          {sub.total !== null && Math.abs(Number(sub.total) - sum) > 0.011 ? <span style={{ color: '#EC9820' }}> (PO 합 {formatAmount(sum, sub.currency)})</span> : null}
        </span>
        <span className={ui.spacer} />
        {hideFileButton ? null : (
          // 인보이스 대조 검토 (팀장님 2026-12-08) — 원본과 PO 표를 나란히. 짙은 보라 = 원본 보기 창의 ‹ ›·보고 있는 표 테두리와 같은 색.
          <button
            type="button"
            className={`${ui.btn} ${ui.btnSm}`}
            style={{ background: '#7030A0', borderColor: '#7030A0', color: '#FFFFFF', fontWeight: 700 }}
            onClick={() => setViewing(true)}
            title={`${sub.fileName} — 원본과 PO 표를 나란히 놓고 대조합니다`}
          >
            인보이스 대조 검토
          </button>
        )}
        <span className={ui.hint}>
          {mode === 'requested' ? `${sub.submittedName ?? ''} 님 · ` : ''}
          {sub.submittedAt ? `제출 ${sub.submittedAt}` : `등록 ${sub.createdAt ?? ''}`}
        </span>
      </div>
      {open ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 0' }}>
          {sub.returnReason && draft ? (
            <ErrorNotice error={`경영지원부가 돌려보냈습니다 (${sub.returnedBy ?? ''} · ${sub.returnedAt ?? ''}): ${sub.returnReason}`} />
          ) : null}
          {notes?.length ? <InfoNotice>{notes.join(' · ')}</InfoNotice> : null}
          {sub.state !== '작성중' && sub.state !== '제출' ? (
            <InfoNotice>
              {sub.state}
              {sub.paidDay ? ` · ${sub.paidDay}` : ''}
              {sub.paidAmount ? ` · ${formatAmount(sub.paidAmount, sub.currency)}` : ''}
              {sub.decisionNote ? ` · ${sub.decisionNote}` : ''}
              {sub.decidedBy ? ` (${sub.decidedBy})` : ''}
            </InfoNotice>
          ) : null}
          <InvoiceLinesTable sub={sub} me={me} mode={mode} pending={pending} onAct={(input) => void run(input)} />
          {owner && draft ? (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', padding: '0 12px' }}>
              <input
                className={ui.input}
                style={{ width: 200 }}
                value={code}
                placeholder="LPO_000000 또는 6자리"
                onChange={(e) => setCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    addPo()
                  }
                }}
                disabled={pending}
                aria-label="추가할 PO 번호"
              />
              <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={addPo} disabled={pending || !code.trim()}>
                + PO 추가
              </button>
              <span className={ui.spacer} />
              {!ready ? <span className={ui.hint}>모든 PO 가 확인되면 제출할 수 있습니다.</span> : null}
              {/* 제출·메일송부 | 제출 | 취소 (팀장님 2026-12-07) */}
              <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={!ready || pending} onClick={() => setMailing(true)}>
                제출·메일송부
              </button>
              <button type="button" className={`${ui.btn} ${ui.btnBilling}`} disabled={!ready || pending} onClick={() => void submit()}>
                제출
              </button>
              <button type="button" className={ui.btn} disabled={pending} onClick={() => void discard()}>
                취소
              </button>
            </div>
          ) : null}
          {error ? <ErrorNotice error={error} /> : null}
          {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}
        </div>
      ) : null}
      {viewing ? <InvoiceFileModal sub={sub} me={me} mode={mode} onClose={() => setViewing(false)} /> : null}
      {mailing ? (
        <InvoiceMailModal
          sub={sub}
          pending={pending}
          error={error}
          onClose={() => setMailing(false)}
          onSend={(mail: InvoiceSubmitMail) => void run({ action: 'submit', ...mail })}
        />
      ) : null}
    </div>
  )
}
