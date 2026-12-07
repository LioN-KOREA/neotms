/**
 * [청구] — 경영지원부에 청구(발행·결제) 요청 (팀장님 2026-12-04, db/027).
 *
 * 프로젝트 상세의 [청구] 버튼과 영업 업무 워크시트 청구 칸의 [청구] 버튼이 같은 창을 띄운다.
 *   * 청구 방식: 세금계산서 / 나라빌 / 현금영수증 / 카드결제
 *   * 청구액: 기본은 남은 금액(매출 − 선결제 소진 − 이미 요청한 금액), 고칠 수 있지만 그보다 크게는 안 된다. 공급가 기준.
 *   * 청구 방식 기본값은 세금계산서, 빈 값 글자는 '선택' (팀장님 2026-12-07).
 *   * 요청 일정: 카드결제는 결제요청일, 나머지는 발행요청일. 비워 둘 수 있다.
 *   * 메일은 billingRequestMail.ts 양식으로 화면에서 만든다 — [메일 미리보기] 에서 제목·본문을 고칠 수 있다 (팀장님 2026-12-07).
 *   * 요청하면 경영지원부에 앱 알림, 그리고 (고르면) 본인 하이웍스 계정으로 메일.
 */
import { useEffect, useRef, useState } from 'react'
import { REQUEST_METHODS, useCreateBillingRequest, useProjectBilling } from '@/apis/billing.api'
import { useHiworksCredential, useMailSignature, useProject } from '@/apis/queries/neotms.query'
import koTemplate from '@/features/purchaseorders/mail/requestMail.ko.html?raw'
import { DateField } from '@/shared/ui/DateField'
import { ErrorNotice, InfoNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { NumberInput } from '@/shared/ui/NumberInput'
import { StoredAccount } from '@/shared/ui/StoredAccount'
import ui from '@/shared/ui/ui.module.css'
import { billingMailBody, billingMailSubject, dueDayLabel, signatureHtml } from './billingRequestMail'
import { requestDefaults, vatOfRequest } from './billingRequestMath'

const won = (n: number) => `${n.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}원`

interface Props {
  projectId: string
  /** 창 제목에 보일 프로젝트 코드 (없으면 생략). */
  prjCode?: string | null
  onClose: () => void
  /** 요청이 만들어진 뒤 — 알림 문구. */
  onDone?: (message: string) => void
}

export function BillingRequestModal({ projectId, prjCode, onClose, onDone }: Props) {
  const billing = useProjectBilling(projectId)
  const credential = useHiworksCredential()
  const create = useCreateBillingRequest()
  const project = useProject(projectId)
  const signature = useMailSignature()
  const [method, setMethod] = useState('세금계산서')
  const [amount, setAmount] = useState<string | null>(null)
  const [dueDay, setDueDay] = useState('')
  const [memo, setMemo] = useState('')
  const [sendMail, setSendMail] = useState(true)
  const [manual, setManual] = useState(false)
  const [hiworksId, setHiworksId] = useState('')
  const [hiworksPassword, setHiworksPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  /** [메일 미리보기] 에서 고친 메일 — 없으면 양식 그대로 보낸다. */
  const [mailEdit, setMailEdit] = useState<{ subject: string; html: string } | null>(null)
  const [previewing, setPreviewing] = useState(false)

  const data = billing.data
  const d = data ? requestDefaults(data) : null
  const shown = amount ?? (d ? String(d.left) : '')
  const amt = Number(shown.replace(/,/g, '')) || 0
  const vat = data ? vatOfRequest(amt, data) : 0
  const hasStored = (credential.data?.registered ?? false) && (credential.data?.vaultConfigured ?? false)
  const useStored = hasStored && !manual
  const pending = create.isPending

  /* 양식대로 만든 메일 — 창의 값이 바뀌면 따라 바뀐다. */
  const sender = signature.data ?? null
  const composed = (() => {
    if (!data) return null
    const facts = {
      method: method || '세금계산서',
      prjCode: project.data?.prjCode ?? prjCode ?? '',
      customer: project.data?.cusCodeName ?? '',
      salesTotal: Number(data.salesTotal) || 0,
      salesVat: Number(data.salesVat) || 0,
      amount: amt,
      dueDay: dueDay || null,
      memo: memo.trim() || null,
      sender: { name: sender?.name ?? null, position: sender?.position ?? null, phone: sender?.phone ?? null, email: sender?.email ?? null },
    }
    const sig = sender ? signatureHtml(koTemplate, facts.sender, `${window.location.origin}/mail-logo.png`) : ''
    return { subject: billingMailSubject(facts), html: billingMailBody(facts, sig) }
  })()
  const mail = mailEdit ?? composed
  const mailReady = !sendMail || (!!mail && !signature.isLoading)

  const canSend =
    !!d && !!method && amt > 0 && amt <= d.left + 0.001 && !pending && mailReady && (!sendMail || useStored || (hiworksId.trim().length > 0 && hiworksPassword.length > 0))

  const submit = async () => {
    if (!d || !canSend) return
    setError(null)
    try {
      const res = await create.mutateAsync({
        projectId,
        input: {
          method,
          amount: String(amt),
          dueDay: dueDay || null,
          memo: memo.trim() || null,
          sendMail,
          hiworksId: sendMail && !useStored ? hiworksId.trim() : undefined,
          hiworksPassword: sendMail && !useStored ? hiworksPassword : undefined,
          mailSubject: sendMail && mail ? mail.subject : undefined,
          mailHtml: sendMail && mail ? mail.html : undefined,
        },
      })
      const mailText = !res.mail ? '' : res.mail.sent ? ` 경영지원부(${res.mail.recipients.join(', ')})에 메일도 보냈습니다.` : ` 메일은 보내지 못했습니다: ${res.mail.error ?? ''}`
      onDone?.(`청구 요청을 보냈습니다 — ${method} ${won(amt)}.${mailText}`)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <Modal
      title={`청구 요청${prjCode ? ` — ${prjCode}` : ''}`}
      onClose={onClose}
      width={600}
      isDirty={method !== '세금계산서' || amount !== null || !!memo || !!dueDay || mailEdit !== null}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose} disabled={pending}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void submit()} disabled={!canSend}>
            {pending ? '보내는 중…' : '청구 요청'}
          </button>
        </>
      }
    >
      {!data || !d ? (
        <p className={ui.hint}>{billing.isError ? '금액을 읽지 못했습니다.' : '금액을 읽는 중…'}</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className={ui.tgPanel} style={{ padding: '10px 12px', display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'baseline' }}>
            <span>
              청구할 금액 <b>{won(d.due)}</b>
            </span>
            {d.requested > 0 ? <span>이미 요청 {won(d.requested)}</span> : null}
            <span>
              남은 금액 <b style={{ color: '#EC9820' }}>{won(d.left)}</b>
            </span>
            <span className={ui.hint}>(공급가 · 선결제 소진 제외)</span>
          </div>
          {d.left <= 0 ? <InfoNotice>더 청구할 금액이 없습니다. 반려된 요청은 금액에서 빠집니다.</InfoNotice> : null}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, alignItems: 'start' }}>
            <div className={ui.field}>
              <label className={`${ui.label} ${ui.required}`} htmlFor="brq-method">
                청구 방식
              </label>
              <select id="brq-method" className={ui.select} value={method} onChange={(e) => setMethod(e.target.value)} disabled={pending}>
                <option value="">선택</option>
                {REQUEST_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div className={ui.field}>
              <label className={`${ui.label} ${ui.required}`} htmlFor="brq-amount">
                청구액 (공급가)
              </label>
              <NumberInput
                id="brq-amount"
                value={shown}
                onValueChange={(v) => {
                  const n = Number(v.replace(/,/g, ''))
                  setAmount(v !== '' && n > d.left ? String(d.left) : v)
                }}
                disabled={pending}
                title={`최대 ${won(d.left)}`}
              />
              <span className={ui.hint}>
                부가세 {won(vat)} · 합계 {won(amt + vat)}
              </span>
            </div>
            <DateField id="brq-day" label={dueDayLabel(method)} value={dueDay} onChange={setDueDay} disabled={pending} />
          </div>

          <div className={ui.field}>
            <label className={ui.label} htmlFor="brq-memo">
              메모 (경영지원부에 전할 말)
            </label>
            <textarea id="brq-memo" className={ui.textarea} rows={3} value={memo} onChange={(e) => setMemo(e.target.value)} disabled={pending} maxLength={2000} />
          </div>

          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={sendMail} onChange={(e) => setSendMail(e.target.checked)} disabled={pending} />
            경영지원부에 하이웍스 메일도 보내기 (앱 알림은 늘 갑니다)
          </label>
          {sendMail ? (
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="button" className={ui.btn} onClick={() => setPreviewing(true)} disabled={pending || !composed}>
                메일 미리보기
              </button>
              {mailEdit ? (
                <span className={ui.hint}>
                  미리보기에서 고친 메일로 보냅니다 (그 뒤 창에서 바꾼 값은 메일에 들어가지 않습니다).
                  <button type="button" className={ui.btnLink} onClick={() => setMailEdit(null)} disabled={pending}>
                    양식대로 되돌리기
                  </button>
                </span>
              ) : signature.isLoading ? (
                <span className={ui.hint}>내 정보(서명)를 불러오는 중…</span>
              ) : null}
            </div>
          ) : null}
          {sendMail ? (
            useStored ? (
              <StoredAccount id="brq-hw-stored" hint={credential.data?.hiworksIdHint} onManual={() => setManual(true)} disabled={pending} />
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className={ui.field}>
                  <label className={`${ui.label} ${ui.required}`} htmlFor="brq-hw-id">
                    하이웍스 ID
                  </label>
                  <input id="brq-hw-id" className={ui.input} value={hiworksId} onChange={(e) => setHiworksId(e.target.value)} autoComplete="username" disabled={pending} />
                </div>
                <div className={ui.field}>
                  <label className={`${ui.label} ${ui.required}`} htmlFor="brq-hw-pw">
                    하이웍스 비밀번호
                  </label>
                  <input
                    id="brq-hw-pw"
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
            )
          ) : null}
          {error ? <ErrorNotice error={error} /> : null}
        </div>
      )}
      {previewing && mail ? (
        <BillingMailPreview
          subject={mail.subject}
          html={mail.html}
          onClose={() => setPreviewing(false)}
          onApply={(m) => {
            setMailEdit(m)
            setPreviewing(false)
          }}
        />
      ) : null}
    </Modal>
  )
}

