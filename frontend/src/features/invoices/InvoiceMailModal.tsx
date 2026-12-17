/**
 * [제출·메일송부] 창 (팀장님 2026-12-07) — 인보이스를 제출하고 하이웍스 메일(원본 파일 첨부)도 보낸다.
 *
 *   받는 사람 lion-korea@lion-korea.com (기본) · 참조 · 숨은 참조(참조 옆 ▼ 로 펼침) — 즐겨찾기는 다른 메일 창과 같다.
 *   제목·본문은 invoiceMail.ts 양식, [메일 미리보기] 에서 고칠 수 있다. 하이웍스 계정은 저장된 계정 또는 직접 입력.
 */
import { useState } from 'react'
import { ReplyThreadPicker } from '@/features/mail/ReplyThreadPicker'
import type { InvoiceSubmission, InvoiceSubmitMail } from '@/apis/invoiceSubmission.api'
import { useHiworksCredential, useMailSignature } from '@/apis/queries/neotms.query'
import koTemplate from '@/features/purchaseorders/mail/requestMail.ko.html?raw'
import { CcFavorites } from '@/features/projects/CcFavorites'
import { MailPreviewModal } from '@/shared/ui/MailPreviewModal'
import { signatureHtml } from '@/features/projects/billingRequestMail'
import { EmailChips, type EmailChip } from '@/shared/ui/EmailChips'
import { parseEmailChip } from '@/shared/ui/emailChipParse'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { StoredAccount } from '@/shared/ui/StoredAccount'
import ui from '@/shared/ui/ui.module.css'
import { INVOICE_MAIL_TO, invoiceMailBody, invoiceMailSubject } from './invoiceMail'

const CHIP_HINT = '이름 <주소> 또는 주소 — 쉼표·Enter 로 구분'

interface Props {
  sub: InvoiceSubmission
  pending: boolean
  error: string | null
  onClose: () => void
  onSend: (mail: InvoiceSubmitMail) => void
}

