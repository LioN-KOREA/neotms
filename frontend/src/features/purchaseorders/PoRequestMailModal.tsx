import { useEffect, useMemo, useRef, useState } from 'react'
import { useSendPoRequestMail, useUploadAttachment } from '@/apis/queries/neotms.mutation'
import { useCodes, useHiworksCredential, useMailSignature, useProject } from '@/apis/queries/neotms.query'
import {
  PO_FORMAT_LABELS,
  PO_ORIGINAL_FORMATS,
  PO_WORKSPACE_FORMATS,
  type PoOriginalFormat,
  type PoWorkspaceFormat,
  type PurchaseOrderRow,
} from '@/apis/neotms.types'
import { CcFavorites } from '@/features/projects/CcFavorites'
import { EmailChips, type EmailChip } from '@/shared/ui/EmailChips'
import { parseEmailChip } from '@/shared/ui/emailChipParse'
import { ReplyThreadPicker } from '@/features/mail/ReplyThreadPicker'
import { ErrorNotice, InfoNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { MailPreviewModal } from '@/shared/ui/MailPreviewModal'
import { StoredAccount } from '@/shared/ui/StoredAccount'
import ui from '@/shared/ui/ui.module.css'
import koTemplate from './mail/requestMail.ko.html?raw'
import enTemplate from './mail/requestMail.en.html?raw'
import {
  cleanForSend,
  formatsText,
  requestMailBody,
  requestMailSubject,
  type FormatField,
  type MailLang,
  type MailNames,
} from './requestMailTemplate'
import { WORK_CODE_REVIEW, WORK_CODE_TRANSLATION } from '@/apis/neotms.codes'

/**
 * 의뢰메일 편집창 (팀장님 2026-12-01) — 같은 번역가의 PO 하나 또는 여럿을 한 통으로.
 *
 * 진우 님이 만든 PO 하나용 창(서버가 본문을 짓는 방식)을 이 창으로 바꿨다. 살린 것: 원본·작업파일 형식
 * 고르기(→ 메일의 문서형태 칸에 바로 들어간다), 파일을 올려 링크로 보내기, 하이웍스 계정 처리.
 *
 * - 제목·본문은 팀장님이 주신 양식에 PO 값을 채워 띄우고, 화면에서 그대로 고친다. [국문 | 영문] 으로
 *   바꾸면 그 언어의 양식으로 다시 채운다(고친 내용은 사라진다).
 * - 받는 사람은 번역가 주소, 참조·숨은 참조는 인계메일과 같은 칩 입력(자주쓰는 참조 메일 포함).
 * - 서명은 보내는 사람의 정보(내 정보). 영문 서명은 내 정보의 영문 이름.
 * - 파일 링크는 서버가 만들어 본문의 표 아래에 넣는다 — 화면은 토큰만 보낸다.
 *
 * 비밀번호는 이 컴포넌트 상태에만 있다(localStorage·sessionStorage 를 쓰지 않는다). 저장된 하이웍스
 * 계정이 있으면 두 칸을 감춘다 — useStored.
 */

interface Props {
  /** 같은 번역가의 PO. 하나 이상. */
  pos: PurchaseOrderRow[]
  /** 고객사 이름 — 제목에 들어간다. 주지 않으면 PO 의 프로젝트에서 읽는다(PO 목록). */
  customerName?: string
  onClose: () => void
  onSent: (message: string) => void
}

function toggle<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
}

interface Attached {
  token: string
  fileName: string
}

const WORK_EN: Record<string, string> = {
  [WORK_CODE_TRANSLATION]: 'Translation',
  [WORK_CODE_REVIEW]: 'Review',
}

