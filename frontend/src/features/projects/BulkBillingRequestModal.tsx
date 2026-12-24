/**
 * [청구 요청] 일괄 — 프로젝트 청구 화면에서 여러 프로젝트를 골라 한 번에 청구 요청 (팀장님 2026-12-17).
 *
 * 1단계 — 위쪽에 청구 방식·발행요청일·메모(·영세율)를 한 번 입력. 접어 둔 '프로젝트별' 칸을 펴면 프로젝트마다 청구액·발행요청일을
 *         따로 고칠 수 있다(처음 값은 위에서 입력한 그대로, 청구액을 비우면 그 프로젝트의 남은 금액).
 * 2단계 — [다음] 으로 메일 작성: 받는 사람·참조·첨부·하이웍스 계정은 한 번, 메일은 프로젝트마다 한 통(고객사마다 내용이 달라서).
 *         메일은 반드시 미리보기를 거친다 — 프로젝트마다 [미리보기] 를 열어 확인해야 [일괄 발송] 이 켜진다 (CLAUDE.local.md 메일 규칙).
 * 요청은 프로젝트마다 하나씩 만들어지고, 한 프로젝트가 실패해도 나머지는 그대로 간다(실패한 것만 남는다).
 */
import { todayKst } from '@/shared/utils/format'
import { useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { fetchProjectBilling, NEW_REQUEST_METHODS, uploadBillingFile, useCreateBillingRequest, billingKeys } from '@/apis/billing.api'
import { fetchCustomer, fetchProject } from '@/apis/neotms.api'
import { neotmsKeys } from '@/apis/queries/neotms.keys'
import { useHiworksCredential, useMailSignature, useProfile } from '@/apis/queries/neotms.query'
import koTemplate from '@/features/purchaseorders/mail/requestMail.ko.html?raw'
import { isL10nUser } from '@/shared/billingAccess'
import { DateField } from '@/shared/ui/DateField'
import { EmailChips, type EmailChip } from '@/shared/ui/EmailChips'
import { parseEmailChip } from '@/shared/ui/emailChipParse'
import { ErrorNotice, InfoNotice } from '@/shared/ui/Feedback'
import { MailPreviewModal } from '@/shared/ui/MailPreviewModal'
import { Modal } from '@/shared/ui/Modal'
import { NumberInput } from '@/shared/ui/NumberInput'
import { StoredAccount } from '@/shared/ui/StoredAccount'
import ui from '@/shared/ui/ui.module.css'
import { CcFavorites } from './CcFavorites'
import { composeRequestMail } from './billingMailCompose'
import { corpNameOf } from './corps'
import { billingMemoDefault, dueDayLabel, type BillingBasis } from './billingRequestMail'
import { requestDefaults } from './billingRequestMath'

const DEFAULT_TO = 'biz@lion-korea.com'
const CHIP_HINT = '이름 <주소> 또는 주소 — 쉼표·Enter 로 구분'
const won = (n: number) => `${n.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}원`

interface Edit {
  amount?: string
  day?: string
}

export function BulkBillingRequestModal({ projectIds, onClose, onDone }: { projectIds: string[]; onClose: () => void; onDone?: (message: string) => void }) {
  const profile = useProfile().data
  const signature = useMailSignature().data ?? null
  const credential = useHiworksCredential()
  const create = useCreateBillingRequest()
  const l10n = isL10nUser(profile)

  const billings = useQueries({ queries: projectIds.map((id) => ({ queryKey: billingKeys.project(id), queryFn: ({ signal }: { signal?: AbortSignal }) => fetchProjectBilling(id, signal) })) })
  const projects = useQueries({ queries: projectIds.map((id) => ({ queryKey: neotmsKeys.project(id), queryFn: ({ signal }: { signal?: AbortSignal }) => fetchProject(id, signal) })) })
  const customerIds = [...new Set(projects.map((p) => p.data?.customerId).filter((x): x is string => !!x))]
  const customers = useQueries({ queries: customerIds.map((id) => ({ queryKey: neotmsKeys.customer(id), queryFn: ({ signal }: { signal?: AbortSignal }) => fetchCustomer(id, signal) })) })
  const loading = [...billings, ...projects].some((q) => q.isLoading)

  const [step, setStep] = useState<1 | 2>(1)
  const [method, setMethod] = useState('세금계산서')
  const [dueDay, setDueDay] = useState('')
  const [memo, setMemo] = useState('')
  const [zeroRated, setZeroRated] = useState(false)
  const [batchAmount, setBatchAmount] = useState('')
  const [open, setOpen] = useState(false)
  const [edits, setEdits] = useState<Record<string, Edit>>({})
  const basis: BillingBasis = zeroRated ? 'zero' : 'supply'

  const [to, setTo] = useState<EmailChip[]>(() => [parseEmailChip(DEFAULT_TO)].filter((c): c is EmailChip => !!c))
  const [cc, setCc] = useState<EmailChip[]>([])
  const [bcc, setBcc] = useState<EmailChip[]>([])
  const [showBcc, setShowBcc] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [manual, setManual] = useState(false)
  const [hiworksId, setHiworksId] = useState('')
  const [hiworksPassword, setHiworksPassword] = useState('')
  const [mailEdits, setMailEdits] = useState<Record<string, { subject: string; html: string }>>({})
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set())
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [done, setDone] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)

  const hasStored = (credential.data?.registered ?? false) && (credential.data?.vaultConfigured ?? false)
  const useStored = hasStored && !manual

  /** 프로젝트마다 — 남은 금액·실제 청구액·요청일. */
  const rows = projectIds.map((id, i) => {
    const b = billings[i]?.data
    const p = projects[i]?.data
    const left = b ? requestDefaults(b).left : 0
    const typed = edits[id]?.amount ?? batchAmount
    const wanted = typed === '' ? left : Number(typed.replace(/,/g, '')) || 0
    const amount = Math.min(wanted, left)
    const day = edits[id]?.day ?? dueDay
    return { id, b, p, left, amount, day, over: wanted > left + 0.001 }
  })
  const pending = rows.filter((r) => !done.has(r.id))
  const step1Ok = !loading && !!method && pending.length > 0 && pending.every((r) => r.amount > 0)

  const contactOf = (r: (typeof rows)[number]) => customers[customerIds.indexOf(r.p?.customerId ?? '')]?.data?.contacts?.find((c) => c.id && c.id === r.p?.customerContactId)
  /** 프로젝트마다 비고 = 세금계산서 발행 메일 주소 기본값 + 창에 적은 메모. */
  const memoOf = (r: (typeof rows)[number]) => {
    const contact = contactOf(r)
    return [billingMemoDefault(method, contact?.name ?? r.p?.cusMgrName, contact?.email), memo.trim()].filter(Boolean).join('\n')
  }

  const mailOf = (r: (typeof rows)[number]) => {
    const edited = mailEdits[r.id]
    if (edited) return edited
    const contact = contactOf(r)
    return composeRequestMail({
      l10n,
      method,
      prjCode: r.p?.prjCode ?? '',
      customer: r.p?.cusCodeName ?? '',
      salesTotal: r.b?.salesTotal ?? '0',
      salesVat: r.b?.salesVat ?? '0',
      amount: r.amount,
      basis,
      dueDay: r.day || null,
      memo: memoOf(r),
      corp: corpNameOf(r.p?.corpPrefix),
      sender: { name: signature?.name ?? profile?.name ?? null, position: signature?.position ?? null, phone: signature?.phone ?? null, email: signature?.email ?? null, team: profile?.team ?? null, l10n: signature?.l10n },
      contactName: contact?.name ?? r.p?.cusMgrName ?? null,
      contactEmail: contact?.email ?? null,
      today: todayKst(),
      koTemplate,
      logoUrl: `${window.location.origin}/mail-logo.png`,
    })
  }

  const badChips = [...to, ...cc, ...bcc].some((c) => !c.valid)
  const allConfirmed = pending.every((r) => confirmed.has(r.id))
  const canSend = step === 2 && !sending && to.length > 0 && !badChips && allConfirmed && (useStored || (hiworksId.trim().length > 0 && hiworksPassword.length > 0))

  const send = async () => {
    if (!canSend) return
    setSending(true)
    setError(null)
    const failures: string[] = []
    let okCount = 0
    const finished = new Set(done)
    for (const r of pending) {
      try {
        const uploaded = await Promise.all(files.map((f) => uploadBillingFile(r.id, f)))
        const m = mailOf(r)
        const res = await create.mutateAsync({
          projectId: r.id,
          input: {
            method,
            amount: String(r.amount),
            dueDay: r.day || null,
            memo: memoOf(r) || null,
            sendMail: true,
            vatZero: zeroRated || undefined,
            files: uploaded.map((f) => ({ key: f.key, name: f.name })),
            hiworksId: !useStored ? hiworksId.trim() : undefined,
            hiworksPassword: !useStored ? hiworksPassword : undefined,
            mailSubject: m.subject,
            mailHtml: m.html,
            recipients: to.map((c) => c.email),
            cc: cc.map((c) => c.email),
            bcc: bcc.map((c) => c.email),
          },
        })
        finished.add(r.id)
        okCount += 1
        if (res.mail && !res.mail.sent) failures.push(`${r.p?.prjCode ?? r.id}: 요청은 만들어졌지만 메일은 보내지 못했습니다 — ${res.mail.error ?? ''}`)
      } catch (e) {
        failures.push(`${r.p?.prjCode ?? r.id}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    setDone(finished)
    setSending(false)
    if (failures.length === 0) {
      onDone?.(`청구 요청 ${okCount}건을 보냈습니다.`)
      onClose()
    } else {
      setError(`${okCount}건 요청했습니다. 아래는 확인이 필요합니다.\n${failures.join('\n')}`)
    }
  }

  const previewRow = rows.find((r) => r.id === previewId) ?? null

  return (
    <Modal
      title={`청구 요청 — ${projectIds.length}개 프로젝트`}
      onClose={onClose}
      width={step === 1 ? 760 : 680}
      isDirty={!sending && (!!memo || !!dueDay || !!batchAmount || files.length > 0 || Object.keys(edits).length > 0 || zeroRated)}
      footer={
        <>
          {step === 2 ? (
            <button type="button" className={`${ui.btn} ${ui.btnGhost}`} style={{ marginRight: 'auto' }} onClick={() => {
                setStep(1)
                setMailEdits({})
                setConfirmed(new Set())
              }}
              disabled={sending}
            >
              ‹ 이전
            </button>
          ) : null}
          {step === 1 ? (
            <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => setStep(2)} disabled={!step1Ok}>
              다음 ›
            </button>
          ) : (
            <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void send()} disabled={!canSend} title={allConfirmed ? undefined : '메일을 프로젝트마다 [미리보기] 로 확인해 주세요'}>
              {sending ? '보내는 중…' : `일괄 발송 (${pending.length}건)`}
            </button>
          )}
          <button type="button" className={ui.btn} onClick={onClose} disabled={sending}>
            취소
          </button>
        </>
      }
    >
      {loading ? (
        <p className={ui.hint}>금액을 읽는 중…</p>
      ) : step === 1 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <InfoNotice>청구액을 비워 두면 각 프로젝트의 남은 금액(공급가)으로 요청합니다.</InfoNotice>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, alignItems: 'start' }}>
            <div className={ui.field}>
              <label className={`${ui.label} ${ui.required}`} htmlFor="bbr-method">
                청구 방식
              </label>
              <select id="bbr-method" className={ui.select} value={method} onChange={(e) => setMethod(e.target.value)}>
                {NEW_REQUEST_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div className={ui.field}>
              <label className={ui.label} htmlFor="bbr-amount">
                청구액 (공급가, 비우면 남은 금액)
              </label>
              <div style={{ display: 'flex', gap: 4 }}>
                <NumberInput id="bbr-amount" style={{ flex: 1, minWidth: 0 }} value={batchAmount} onValueChange={setBatchAmount} />
                <button
                  type="button"
                  className={`${ui.vatBasisBtn} ${ui.vatSupply}`}
                  aria-pressed={zeroRated}
                  title={zeroRated ? '영세율 — 세액을 붙이지 않습니다 · 누르면 공급가(세액 포함 계산)로 바뀝니다' : '공급가 · 누르면 영세율로 바뀝니다'}
                  onClick={() => setZeroRated((z) => !z)}
                >
                  <span className={ui.vatBasisIcon}>⇄</span>
                  {zeroRated ? '영세율' : '공급가'}
                </button>
              </div>
            </div>
            <DateField id="bbr-day" label={dueDayLabel(method)} value={dueDay} onChange={setDueDay} />
          </div>
          <div className={ui.field}>
            <label className={ui.label} htmlFor="bbr-memo">
              메모 (경영지원부에 전할 말)
            </label>
            {method === '세금계산서' ? <span className={ui.hint}>프로젝트마다 '세금계산서 발행 메일 주소: 담당자 &lt;메일&gt;' 이 자동으로 함께 들어갑니다.</span> : null}
            <textarea id="bbr-memo" className={ui.textarea} rows={2} value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={2000} />
          </div>

          <div>
            <button type="button" className={ui.btnLink} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {open ? '▼' : '▶'} 프로젝트별 청구액·{dueDayLabel(method)} ({rows.length}개)
            </button>
            {open ? (
              <table className={ui.table} style={{ marginTop: 6 }}>
                <thead>
                  <tr>
                    <th>프로젝트</th>
                    <th>고객사</th>
                    <th>남은 금액</th>
                    <th>청구액(공급가)</th>
                    <th>{dueDayLabel(method)}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className={ui.cellMono}>{r.p?.prjCode ?? '-'}</td>
                      <td>{r.p?.cusCodeName ?? '-'}</td>
                      <td>{won(r.left)}</td>
                      <td>
                        <NumberInput
                          value={edits[r.id]?.amount ?? (batchAmount === '' ? '' : String(r.amount))}
                          placeholder={batchAmount === '' ? r.left.toLocaleString('ko-KR', { maximumFractionDigits: 2 }) : undefined}
                          onValueChange={(v) => setEdits((prev) => ({ ...prev, [r.id]: { ...prev[r.id], amount: v } }))}
                        />
                        {r.over ? <span className={ui.hint}> 남은 금액까지만</span> : null}
                      </td>
                      <td>
                        <DateField id={`bbr-day-${r.id}`} label="" value={edits[r.id]?.day ?? dueDay} onChange={(v) => setEdits((prev) => ({ ...prev, [r.id]: { ...prev[r.id], day: v } }))} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            {rows.some((r) => r.amount <= 0) ? <span className={ui.hint}>남은 금액이 없는 프로젝트가 있습니다 — 청구액을 확인해 주세요.</span> : null}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className={ui.field}>
            <label className={`${ui.label} ${ui.required}`} htmlFor="bbr-to">
              받는 사람
            </label>
            <EmailChips id="bbr-to" value={to} onChange={setTo} disabled={sending} placeholder={CHIP_HINT} />
            <CcFavorites value={to} onChange={setTo} disabled={sending} />
          </div>
          <div className={ui.field}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <label className={ui.label} htmlFor="bbr-cc">
                참조
              </label>
              <button type="button" className={ui.btnLink} style={{ padding: '0 4px', fontSize: 11 }} onClick={() => setShowBcc((v) => !v)} disabled={bcc.length > 0}>
                {showBcc || bcc.length > 0 ? '▲' : '▼'}
              </button>
            </div>
            <EmailChips id="bbr-cc" value={cc} onChange={setCc} disabled={sending} placeholder={CHIP_HINT} />
            <CcFavorites value={cc} onChange={setCc} disabled={sending} />
          </div>
          {showBcc || bcc.length > 0 ? (
            <div className={ui.field}>
              <label className={ui.label} htmlFor="bbr-bcc">
                숨은 참조
              </label>
              <EmailChips id="bbr-bcc" value={bcc} onChange={setBcc} disabled={sending} placeholder={CHIP_HINT} />
            </div>
          ) : null}
          <div className={ui.field}>
            <label className={ui.label} htmlFor="bbr-files">
              첨부 파일 (모든 메일에 붙습니다)
            </label>
            <input
              id="bbr-files"
              type="file"
              multiple
              disabled={sending}
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? [])
                e.target.value = ''
                setFiles((prev) => [...prev, ...picked].slice(0, 10))
              }}
            />
            {files.length > 0 ? (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                {files.map((f, i) => (
                  <span key={`${f.name}-${i}`} className={ui.hint} style={{ border: '1px solid #c6cbd2', borderRadius: 12, padding: '1px 8px' }}>
                    {f.name}{' '}
                    <button type="button" className={ui.btnLink} aria-label={`${f.name} 빼기`} onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}>
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          <div className={ui.field}>
            <span className={ui.label}>메일 ({pending.length}통 — 프로젝트마다 한 통, 미리보기로 확인해야 발송됩니다)</span>
            <table className={ui.table}>
              <tbody>
                {pending.map((r) => (
                  <tr key={r.id}>
                    <td className={ui.cellMono}>{r.p?.prjCode ?? '-'}</td>
                    <td>{mailOf(r).subject}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => setPreviewId(r.id)} disabled={sending}>
                        미리보기{confirmed.has(r.id) ? ' ✓' : ''}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {useStored ? (
            <StoredAccount id="bbr-hw-stored" hint={credential.data?.hiworksIdHint} onManual={() => setManual(true)} disabled={sending} />
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className={ui.field}>
                <label className={`${ui.label} ${ui.required}`} htmlFor="bbr-hw-id">
                  하이웍스 ID
                </label>
                <input id="bbr-hw-id" className={ui.input} value={hiworksId} onChange={(e) => setHiworksId(e.target.value)} autoComplete="username" disabled={sending} />
              </div>
              <div className={ui.field}>
                <label className={`${ui.label} ${ui.required}`} htmlFor="bbr-hw-pw">
                  하이웍스 비밀번호
                </label>
                <input id="bbr-hw-pw" className={ui.input} type="password" value={hiworksPassword} onChange={(e) => setHiworksPassword(e.target.value)} autoComplete="current-password" disabled={sending} />
              </div>
            </div>
          )}
        </div>
      )}
      {error ? <ErrorNotice error={error} /> : null}
      {previewRow ? (
        <MailPreviewModal
          subject={mailOf(previewRow).subject}
          html={mailOf(previewRow).html}
          to={to.map((c) => c.email)}
          cc={cc.map((c) => c.email)}
          bcc={bcc.map((c) => c.email)}
          attachments={files.map((f) => f.name)}
          note="여기서 확인하면 일괄 발송 창으로 돌아갑니다. 실제 발송은 [일괄 발송] 을 눌러야 됩니다."
          sendLabel="확인"
          canSend
          pending={false}
          onClose={() => setPreviewId(null)}
          onBack={(m) => {
            setMailEdits((prev) => ({ ...prev, [previewRow.id]: m }))
            setPreviewId(null)
          }}
          onSend={(m) => {
            setMailEdits((prev) => ({ ...prev, [previewRow.id]: m }))
            setConfirmed((prev) => new Set(prev).add(previewRow.id))
            setPreviewId(null)
          }}
        />
      ) : null}
    </Modal>
  )
}