/** 메일 미리보기 — 제목과 본문(서명 포함)을 고칠 수 있다. [적용] 하면 그 메일로 보낸다. */
function BillingMailPreview(props: { subject: string; html: string; onClose: () => void; onApply: (m: { subject: string; html: string }) => void }) {
  const [subject, setSubject] = useState(props.subject)
  const [edited, setEdited] = useState(false)
  const editor = useRef<HTMLDivElement>(null)
  const { html } = props
  useEffect(() => {
    if (editor.current) editor.current.innerHTML = html
  }, [html])
  return (
    <Modal
      title="메일 미리보기"
      onClose={props.onClose}
      width={760}
      isDirty={edited || subject !== props.subject}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={props.onClose}>
            닫기
          </button>
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            onClick={() => props.onApply({ subject: subject.trim() || props.subject, html: editor.current?.innerHTML ?? props.html })}
          >
            적용
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className={ui.field}>
          <label className={ui.label} htmlFor="brq-mail-subject">
            제목
          </label>
          <input id="brq-mail-subject" className={ui.input} value={subject} onChange={(e) => setSubject(e.target.value)} />
        </div>
        <div className={ui.field}>
          <span className={ui.label}>본문 (바로 고칠 수 있습니다)</span>
          <div ref={editor} className={ui.mailEditor} contentEditable suppressContentEditableWarning onInput={() => setEdited(true)} aria-label="메일 본문" />
        </div>
      </div>
    </Modal>
  )
}
