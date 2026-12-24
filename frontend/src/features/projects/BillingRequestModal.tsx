/**
 * [청구] — 경영지원부에 청구(발행·결제) 요청 (팀장님 2026-12-04, db/027).
 *
 * 프로젝트 상세의 [청구] 버튼과 영업 업무 워크시트 청구 칸의 [청구] 버튼이 같은 창을 띄운다.
 *   * 청구 방식: 세금계산서 / 나라빌 / 현금영수증 (카드결제는 새 요청에서 뺌, 2026-12-17)
 *   * 청구액: 기본은 남은 금액(매출 − 선결제 소진 − 이미 요청한 금액), 고칠 수 있지만 그보다 크게는 안 된다. 공급가 기준.
 *   * 청구 방식 기본값은 세금계산서, 빈 값 글자는 '선택' (팀장님 2026-12-07).
 *   * 요청 일정: 카드결제는 결제요청일, 나머지는 발행요청일. 비워 둘 수 있다.
 *   * 메일은 billingRequestMail.ts 양식으로 화면에서 만든다 — [메일 미리보기] 에서 제목·본문을 고칠 수 있다 (팀장님 2026-12-07).
 *   * 요청하면 경영지원부에 앱 알림, 그리고 (고르면) 본인 하이웍스 계정으로 메일.
 */