export function PoRequestMailModal({ pos, customerName, onClose, onSent }: Props) {
  const upload = useUploadAttachment()
  const sendMail = useSendPoRequestMail()
  const signature = useMailSignature()
  const codes = useCodes()
  const credential = useHiworksCredential()

  const first = pos[0]!
  const project = useProject(customerName === undefined ? first.projectId : null)
  const customer = customerName ?? project.data?.cusCodeName ?? ''
  const [lang, setLang] = useState<MailLang>(first.poLang?.trim().toUpperCase() === 'ENG' ? 'en' : 'ko')
  const [originalFormats, setOriginalFormats] = useState<PoOriginalFormat[]>(['PDF'])
  const [workspaceFormats, setWorkspaceFormats] = useState<PoWorkspaceFormat[]>([])
  const [to, setTo] = useState<EmailChip[]>(() =>
    [...new Set(pos.map((p) => p.poTranEmail?.trim() ?? '').filter(Boolean))].map((m) => parseEmailChip(m)!).filter(Boolean),
  )
  const [cc, setCc] = useState<EmailChip[]>([])
  const [bcc, setBcc] = useState<EmailChip[]>([])
  const [subject, setSubject] = useState('')
  const [edited, setEdited] = useState(false)
  const [attached, setAttached] = useState<Attached[]>([])
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [hiworksId, setHiworksId] = useState('')
  const [hiworksPassword, setHiworksPassword] = useState('')

  const hasStoredCredential = (credential.data?.registered ?? false) && (credential.data?.vaultConfigured ?? false)
  const [manual, setManual] = useState(false)

  /*
   * 스레드로 답장(2026-12-02).
   *
   * 고른 메일의 제목·받는 사람·참조는 **바로 상태에 합쳐 넣는다** — 이 화면은 그 세 가지를 모두
   * 편집할 수 있으므로, 따로 들고 있다가 보낼 때 합치면 담당자가 화면에서 본 것과 나간 것이
   * 달라진다. 인용문만 따로 들고 있는데, 본문은 contenteditable 이라서 상태가 아니라 DOM 이
   * 진실이기 때문이다.
   *
   * `quotedHtml` 을 본문 DOM 에 직접 붙이지 않는 이유: 담당자가 그 안을 고칠 수 있게 되고,
   * 인용문을 반쯤 지운 답장이 나간다. 보낼 때 본문 끝에 붙인다.
   */
  const [quoted, setQuoted] = useState<{ subject: string; quotedHtml: string } | null>(null)
  const [picking, setPicking] = useState(false)
  const useStored = hasStoredCredential && !manual

  const names: MailNames = useMemo(() => {
    const items = codes.data?.items ?? []
    const eng = (parent: string) => (code: string) =>
      items.find((c) => c.codeParent === parent && c.code === code)?.codeEngName?.trim() || ''
    const ko = (parent: string, code: string) =>
      items.find((c) => c.codeParent === parent && c.code === code)?.codeName?.trim() || ''
    return {
      langEng: (code) => eng('LANG')(code) || code,
      workEng: (code) => WORK_EN[code] ?? (eng('WORK')(code) || code),
      // 코드를 못 찾으면 코드 그대로 — 이름이 비는 것보다 낫고, 메일을 보내기 전에 눈에 띈다.
      nameKo: (domain, code) => ko(domain, code) || code,
    }
  }, [codes.data])

  const sender = signature.data
  const ready = !!sender && !codes.isLoading && (customerName !== undefined || !project.isLoading)
  const facts = useMemo(
    () => ({
      pos,
      customer,
      sender: sender ?? { name: null, nameEng: null, position: null, phone: null, email: null },
      originalFormats,
      workspaceFormats,
      logoUrl: `${window.location.origin}/mail-logo.png`,
    }),
    // 형식은 칸만 바꾸므로(아래 effect) 본문 전체를 다시 채우는 이유가 되지 않는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pos, customer, sender],
  )

  /* 본문 편집기 — 언어를 바꾸거나 처음 준비되면 양식으로 다시 채운다. */
  const editor = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!ready || !editor.current) return
    const f = { ...facts, originalFormats, workspaceFormats }
    editor.current.innerHTML = requestMailBody(lang, lang === 'en' ? enTemplate : koTemplate, f, names)
    setSubject(requestMailSubject(lang, f, names))
    setEdited(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, lang, facts, names])

  /* 원본·작업파일 형식 → 본문의 문서형태 칸 (진우 님 창에서 살린 것, 팀장님 2026-12-01). */
  const setFormatCell = (field: FormatField, formats: readonly string[]) => {
    editor.current?.querySelectorAll<HTMLElement>(`[data-neotms-field="${field}"]`).forEach((el) => {
      el.textContent = formatsText(lang, formats)
    })
  }
  useEffect(() => setFormatCell('originalFormats', originalFormats), [originalFormats]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setFormatCell('workspaceFormats', workspaceFormats), [workspaceFormats]) // eslint-disable-line react-hooks/exhaustive-deps

  const fileInput = useRef<HTMLInputElement>(null)
  const pending = sendMail.isPending || upload.isPending

  const onPickFiles = async (files: File[]) => {
    if (files.length === 0) return
    setUploadError(null)
    for (const file of files) {
      try {
        const done = await upload.mutateAsync({
          input: { poId: first.id, fileName: file.name, contentType: file.type || 'application/octet-stream', sizeBytes: file.size },
          file,
        })
        setAttached((prev) => [...prev, { token: done.token, fileName: done.fileName }])
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : `${file.name} 을(를) 올리지 못했습니다.`)
        break
      }
    }
  }

  const badChips = [...to, ...cc, ...bcc].some((c) => !c.valid)
  const canSend =
    ready &&
    !pending &&
    !badChips &&
    to.length > 0 &&
    subject.trim().length > 0 &&
    (useStored || (hiworksId.trim().length > 0 && hiworksPassword.length > 0))

  /**
   * [보내기] → 메일 미리보기 (팀장님 2026-12-10: 메일은 반드시 미리보기를 거쳐 보낸다).
   * 미리보기에서 고친 본문은 [‹ 돌아가기] 때 이 창 편집기로 돌아온다(형태 칸 표시는 양식의 표시를 다시 붙인다).
   */
  const [review, setReview] = useState<{ subject: string; html: string } | null>(null)
  const openReview = () => {
    if (!canSend || !editor.current) return
    setReview({ subject: subject.trim(), html: cleanForSend(editor.current.innerHTML) })
  }

  const onSubmit = async (draft: { subject: string; html: string }) => {
    if (!canSend) return
    const sent = await sendMail.mutateAsync({
      poId: first.id,
      input: {
        poIds: pos.map((p) => p.id),
        subject: draft.subject.trim(),
        /*
         * 인용문은 **본문 뒤에** 붙는다 — 답장이 읽히는 순서다: 지금 하는 말, 그다음에 그것이
         * 답하는 말. 서버가 감싼 HTML 이므로 여기서 다시 손대지 않는다.
         */
        html: draft.html + (quoted?.quotedHtml ?? ''),
        recipients: to.map((c) => c.email),
        cc: cc.map((c) => c.email),
        bcc: bcc.map((c) => c.email),
        attachments: attached.map((a) => a.token),
        hiworksId: useStored ? undefined : hiworksId.trim(),
        hiworksPassword: useStored ? undefined : hiworksPassword,
      },
    })
    /*
     * "보냈습니다" 가 아니라 "요청했습니다" 다. 서버는 202 를 주고, 실제 발송은 큐에 올라간
     * 작업이 한다 — 첨부를 하이웍스로 올리는 데 몇 분이 걸릴 수 있기 때문이다. 결과는 알림으로
     * 온다(`mail_sent` / `mail_failed`).
     *
     * 이 문구가 중요한 이유는, 여기서 "보냈습니다" 라고 하면 담당자는 번역가가 이미 메일을
     * 받았다고 믿고 다음 일로 넘어간다. 실제로 실패했다면 그 사실을 알림에서 보게 되는데,
     * 그때는 이미 다른 판단을 내린 뒤다.
     */
    onSent(
      `${sent.recipient} 로 의뢰메일 발송을 요청했습니다 (${sent.poCodes.join(', ')}).` +
        (sent.attachments > 0 ? ` 첨부 ${String(sent.attachments)}건.` : '') +
        ' 발송 결과는 알림으로 알려 드립니다.',
    )
    onClose()
  }

  /** 형태 체크박스 — '기타' 는 빼고 2열 (팀장님 2026-12-02, 공간 효율). */
  const formatChecks = <T extends string>(id: string, list: readonly T[], value: T[], set: (next: T[]) => void) => (
    <div className={`${ui.checkGrid} ${ui.checkGrid2}`} id={id}>
      {list.filter((format) => format !== 'OTHERS').map((format) => (
        <label className={ui.check} key={format}>
          <input type="checkbox" checked={value.includes(format)} onChange={() => set(toggle(value, format))} disabled={pending} />
          <span className={ui.checkText}>
            <span className={ui.checkLabel}>{PO_FORMAT_LABELS[format] ?? format}</span>
          </span>
        </label>
      ))}
    </div>
  )

  return (
    <Modal
      title={`의뢰메일 — ${pos.map((p) => p.poCode).join(', ')}`}
      onClose={onClose}
      isDirty={!pending && (edited || attached.length > 0)}
      width={880}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose} disabled={pending}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={openReview} disabled={!canSend} title="보낼 메일을 확인한 뒤 발송합니다">
            {sendMail.isPending ? '보내는 중…' : '메일 미리보기 ›'}
          </button>
        </>
      }
    >
      <ErrorNotice error={sendMail.error ?? signature.error} />
      {uploadError ? <ErrorNotice error={new Error(uploadError)} /> : null}

      <div className={ui.formGrid}>
        <div className={ui.fieldWide}>
          <span className={ui.label}>메일 언어</span>
          <span className={ui.jobTabs} role="group" aria-label="메일 언어">
            {(['ko', 'en'] as const).map((k) => (
              <button
                key={k}
                type="button"
                className={`${ui.jobTab} ${lang === k ? ui.jobTabOn : ''}`}
                aria-pressed={lang === k}
                onClick={() => setLang(k)}
                disabled={pending}
              >
                {k === 'ko' ? '국문' : '영문'}
              </button>
            ))}
          </span>
          <span className={ui.hint}>언어를 바꾸면 제목·본문을 그 언어 양식으로 다시 채웁니다 (고친 내용은 사라집니다).</span>
        </div>

        <div className={ui.fieldWide}>
          <label className={`${ui.label} ${ui.required}`} htmlFor="po-mail-to">
            받는 사람
          </label>
          <EmailChips id="po-mail-to" value={to} onChange={setTo} disabled={pending} placeholder="이름 <주소> 또는 주소 — 쉼표·Enter 로 구분" />
        </div>
        <div className={ui.fieldWide}>
          <label className={ui.label} htmlFor="po-mail-cc">
            참조
          </label>
          <EmailChips id="po-mail-cc" value={cc} onChange={setCc} disabled={pending} placeholder="이름 <주소> 또는 주소 — 쉼표·Enter 로 구분" />
          <CcFavorites value={cc} onChange={setCc} disabled={pending} />
        </div>
        <div className={ui.fieldWide}>
          <label className={ui.label} htmlFor="po-mail-bcc">
            숨은 참조
          </label>
          {/* 숨은 참조도 안내문·즐겨찾기 (팀장님 2026-12-02) — 즐겨찾기 목록은 참조와 같은 것(prefs.view.ccFav). */}
          <EmailChips id="po-mail-bcc" value={bcc} onChange={setBcc} disabled={pending} placeholder="이름 <주소> 또는 주소 — 쉼표·Enter 로 구분" />
          <CcFavorites value={bcc} onChange={setBcc} disabled={pending} />
        </div>

        <div className={ui.field}>
          <span className={ui.label}>원본 문서 형태</span>
          {formatChecks('po-mail-orig', PO_ORIGINAL_FORMATS, originalFormats, setOriginalFormats)}
        </div>
        <div className={ui.field}>
          <span className={ui.label}>작업파일 형태</span>
          {formatChecks('po-mail-work', PO_WORKSPACE_FORMATS, workspaceFormats, setWorkspaceFormats)}
          <span className={ui.hint}>고르면 메일의 문서형태 칸에 바로 들어갑니다. 비우면 '-'.</span>
        </div>

        <div className={ui.fieldWide}>
          <label className={ui.label} htmlFor="po-mail-files">
            첨부파일
          </label>
          <div className={ui.inputRow}>
            <input
              id="po-mail-files"
              className={ui.input}
              value={attached.length === 0 ? '' : attached.length === 1 ? attached[0]!.fileName : `${attached[0]!.fileName} 외 ${String(attached.length - 1)}건`}
              placeholder="선택된 파일 없음"
              readOnly
            />
            <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => fileInput.current?.click()} disabled={pending}>
              파일 선택
            </button>
          </div>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              // 목록을 먼저 복사하고 값을 비운다 — 같은 파일을 다시 고를 수 있게.
              const picked = Array.from(e.target.files ?? [])
              e.target.value = ''
              void onPickFiles(picked)
            }}
            disabled={pending}
          />
          <span className={ui.hint}>
            고르는 즉시 올라갑니다. 한 개당 최대 1.5GB, 최대 10개. 메일 본문의 표 아래에 다운로드 링크로 들어가며, <b>Hiworks 정책에 따라 대용량 파일은 최대 14일까지만 최대 500회 다운로드 받을 수 있습니다.</b>
          </span>
          {attached.length > 0 ? (
            <ul className={ui.badgeList}>
              {attached.map((file) => (
                <li key={file.token}>
                  <span className={ui.badge}>{file.fileName}</span>
                  <button type="button" className={ui.btnLink} onClick={() => setAttached((prev) => prev.filter((f) => f.token !== file.token))} disabled={pending}>
                    빼기
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {upload.isPending ? <span className={ui.hint}>올리는 중…</span> : null}
        </div>

        <div className={ui.fieldWide}>
          {/*
           * 스레드로 답장. **저장된 계정이 있을 때만 보인다**(`useStored`) — 메일함은 저장된
           * 계정으로 읽고 발송은 입력한 계정으로 나가면, 받는 사람은 모르는 사람이 보낸, 자기
           * 메일을 인용한 답장을 받는다.
           */}
          {useStored ? (
            <div className={ui.fieldWide}>
              <div className={ui.filterNote}>
                {quoted ? (
                  <>
                    답장 대상: <strong>{quoted.subject}</strong>
                    <button
                      type="button"
                      className={ui.btnLink}
                      onClick={() => setQuoted(null)}
                      disabled={pending}
                    >
                      해제
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className={ui.btnLink}
                    onClick={() => setPicking(true)}
                    disabled={pending}
                  >
                    답장으로 전송
                  </button>
                )}
              </div>
            </div>
          ) : null}

          {picking ? (
            <ReplyThreadPicker
              onClose={() => setPicking(false)}
              onPick={(reply) => {
                /*
                 * 받는 사람은 **합친다**(지우지 않는다). 이 메일은 이미 PO 의 번역가에게 가도록
                 * 채워져 있고, 스레드를 고른 것은 "여기에 더해서" 라는 뜻이다. 중복은 주소로
                 * 지운다 — 같은 사람이 `이름 <주소>` 와 주소로 두 번 들어가면 두 번 받는다.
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
                setSubject(reply.replySubject)
                /* 제목을 바꿨으므로, 언어를 다시 고를 때 제목이 되돌아가지 않도록 '고쳤음' 으로 둔다. */
                setEdited(true)
                setQuoted({ subject: reply.subject, quotedHtml: reply.quotedHtml })
              }}
            />
          ) : null}

          <label className={`${ui.label} ${ui.required}`} htmlFor="po-mail-subject">
            제목
          </label>
          <input id="po-mail-subject" className={ui.input} value={subject} onChange={(e) => setSubject(e.target.value)} disabled={pending} />
        </div>
        <div className={ui.fieldWide}>
          <span className={ui.label}>본문</span>
          {ready ? null : <span className={ui.hint}>내 정보(서명)를 불러오는 중…</span>}
          <div
            ref={editor}
            className={ui.mailEditor}
            contentEditable={!pending}
            suppressContentEditableWarning
            onInput={() => setEdited(true)}
            aria-label="메일 본문"
          />
          {sender && !sender.nameEng && lang === 'en' ? (
            <span className={ui.hint}>영문 서명에 쓸 영문 이름이 없어 국문 이름이 들어갔습니다 — 내 정보에서 영문 이름을 넣어 주세요.</span>
          ) : null}
        </div>

        {useStored ? (
          <div className={ui.fieldWide}>
            <StoredAccount id="po-mail-stored" hint={credential.data?.hiworksIdHint} onManual={() => setManual(true)} disabled={pending} />
          </div>
        ) : (
          <>
            <div className={ui.field}>
              <label className={`${ui.label} ${ui.required}`} htmlFor="po-mail-id">
                하이웍스 ID
              </label>
              <input id="po-mail-id" className={ui.input} value={hiworksId} onChange={(e) => setHiworksId(e.target.value)} autoComplete="username" disabled={pending} />
            </div>
            <div className={ui.field}>
              <label className={`${ui.label} ${ui.required}`} htmlFor="po-mail-pw">
                하이웍스 비밀번호
              </label>
              <input
                id="po-mail-pw"
                className={ui.input}
                type="password"
                value={hiworksPassword}
                onChange={(e) => setHiworksPassword(e.target.value)}
                autoComplete="current-password"
                disabled={pending}
              />
            </div>
            {hasStoredCredential ? (
              <div className={ui.fieldWide}>
                <div className={ui.filterNote}>
                  <button
                    type="button"
                    className={ui.btnLink}
                    onClick={() => {
                      setManual(false)
                      setHiworksId('')
                      setHiworksPassword('')
                    }}
                    disabled={pending}
                  >
                    저장된 계정 사용
                  </button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>

      <InfoNotice>
        메일은 <strong>본인의 하이웍스 계정</strong>에서 발송되며 보낸메일함에도 저장됩니다.
        {useStored ? ' 내 정보에 저장한 계정으로 보냅니다.' : ''}
      </InfoNotice>
      {review ? (
        <MailPreviewModal
          subject={review.subject}
          html={review.html}
          to={to.map((c) => c.email)}
          cc={cc.map((c) => c.email)}
          bcc={bcc.map((c) => c.email)}
          attachments={attached.map((a) => a.fileName)}
          tailHtml={quoted?.quotedHtml}
          sendLabel="발송"
          canSend={canSend}
          pending={sendMail.isPending}
          onClose={() => setReview(null)}
          onBack={(m) => {
            // 미리보기에서 본문을 고쳤을 때만 이 창 편집기에 되돌려 넣는다.
            if (m.html !== review.html && editor.current) {
              editor.current.innerHTML = m.html
              setEdited(true)
            }
            if (m.subject !== review.subject) setSubject(m.subject)
            setReview(null)
          }}
          onSend={(m) => {
            void onSubmit(m).finally(() => setReview(null))
          }}
        />
      ) : null}
    </Modal>
  )
}