export function InvoiceMailModal({ sub, pending, error, onClose, onSend }: Props) {
  const credential = useHiworksCredential()
  const signature = useMailSignature()
  const [to, setTo] = useState<EmailChip[]>(() => [parseEmailChip(INVOICE_MAIL_TO)].filter((c): c is EmailChip => !!c))
  const [cc, setCc] = useState<EmailChip[]>([])
  const [bcc, setBcc] = useState<EmailChip[]>([])
  const [showBcc, setShowBcc] = useState(false)
  const [manual, setManual] = useState(false)
  const [hiworksId, setHiworksId] = useState('')
  const [hiworksPassword, setHiworksPassword] = useState('')
  const [mailEdit, setMailEdit] = useState<{ subject: string; html: string } | null>(null)
  const [previewing, setPreviewing] = useState(false)

  /*
   * 스레드로 답장(2026-12-10) — PO 발주 요청 메일과 같은 기능을 인보이스 메일에도.
   *
   * 고른 메일의 제목·본문은 `mailEdit` 에 들어간다. 이 화면의 본문은 서식에서 만들어지므로
   * (`composed`), 인용문을 붙이는 순간부터 "고친 메일" 로 다루는 것이 맞다 — 그래야 아래의
   * '양식대로 되돌리기' 가 인용까지 함께 되돌린다.
   *
   * `thread` 는 라벨용이다. `mailEdit` 만으로는 미리보기에서 손으로 고친 것과 스레드를 고른
   * 것을 구분할 수 없다.
   */
  const [thread, setThread] = useState<{ subject: string } | null>(null)
  const [picking, setPicking] = useState(false)
  /** 메일의 '0월' 기준 시각 — 창을 연 때. */
  const [now] = useState(() => new Date())

  const hasStored = (credential.data?.registered ?? false) && (credential.data?.vaultConfigured ?? false)
  const useStored = hasStored && !manual
  const vendor = sub.vendorName?.trim() || sub.lines[0]?.translatorName || ''
  const sender = signature.data ?? null
  const composed = {
    subject: invoiceMailSubject(vendor, now),
    html: invoiceMailBody(
      vendor,
      { name: sender?.name ?? null, position: sender?.position ?? null },
      now,
      sender
        ? signatureHtml(koTemplate, { name: sender.name ?? null, position: sender.position ?? null, phone: sender.phone ?? null, email: sender.email ?? null, l10n: sender.l10n }, `${window.location.origin}/mail-logo.png`)
        : '',
    ),
  }
  const mail = mailEdit ?? composed
  const badChips = [...to, ...cc, ...bcc].some((c) => !c.valid)
  const canSend = !pending && !signature.isLoading && to.length > 0 && !badChips && (useStored || (hiworksId.trim().length > 0 && hiworksPassword.length > 0))

  const send = (override?: { subject: string; html: string }) => {
    if (!canSend) return
    const out = override ?? mail
    onSend({
      sendMail: true,
      hiworksId: useStored ? undefined : hiworksId.trim(),
      hiworksPassword: useStored ? undefined : hiworksPassword,
      mailSubject: out.subject,
      mailHtml: out.html,
      recipients: to.map((c) => c.email),
      cc: cc.map((c) => c.email),
      bcc: bcc.map((c) => c.email),
    })
  }

  return (
    <Modal
      title={`인보이스 제출·메일송부 — ${vendor || sub.fileName}`}
      onClose={onClose}
      width={600}
      isDirty={mailEdit !== null || cc.length > 0 || bcc.length > 0 || to.map((c) => c.email).join() !== INVOICE_MAIL_TO}
      footer={
        <>
          {/* 메일은 반드시 미리보기를 거쳐 보낸다 (팀장님 2026-12-10). */}
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => setPreviewing(true)} disabled={!canSend} title="보낼 메일을 확인한 뒤 제출·발송합니다">
            {pending ? '보내는 중…' : '메일 미리보기 ›'}
          </button>
          <button type="button" className={ui.btn} onClick={onClose} disabled={pending}>
            취소
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <p className={ui.hint} style={{ margin: 0 }}>
          인보이스 원본 파일 <b>{sub.fileName}</b> 이(가) 메일에 첨부됩니다.
        </p>
        <div className={ui.field}>
          <label className={`${ui.label} ${ui.required}`} htmlFor="inv-mail-to">
            받는 사람
          </label>
          <EmailChips id="inv-mail-to" value={to} onChange={setTo} disabled={pending} placeholder={CHIP_HINT} />
          <CcFavorites value={to} onChange={setTo} disabled={pending} />
        </div>
        <div className={ui.field}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <label className={ui.label} htmlFor="inv-mail-cc">
              참조
            </label>
            <button
              type="button"
              className={ui.btnLink}
              style={{ padding: '0 4px', fontSize: 11, lineHeight: 1 }}
              onClick={() => setShowBcc((v) => !v)}
              aria-expanded={showBcc || bcc.length > 0}
              title={showBcc || bcc.length > 0 ? '숨은 참조 접기' : '숨은 참조 펼치기'}
              disabled={bcc.length > 0}
            >
              {showBcc || bcc.length > 0 ? '▲' : '▼'}
            </button>
          </div>
          <EmailChips id="inv-mail-cc" value={cc} onChange={setCc} disabled={pending} placeholder={CHIP_HINT} />
          <CcFavorites value={cc} onChange={setCc} disabled={pending} />
        </div>
        {showBcc || bcc.length > 0 ? (
          <div className={ui.field}>
            <label className={ui.label} htmlFor="inv-mail-bcc">
              숨은 참조
            </label>
            <EmailChips id="inv-mail-bcc" value={bcc} onChange={setBcc} disabled={pending} placeholder={CHIP_HINT} />
            <CcFavorites value={bcc} onChange={setBcc} disabled={pending} />
          </div>
        ) : null}
        {to.length === 0 ? <span className={ui.hint}>받는 사람을 한 명 이상 넣어 주세요.</span> : null}
        {/*
          * 스레드로 답장. **저장된 계정이 있을 때만 보인다**(`useStored`) — 메일함은 저장된
          * 계정으로 읽고 발송은 입력한 계정으로 나가면, 받는 사람은 모르는 사람이 보낸, 자기
          * 메일을 인용한 답장을 받는다.
          */}
        {useStored ? (
          <div className={ui.filterNote}>
            {thread ? (
              <>
                답장 대상: <strong>{thread.subject}</strong>
                <button
                  type="button"
                  className={ui.btnLink}
                  onClick={() => {
                    setThread(null)
                    setMailEdit(null)
                  }}
                  disabled={pending}
                >
                  해제
                </button>
              </>
            ) : (
              <button type="button" className={ui.btnLink} onClick={() => setPicking(true)} disabled={pending}>
                답장으로 전송
              </button>
            )}
          </div>
        ) : null}

        {picking ? (
          <ReplyThreadPicker
            onClose={() => setPicking(false)}
            onPick={(reply) => {
              /*
               * 받는 사람은 **합친다**(지우지 않는다). 이 메일은 이미 경리 담당 주소로 채워져
               * 있고(INVOICE_MAIL_TO), 스레드를 고른 것은 "여기에 더해서" 라는 뜻이다. 중복은
               * 주소로 지운다 — 같은 사람이 `이름 <주소>` 와 주소로 두 번 들어가면 두 번 받는다.
               */
              const merge = (current: EmailChip[], incoming: string[]) => {
                const seen = new Set(current.map((c) => c.email.toLowerCase()))
                const added = incoming
                  .map(parseEmailChip)
                  .filter((c): c is EmailChip => !!c && !seen.has(c.email.toLowerCase()))
                return [...current, ...added]
              }
              setTo((current) => merge(current, reply.to))
              setCc((current) => merge(current, reply.cc))
              /* 인용문은 본문 **아래**에 붙는다 — 답장이 읽히는 순서다. */
              setMailEdit({ subject: reply.replySubject, html: mail.html + reply.quotedHtml })
              setThread({ subject: reply.subject })
            }}
          />
        ) : null}

        <div className={ui.field}>
          <span className={ui.label}>제목</span>
          <span>{mail.subject}</span>
        </div>
        {mailEdit ? (
          <span className={ui.hint}>
            미리보기에서 고친 메일로 보냅니다.{' '}
            <button type="button" className={ui.btnLink} onClick={() => setMailEdit(null)} disabled={pending}>
              양식대로 되돌리기
            </button>
          </span>
        ) : signature.isLoading ? (
          <span className={ui.hint}>내 정보(서명)를 불러오는 중…</span>
        ) : null}
        {useStored ? (
          <StoredAccount id="inv-hw-stored" hint={credential.data?.hiworksIdHint} onManual={() => setManual(true)} disabled={pending} />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className={ui.field}>
              <label className={`${ui.label} ${ui.required}`} htmlFor="inv-hw-id">
                하이웍스 ID
              </label>
              <input id="inv-hw-id" className={ui.input} value={hiworksId} onChange={(e) => setHiworksId(e.target.value)} autoComplete="username" disabled={pending} />
            </div>
            <div className={ui.field}>
              <label className={`${ui.label} ${ui.required}`} htmlFor="inv-hw-pw">
                하이웍스 비밀번호
              </label>
              <input
                id="inv-hw-pw"
                className={ui.input}
                type="password"
                value={hiworksPassword}
                onChange={(e) => setHiworksPassword(e.target.value)}
                autoComplete="current-password"
                disabled={pending}
              />
            </div>
            {hasStored ? (
              <button
                type="button"
                className={ui.btnLink}
                style={{ justifySelf: 'start' }}
                onClick={() => {
                  setManual(false)
                  setHiworksId('')
                  setHiworksPassword('')
                }}
                disabled={pending}
              >
                저장된 계정 사용
              </button>
            ) : null}
          </div>
        )}
        {error ? <ErrorNotice error={error} /> : null}
      </div>
      {previewing ? (
        <MailPreviewModal
          subject={mail.subject}
          html={mail.html}
          to={to.map((c) => c.email)}
          cc={cc.map((c) => c.email)}
          bcc={bcc.map((c) => c.email)}
          attachments={[sub.fileName]}
          note="발송과 함께 인보이스가 경영지원부에 제출됩니다."
          sendLabel="제출·메일송부"
          canSend={canSend}
          pending={pending}
          onClose={() => setPreviewing(false)}
          onBack={(m) => {
            setMailEdit(m)
            setPreviewing(false)
          }}
          onSend={(m) => {
            setMailEdit(m)
            setPreviewing(false)
            send(m)
          }}
        />
      ) : null}
    </Modal>
  )
}