import { todayKst } from '@/shared/utils/format'
import { useState } from 'react'
import { NEW_REQUEST_METHODS, uploadBillingFile, useCreateBillingRequest, useProjectBilling } from '@/apis/billing.api'
import { useCustomer, useHiworksCredential, useMailSignature, useProfile, useProject } from '@/apis/queries/neotms.query'
import { isL10nUser } from '@/shared/billingAccess'
import koTemplate from '@/features/purchaseorders/mail/requestMail.ko.html?raw'
import { DateField } from '@/shared/ui/DateField'
import { ErrorNotice, InfoNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { MailPreviewModal } from '@/shared/ui/MailPreviewModal'
import { NumberInput } from '@/shared/ui/NumberInput'
import { StoredAccount } from '@/shared/ui/StoredAccount'
import { CcFavorites } from '@/features/projects/CcFavorites'
import { EmailChips, type EmailChip } from '@/shared/ui/EmailChips'
import { parseEmailChip } from '@/shared/ui/emailChipParse'
import ui from '@/shared/ui/ui.module.css'
import { billingMailBody, billingMailSubject, billingMemoDefault, dueDayLabel, l10nMailBody, l10nMailSubject, signatureHtml, withCorpTag, type BillingBasis } from './billingRequestMail'
import { corpNameOf } from './corps'
import { requestDefaults, supplyOfTotal, vatOfRequest } from './billingRequestMath'

/** 받는 사람 기본값 (팀장님 2026-12-07). */
const DEFAULT_TO = 'biz@lion-korea.com'
const CHIP_HINT = '이름 <주소> 또는 주소 — 쉼표·Enter 로 구분'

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
  /** 청구액 입력 기준 — 공급가(기본) ⇄ 부·포 (팀장님 2026-12-10). 저장·메일은 언제나 공급가. */
  const [basis, setBasis] = useState<BillingBasis>('supply')
  const inclInput = basis === 'incl'
  const zeroRated = basis === 'zero'
  /** 메일 첨부 (팀장님 2026-12-17) — 올린 파일 목록. */
  const [files, setFiles] = useState<{ key: string; name: string }[]>([])
  const [uploading, setUploading] = useState(false)
  /** 부·포로 치는 중인 글자 — 공급가로 바꿨다 되돌릴 때 반올림으로 숫자가 튀지 않게 그대로 보여 준다. */
  const [inclTyped, setInclTyped] = useState<string | null>(null)
  const [dueDay, setDueDay] = useState('')
  /** 손으로 고친 비고 — 없으면 기본값(세금계산서 발행 메일 주소). */
  const [memoTyped, setMemo] = useState<string | null>(null)
  const [sendMail, setSendMail] = useState(true)
  const [to, setTo] = useState<EmailChip[]>(() => [parseEmailChip(DEFAULT_TO)].filter((c): c is EmailChip => !!c))
  const [cc, setCc] = useState<EmailChip[]>([])
  const [bcc, setBcc] = useState<EmailChip[]>([])
  /** 숨은 참조는 처음엔 접어 둔다 — 참조 옆 ▾ 로 펼침 (팀장님 2026-12-07). */
  const [showBcc, setShowBcc] = useState(false)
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
  const vat = data && !zeroRated ? vatOfRequest(amt, data) : 0
  const hasStored = (credential.data?.registered ?? false) && (credential.data?.vaultConfigured ?? false)
  const useStored = hasStored && !manual
  const pending = create.isPending

  /* 양식대로 만든 메일 — 창의 값이 바뀌면 따라 바뀐다. */
  const sender = signature.data ?? null
  const profile = useProfile().data
  const customerDetail = useCustomer(project.data?.customerId ?? null).data
  const customerContact = customerDetail?.contacts?.find((c) => c.id && c.id === project.data?.customerContactId)
  const defaultMemo = billingMemoDefault(method, customerContact?.name ?? project.data?.cusMgrName, customerContact?.email)
  const memo = memoTyped ?? defaultMemo
  const corp = corpNameOf(project.data?.corpPrefix)
  const composed = (() => {
    if (!data) return null
    // L10N 역할의 세금계산서 요청은 정해 준 양식으로 (팀장님 2026-12-17) — 고객사 담당자는 프로젝트에 이어 둔 사람.
    if (isL10nUser(profile) && method === '세금계산서') {
      const contact = customerDetail?.contacts?.find((c) => c.id && c.id === project.data?.customerContactId)
      const customer = project.data?.cusCodeName ?? ''
      const mail = {
        customer,
        dueDay: dueDay || null,
        today: todayKst(),
        basis,
        amount: amt,
        amountVat: vat,
        contactName: contact?.name ?? project.data?.cusMgrName ?? null,
        contactEmail: contact?.email ?? null,
        team: profile?.team ?? null,
        name: sender?.name ?? profile?.name ?? null,
      }
      return { subject: withCorpTag(l10nMailSubject(mail), corp), html: l10nMailBody(mail, signatureHtml(koTemplate, { name: null, position: null, phone: null, email: null, l10n: true }, `${window.location.origin}/mail-logo.png`)) }
    }
    const facts = {
      vatZero: zeroRated,
      method: method || '세금계산서',
      prjCode: project.data?.prjCode ?? prjCode ?? '',
      customer: project.data?.cusCodeName ?? '',
      salesTotal: Number(data.salesTotal) || 0,
      salesVat: Number(data.salesVat) || 0,
      amount: amt,
      amountVat: vat,
      dueDay: dueDay || null,
      memo: memo.trim() || null,
      sender: { name: sender?.name ?? null, position: sender?.position ?? null, phone: sender?.phone ?? null, email: sender?.email ?? null, l10n: sender?.l10n },
    }
    const sig = sender ? signatureHtml(koTemplate, facts.sender, `${window.location.origin}/mail-logo.png`) : ''
    return { subject: withCorpTag(billingMailSubject(facts), corp), html: billingMailBody(facts, sig) }
  })()
  const mail = mailEdit ?? composed
  const badChips = [...to, ...cc, ...bcc].some((c) => !c.valid)
  const mailReady = !sendMail || (!!mail && !signature.isLoading && to.length > 0 && !badChips)

  const canSend =
    !!d && !!method && amt > 0 && amt <= d.left + 0.001 && !pending && !uploading && mailReady && (!sendMail || useStored || (hiworksId.trim().length > 0 && hiworksPassword.length > 0))

  /** `override` — 미리보기의 [적용·청구요청] 이 고친 메일을 바로 넘긴다 (상태가 바뀌기 전에 보내므로). */
  const submit = async (override?: { subject: string; html: string }) => {
    if (!d || !canSend) return
    const out = override ?? mail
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
          vatZero: zeroRated || undefined,
          files: sendMail && files.length > 0 ? files : undefined,
          hiworksId: sendMail && !useStored ? hiworksId.trim() : undefined,
          hiworksPassword: sendMail && !useStored ? hiworksPassword : undefined,
          mailSubject: sendMail && out ? out.subject : undefined,
          mailHtml: sendMail && out ? out.html : undefined,
          recipients: sendMail ? to.map((c) => c.email) : undefined,
          cc: sendMail ? cc.map((c) => c.email) : undefined,
          bcc: sendMail ? bcc.map((c) => c.email) : undefined,
        },
      })
      const mailText = !res.mail ? '' : res.mail.sent ? ` ${res.mail.recipients.join(', ')} 에 메일도 보냈습니다.` : ` 메일은 보내지 못했습니다: ${res.mail.error ?? ''}`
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
      isDirty={method !== '세금계산서' || basis !== 'supply' || files.length > 0 || amount !== null || (memoTyped !== null && memoTyped !== defaultMemo) || !!dueDay || mailEdit !== null || cc.length > 0 || bcc.length > 0 || to.map((c) => c.email).join() !== DEFAULT_TO}
      footer={
        <>
          {/* 메일을 보내면 반드시 미리보기를 거친다 (팀장님 2026-12-10) — 메일을 끄면 바로 청구 요청. */}
          {sendMail ? (
            <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => setPreviewing(true)} disabled={!canSend || !composed} title="보낼 메일을 확인한 뒤 청구 요청합니다">
              메일 미리보기 ›
            </button>
          ) : (
            <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void submit()} disabled={!canSend}>
              {pending ? '보내는 중…' : '청구 요청'}
            </button>
          )}
          <button type="button" className={ui.btn} onClick={onClose} disabled={pending}>
            취소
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
                {NEW_REQUEST_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div className={ui.field}>
              <label className={`${ui.label} ${ui.required}`} htmlFor="brq-amount">
                청구액 ({zeroRated ? '영세율' : inclInput ? '부가세 포함' : '공급가'})
              </label>
              <div style={{ display: 'flex', gap: 4, alignItems: 'stretch' }}>
                <NumberInput
                  id="brq-amount"
                  style={{ flex: 1, minWidth: 0 }}
                  value={inclInput ? (inclTyped ?? (shown === '' ? '' : String(amt + vat))) : shown}
                  onValueChange={(v) => {
                    const n = Number(v.replace(/,/g, ''))
                    if (!inclInput) {
                      setAmount(v !== '' && n > d.left ? String(d.left) : v)
                      return
                    }
                    // 부·포로 친 금액 → 공급가로 바꿔 보관. 남은 금액(공급가)을 넘으면 남은 금액까지.
                    const supply = v === '' ? 0 : supplyOfTotal(n, data!)
                    if (v !== '' && supply > d.left) {
                      setAmount(String(d.left))
                      setInclTyped(null)
                    } else {
                      setAmount(v === '' ? '' : String(supply))
                      setInclTyped(v)
                    }
                  }}
                  disabled={pending}
                  title={`최대 ${won(inclInput ? d.left + (data ? vatOfRequest(d.left, data) : 0) : d.left)}`}
                />
                {/* 공급가 → 부·포 → 영세율 → 공급가 — 다른 창(작업 창·IMC)과 같은 단추, 기본은 공급가 (팀장님 2026-12-10·2026-12-17) */}
                <button
                  type="button"
                  className={`${ui.vatBasisBtn} ${inclInput ? ui.vatIncl : ui.vatSupply}`}
                  aria-pressed={basis !== 'supply'}
                  aria-label={`청구액 입력 기준: ${zeroRated ? '영세율' : inclInput ? '부가세 포함' : '공급가'} (눌러서 바꾸기)`}
                  title={
                    zeroRated
                      ? '지금: 영세율 — 공급가액 기준으로 세액을 붙이지 않습니다 · 누르면 공급가로 바뀝니다'
                      : inclInput
                        ? '지금: 부가세 포함 금액으로 입력 — 공급가로 바꿔 요청합니다 · 누르면 영세율로 바뀝니다'
                        : '지금: 공급가로 입력 · 누르면 부가세 포함으로 바뀝니다'
                  }
                  disabled={pending}
                  onClick={() => {
                    setBasis((b) => (b === 'supply' ? 'incl' : b === 'incl' ? 'zero' : 'supply'))
                    setInclTyped(null)
                  }}
                >
                  <span className={ui.vatBasisIcon}>⇄</span>
                  {zeroRated ? '영세율' : inclInput ? '부·포' : '공급가'}
                </button>
              </div>
              {/* +천만 +백만 +십만 +만 — 지금 금액에 더한다, 남은 금액을 넘으면 남은 금액까지 (팀장님 2026-12-07) */}
              <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap', marginTop: 3 }}>
                {(
                  [
                    ['+천만', 10_000_000],
                    ['+백만', 1_000_000],
                    ['+십만', 100_000],
                    ['+만', 10_000],
                  ] as const
                ).map(([label, add]) => (
                  <button
                    key={label}
                    type="button"
                    className={`${ui.btn} ${ui.btnSm}`}
                    disabled={pending}
                    onClick={() => {
                      // 보이는 금액에 더한다 — 부·포로 보고 있으면 포함 금액에 더해 공급가로 바꾼다.
                      setInclTyped(null)
                      setAmount(String(Math.min(d.left, inclInput ? supplyOfTotal(amt + vat + add, data!) : amt + add)))
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className={ui.hint}>
                {zeroRated ? `영세율 · 세액 없음 · 합계 ${won(amt)}` : inclInput ? `공급가 ${won(amt)} · 부가세 ${won(vat)}` : `부가세 ${won(vat)} · 합계 ${won(amt + vat)}`}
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
            <>
              {/* 받는 사람·참조·숨은 참조 + 즐겨찾기(내 설정 prefs.view.ccFav, 다음에도 그대로) — 팀장님 2026-12-07 */}
              <div className={ui.field}>
                <label className={`${ui.label} ${ui.required}`} htmlFor="brq-mail-to">
                  받는 사람
                </label>
                <EmailChips id="brq-mail-to" value={to} onChange={setTo} disabled={pending} placeholder={CHIP_HINT} />
                <CcFavorites value={to} onChange={setTo} disabled={pending} />
              </div>
              <div className={ui.field}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <label className={ui.label} htmlFor="brq-mail-cc">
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
                <EmailChips id="brq-mail-cc" value={cc} onChange={setCc} disabled={pending} placeholder={CHIP_HINT} />
                <CcFavorites value={cc} onChange={setCc} disabled={pending} />
              </div>
              {showBcc || bcc.length > 0 ? (
              <div className={ui.field}>
                <label className={ui.label} htmlFor="brq-mail-bcc">
                  숨은 참조
                </label>
                <EmailChips id="brq-mail-bcc" value={bcc} onChange={setBcc} disabled={pending} placeholder={CHIP_HINT} />
                <CcFavorites value={bcc} onChange={setBcc} disabled={pending} />
              </div>
              ) : null}
              {to.length === 0 ? <span className={ui.hint}>받는 사람을 한 명 이상 넣어 주세요.</span> : null}
              {/* 메일 첨부 (팀장님 2026-12-17) — 올린 파일이 하이웍스 메일에 그대로 붙는다. */}
              <div className={ui.field}>
                <label className={ui.label} htmlFor="brq-files">
                  첨부 파일
                </label>
                <input
                  id="brq-files"
                  type="file"
                  multiple
                  disabled={pending || uploading}
                  onChange={(e) => {
                    const picked = Array.from(e.target.files ?? [])
                    e.target.value = ''
                    if (picked.length === 0) return
                    setUploading(true)
                    setError(null)
                    void Promise.all(picked.map((f) => uploadBillingFile(projectId, f)))
                      .then((done) => setFiles((prev) => [...prev, ...done.map((f) => ({ key: f.key, name: f.name }))].slice(0, 10)))
                      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
                      .finally(() => setUploading(false))
                  }}
                />
                {uploading ? <span className={ui.hint}>올리는 중…</span> : null}
                {files.length > 0 ? (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                    {files.map((f) => (
                      <span key={f.key} className={ui.hint} style={{ border: '1px solid #c6cbd2', borderRadius: 12, padding: '1px 8px' }}>
                        {f.name}{' '}
                        <button type="button" className={ui.btnLink} aria-label={`${f.name} 빼기`} disabled={pending} onClick={() => setFiles((prev) => prev.filter((x) => x.key !== f.key))}>
                          ✕
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
          {sendMail && (mailEdit || signature.isLoading) ? (
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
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
        <MailPreviewModal
          subject={mail.subject}
          html={mail.html}
          to={to.map((c) => c.email)}
          cc={cc.map((c) => c.email)}
          bcc={bcc.map((c) => c.email)}
          attachments={files.map((f) => f.name)}
          note="발송과 함께 경영지원부에 청구 요청이 등록됩니다."
          sendLabel="청구 요청·발송"
          canSend={canSend}
          pending={pending}
          onClose={() => setPreviewing(false)}
          onBack={(m) => {
            setMailEdit(m)
            setPreviewing(false)
          }}
          onSend={(m) => {
            setMailEdit(m)
            void submit(m).finally(() => setPreviewing(false))
          }}
        />
      ) : null}
    </Modal>
  )
}
