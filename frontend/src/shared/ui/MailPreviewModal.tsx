import { useEffect, useRef, useState } from 'react'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'

/**
 * 메일 미리보기 창 — TMS 의 **모든 메일 발송이 거쳐 가는 마지막 창** (팀장님 2026-12-10).
 *
 * 규칙: 어느 화면의 어느 버튼도 메일을 바로 보내지 않는다. 보내는 버튼은 이 창을 열고, 이 창에서
 * 받는 사람·제목·본문을 확인(고칠 수 있음)한 뒤 [발송] 을 눌러야 나간다.
 *
 *   [발송 (sendLabel)]  — 지금 보이는(고친) 제목·본문으로 보낸다.
 *   [‹ 돌아가기]        — 고친 내용을 앞 창에 넘기고 돌아간다 (앞 창에서 다른 칸을 고친 뒤 다시 미리보기).
 *   [취소]              — 고친 내용을 버리고 돌아간다.
 *
 * `tailHtml` — 고칠 수 없는 꼬리(답장의 인용문 등). 본문 아래에 그대로 보이고 보낼 때 붙는다.
 */
export interface MailDraft {
  subject: string
  html: string
}

export function MailPreviewModal(props: {
  subject: string
  html: string
  to: readonly string[]
  cc?: readonly string[]
  bcc?: readonly string[]
  attachments?: readonly string[]
  tailHtml?: string
  /** 앞 창의 일(제출·청구·인계 등)도 함께 하는지 한 줄로. */
  note?: string
  sendLabel: string
  canSend: boolean
  pending: boolean
  onSend: (m: MailDraft) => void
  onBack: (m: MailDraft) => void
  onClose: () => void
}) {
  const [subject, setSubject] = useState(props.subject)
  const [edited, setEdited] = useState(false)
  const editor = useRef<HTMLDivElement>(null)
  const { html } = props
  useEffect(() => {
    if (editor.current) editor.current.innerHTML = html
  }, [html])
  const current = (): MailDraft => ({ subject: subject.trim() || props.subject, html: editor.current?.innerHTML ?? props.html })
  const list = (xs?: readonly string[]) => (xs && xs.length > 0 ? xs.join(', ') : '-')
  return (
    <Modal
      title="메일 미리보기"
      onClose={props.onClose}
      width={780}
      isDirty={!props.pending && (edited || subject !== props.subject)}
      footer={
        <>
          <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={() => props.onBack(current())} disabled={props.pending} style={{ marginRight: 'auto' }}>
            ‹ 돌아가기
          </button>
          <button type="button" className={ui.btn} onClick={props.onClose} disabled={props.pending}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => props.onSend(current())} disabled={!props.canSend || props.pending}>
            {props.pending ? '보내는 중…' : props.sendLabel}
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <p className={ui.hint} style={{ margin: 0 }}>
          아래 메일을 확인해 주세요. 제목과 본문은 여기서 바로 고칠 수 있고, [{props.sendLabel}] 을 눌러야 발송됩니다.
          {props.note ? ` ${props.note}` : ''}
        </p>
        <div className={ui.mailHead}>
          <div><span>받는 사람</span>{list(props.to)}</div>
          <div><span>참조</span>{list(props.cc)}</div>
          {props.bcc && props.bcc.length > 0 ? <div><span>숨은 참조</span>{list(props.bcc)}</div> : null}
          {props.attachments && props.attachments.length > 0 ? <div><span>첨부</span>{list(props.attachments)}</div> : null}
        </div>
        <div className={ui.field}>
          <label className={ui.label} htmlFor="mail-preview-subject">
            제목
          </label>
          <input id="mail-preview-subject" className={ui.input} value={subject} onChange={(e) => setSubject(e.target.value)} disabled={props.pending} />
        </div>
        <div className={ui.field}>
          <span className={ui.label}>본문 (바로 고칠 수 있습니다)</span>
          <div ref={editor} className={ui.mailEditor} contentEditable={!props.pending} suppressContentEditableWarning onInput={() => setEdited(true)} aria-label="메일 본문" />
          {props.tailHtml ? (
            <>
              <span className={ui.cellMuted}>아래 인용문은 그대로 붙습니다.</span>
              <iframe title="인용문" className={ui.mailFrame} style={{ height: 220 }} sandbox="" srcDoc={props.tailHtml} />
            </>
          ) : null}
        </div>
      </div>
    </Modal>
  )
}
