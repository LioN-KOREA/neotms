import { useEffect, useRef, useState, type CSSProperties, type DragEvent } from 'react'
import { lingTitle, previewApprovalDocument, submitApprovalDocument, type ApprovalPreview, type ApprovalTexts, type LingApprovalFacts } from '@/apis/approvalDocument.api'
import { useHiworksCredential } from '@/apis/queries/neotms.query'
import { ErrorNotice, InfoNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { ApprovalLinePicker, type ChosenApprover } from './ApprovalLinePicker'
import {
  MAX_DOCUMENT_FILES,
  MAX_DOCUMENT_FILE_BYTES,
  useDocumentUploads,
  type DocumentFile,
} from './documentUploads'

/**
 * 품의 기안 — 품의서(지출/예산) (팀장님 2026-12-14). IMC·MICE 프로젝트 상세의 PO [품의](한 건)와
 * [품의 기안](여러 건)이 연다.
 *
 * 흐름: 품의 창(제목·결재선) → [미리보기 ›] → 미리보기(문서 모양 그대로, 글 칸은 고칠 수 있음) → [제출].
 * 바로 올리는 단추는 없다. 금액(지출금액·예산 현황)은 서버가 PO 와 작업에서 읽은 값이라 고칠 수 없고,
 * 제출 때도 서버가 다시 읽는다 — 화면이 보내는 것은 글뿐이다.
 *
 * 언어 및 통번역 PO 한 건이면(팀장님 2026-12-14) 하이웍스 '품의서'(1431) 모양 — 제목은
 * '{고객사명} {품의 항목} 비용 지급 요청 건 ({작업자명})' 로 자동, 품의 항목(기본 '공증')·요청 배경·첨부서류만 고친다.
 */
export function PoApprovalModal({
  poIds,
  onClose,
  onDone,
}: {
  poIds: string[]
  onClose: () => void
  /** marked = 지출상세내역 품의 진행 칸에 '완료' 가 적힌 PO id. */
  onDone: (message: string, marked: string[]) => void
}) {
  const credential = useHiworksCredential()
  const hasStored = (credential.data?.registered ?? false) && (credential.data?.vaultConfigured ?? false)
  const [data, setData] = useState<ApprovalPreview | null>(null)
  const [title, setTitle] = useState('')
  const [texts, setTexts] = useState<ApprovalTexts | null>(null)
  const [chosen, setChosen] = useState<ChosenApprover[]>([])
  /* 올라간 첨부파일. 창이 들고 있는 것은 토큰뿐이고, 붙임 목록 글(`texts.attachments`) 과는 다른 것이다. */
  const [attachedFiles, setAttachedFiles] = useState<DocumentFile[]>([])
  const [step, setStep] = useState<'form' | 'preview'>('form')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const idsKey = poIds.join(',')
  useEffect(() => {
    let live = true
    previewApprovalDocument(idsKey.split(','))
      .then((res) => {
        if (!live) return
        setData(res)
        setTitle(res.title)
        setTexts(res.texts)
      })
      .catch((err: unknown) => {
        if (live) setError(err)
      })
    return () => {
      live = false
    }
  }, [idsKey])

  const ling = data?.ling ?? null
  /** 언어 품의서는 제목을 품의 항목으로 만든다 (서버도 같은 규칙으로 다시 만든다). */
  const docTitle = ling ? lingTitle(ling, texts?.subject ?? '') : title
  const ready = !!data && !!texts && docTitle.trim().length > 0 && chosen.length > 0 && hasStored
  const why = !hasStored
    ? '내 정보에 Hiworks 계정을 저장해야 합니다'
    : docTitle.trim().length === 0
      ? '품의 제목을 입력해 주세요'
      : chosen.length === 0
        ? '결재선을 한 명 이상 지정해 주세요'
        : undefined

  const submit = async () => {
    if (!ready || !texts || pending) return
    setPending(true)
    setError(null)
    try {
      const posted = await submitApprovalDocument({
        title: docTitle.trim(),
        poIds,
        ...texts,
        attachments: texts.attachments.filter((a) => a.trim().length > 0),
        approvers: chosen.map((c) => ({ userId: c.user.userId, role: c.role })),
        attachmentTokens: attachedFiles.map((f) => f.token),
      })
      onDone(`품의서를 올렸습니다 (문서번호 ${String(posted.documentNo)}) — PO ${String(posted.poCodes.length)}건.`, posted.marked)
      onClose()
    } catch (err) {
      setError(err)
    } finally {
      setPending(false)
    }
  }

  const setRow = (poId: string, patch: Partial<ApprovalTexts['rows'][number]>) =>
    setTexts((t) => (t ? { ...t, rows: t.rows.map((r) => (r.poId === poId ? { ...r, ...patch } : r)) } : t))

  const footer =
    step === 'form' ? (
      <>
        <button type="button" className={ui.btn} onClick={onClose} disabled={pending}>
          취소
        </button>
        <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => setStep('preview')} disabled={!ready} title={why ?? '문서 모양으로 보고 고친 뒤 제출합니다'}>
          미리보기 ›
        </button>
      </>
    ) : (
      <>
        <button type="button" className={ui.btn} onClick={() => setStep('form')} disabled={pending}>
          ‹ 돌아가기
        </button>
        <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void submit()} disabled={!ready || pending} title={why ?? '하이웍스 결재로 올립니다'}>
          {pending ? '올리는 중…' : '제출'}
        </button>
      </>
    )

  return (
    <Modal
      title={
        step === 'form'
          ? ling
            ? '품의 기안 — 품의서 (언어 및 통번역)'
            : `품의 기안 — 품의서(지출/예산) (PO ${String(poIds.length)}건)`
          : '품의 미리보기 — 확인·수정 후 제출'
      }
      onClose={onClose}
      width={step === 'form' ? 820 : 900}
      isDirty={chosen.length > 0 || attachedFiles.length > 0 || (!!data && !ling && title !== data.title) || (!!ling && (texts?.subject !== ling.subject || texts?.background !== ling.background))}
      footer={footer}
    >
      {!hasStored && !credential.isLoading ? (
        <InfoNotice>
          품의를 올리려면 <b>내 정보</b>에 Hiworks 계정을 저장해야 합니다. 결재는 본인 이름으로 올라가므로, 저장하지 않은 계정으로는 올릴 수 없습니다.
        </InfoNotice>
      ) : null}
      <ErrorNotice error={error} />
      {!data || !texts ? (
        error ? null : <p className={ui.placeholder}>품의 내용을 불러오는 중…</p>
      ) : step === 'form' && ling ? (
        <>
          <LingFormSummary
            ling={ling}
            poCode={data.pos[0]?.poCode ?? ''}
            subject={texts.subject ?? ''}
            onSubject={(v) => setTexts((t) => (t ? { ...t, subject: v } : t))}
            title={docTitle}
            disabled={pending}
          />
          <ApprovalLinePicker enabled={hasStored} chosen={chosen} onChange={setChosen} disabled={pending} onError={setError} />
          <AttachmentDrop
            lines={texts.attachments}
            onLines={(next) => setTexts((t) => (t ? { ...t, attachments: next } : t))}
            disabled={pending}
            poId={poIds[0] ?? ''}
            files={attachedFiles}
            onFiles={setAttachedFiles}
          />
        </>
      ) : step === 'preview' && ling ? (
        <LingDocPreview title={docTitle} ling={ling} texts={texts} onTexts={setTexts} approvers={chosen} disabled={pending} />
      ) : step === 'form' ? (
        <>
          <div className={ui.field}>
            <label className={`${ui.label} ${ui.required}`} htmlFor="approval-doc-title">
              품의 제목
            </label>
            <input id="approval-doc-title" className={ui.input} value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} disabled={pending} />
          </div>
          {/* 최소 높이 없이 PO 줄 수만큼만 (팀장님 2026-12-14 — 빈 공간 없애기). */}
          <div className={ui.tableWrap} style={{ minHeight: 0 }}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th>PO코드</th>
                  <th>작업</th>
                  <th>소분류</th>
                  <th>지출내역</th>
                  <th style={{ textAlign: 'right' }}>지출금액(부가세 포함)</th>
                </tr>
              </thead>
              <tbody>
                {data.pos.map((p) => (
                  <tr key={p.poId}>
                    <td>{p.poCode}</td>
                    <td className={ui.cellClamp}>{p.jobName || '-'}</td>
                    <td className={ui.cellClamp}>{p.subtask || '-'}</td>
                    <td className={ui.cellClamp}>{p.name || '-'}</td>
                    <td style={{ textAlign: 'right' }}>{data.numbers.amounts[p.poId] || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={ui.hint}>과업명·사용 목적·거래처·결제방법·첨부파일 글은 [미리보기]에서 고칠 수 있습니다. 금액은 PO·작업에서 읽은 값입니다.</p>
          <ApprovalLinePicker enabled={hasStored} chosen={chosen} onChange={setChosen} disabled={pending} onError={setError} />
          <AttachmentDrop
            lines={texts.attachments}
            onLines={(next) => setTexts((t) => (t ? { ...t, attachments: next } : t))}
            disabled={pending}
            poId={poIds[0] ?? ''}
            files={attachedFiles}
            onFiles={setAttachedFiles}
          />
        </>
      ) : (
        <ApprovalDocPreview
          title={title}
          onTitle={setTitle}
          data={data}
          texts={texts}
          onTexts={setTexts}
          onRow={setRow}
          approvers={chosen}
          disabled={pending}
        />
      )}
    </Modal>
  )
}

const BORDER = '1px solid #000'
const td: CSSProperties = { border: BORDER, padding: 5, verticalAlign: 'middle' }
const head: CSSProperties = { ...td, background: '#ccc', textAlign: 'center' }
const center: CSSProperties = { ...td, textAlign: 'center' }
const field: CSSProperties = { width: '100%', border: '1px dashed #EC9820', background: '#FFF8EC', padding: '2px 4px', font: 'inherit', boxSizing: 'border-box' }

/** 품의서 모양 그대로 — 점선 칸은 고칠 수 있는 글, 나머지(금액·예산 현황)는 고정. */
function ApprovalDocPreview({
  title,
  onTitle,
  data,
  texts,
  onTexts,
  onRow,
  approvers,
  disabled,
}: {
  title: string
  onTitle: (v: string) => void
  data: ApprovalPreview
  texts: ApprovalTexts
  onTexts: (fn: (t: ApprovalTexts | null) => ApprovalTexts | null) => void
  onRow: (poId: string, patch: Partial<ApprovalTexts['rows'][number]>) => void
  approvers: ChosenApprover[]
  disabled: boolean
}) {
  const [y, m, d] = data.today.split('-').map(Number)
  const n = data.numbers
  return (
    <div style={{ fontFamily: '"맑은 고딕", sans-serif', fontSize: 14, lineHeight: 1.6 }}>
      <p className={ui.hint}>
        주황 점선 칸은 고칠 수 있습니다. 금액·예산 현황은 서버가 PO·작업에서 다시 읽어 넣습니다. 결재선: {approvers.map((a) => a.user.userName).join(' → ')}
      </p>
      <table style={{ borderCollapse: 'collapse', width: '100%' }}>
        <colgroup>
          <col style={{ width: 81 }} />
          <col />
        </colgroup>
        <tbody>
          <tr>
            <td style={{ ...td, textAlign: 'center', fontWeight: 700 }}>제&nbsp;&nbsp;목</td>
            <td style={td}>
              <input style={field} value={title} maxLength={150} onChange={(e) => onTitle(e.target.value)} disabled={disabled} aria-label="제목" />
            </td>
          </tr>
          <tr>
            <td style={{ ...td, textAlign: 'center', fontWeight: 700 }}>일&nbsp;&nbsp;자</td>
            <td style={center}>{y && m && d ? `${String(y)}년 ${String(m)}월 ${String(d)}일` : ''}</td>
          </tr>
          <tr>
            <td style={{ ...td, textAlign: 'center', fontWeight: 700 }}>
              품의
              <br />
              내용
            </td>
            <td style={td}>
              <b>1. 품의 요청 내역</b>
              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                &nbsp;- 과업명 :
                <input style={{ ...field, flex: 1 }} value={texts.task} maxLength={300} onChange={(e) => onTexts((t) => (t ? { ...t, task: e.target.value } : t))} disabled={disabled} aria-label="과업명" />
              </div>
              <div style={{ display: 'flex', gap: 4, alignItems: 'center', marginBottom: 4 }}>
                &nbsp;- 사용 목적 :
                <input style={{ ...field, flex: 1 }} value={texts.purpose} maxLength={300} onChange={(e) => onTexts((t) => (t ? { ...t, purpose: e.target.value } : t))} disabled={disabled} aria-label="사용 목적" />
              </div>
              <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                <colgroup>
                  <col style={{ width: '25%' }} />
                  <col style={{ width: '25%' }} />
                  <col style={{ width: '18%' }} />
                  <col style={{ width: '32%' }} />
                </colgroup>
                <tbody>
                  <tr>
                    <td style={head}>날짜(지급일)</td>
                    <td style={head}>거래처 명</td>
                    <td style={head}>금액</td>
                    <td style={head}>결제방법</td>
                  </tr>
                  {texts.rows.map((r) => (
                    <tr key={r.poId}>
                      <td style={center}>
                        <input style={{ ...field, textAlign: 'center' }} value={r.date} maxLength={40} onChange={(e) => onRow(r.poId, { date: e.target.value })} disabled={disabled} aria-label="날짜" />
                      </td>
                      <td style={center}>
                        <input style={{ ...field, textAlign: 'center' }} value={r.vendor} maxLength={200} onChange={(e) => onRow(r.poId, { vendor: e.target.value })} disabled={disabled} aria-label="거래처 명" />
                      </td>
                      <td style={center}>{n.amounts[r.poId] ?? ''}</td>
                      <td style={center}>
                        <input style={{ ...field, textAlign: 'center' }} value={r.pay} maxLength={100} onChange={(e) => onRow(r.poId, { pay: e.target.value })} disabled={disabled} aria-label="결제방법" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {/* 비고 (팀장님 2026-12-14): 굵은 '비고' 다음 줄부터 글. 비워 두면 문서에는 '비고' 제목까지 빠진다. */}
              <div style={{ marginTop: 8, opacity: (texts.remark ?? '').trim() ? 1 : 0.6 }}>
                <b>비고</b>
                {(texts.remark ?? '').trim() ? null : <span className={ui.hint}> (비워 두면 문서에서 빠집니다)</span>}
              </div>
              <textarea
                style={{ ...field, display: 'block', minHeight: 48, resize: 'vertical' }}
                value={texts.remark ?? ''}
                maxLength={2000}
                placeholder="비고를 적으면 문서에 넣습니다 (여러 줄 가능)"
                onChange={(e) => onTexts((t) => (t ? { ...t, remark: e.target.value } : t))}
                disabled={disabled}
                aria-label="비고"
              />
              <br />
              <b>2. 예산 현황</b>
              <table style={{ borderCollapse: 'collapse', width: '100%' }}>
                <colgroup>
                  <col style={{ width: '18%' }} />
                  <col style={{ width: '35%' }} />
                  <col style={{ width: '47%' }} />
                </colgroup>
                <tbody>
                  <tr>
                    <td style={head}>항목</td>
                    <td style={head}>금액</td>
                    <td style={head}>비고</td>
                  </tr>
                  {(
                    [
                      ['총 예산', n.budget],
                      ['사용 금액', n.used],
                      ['누적 사용 금액', n.cumulative],
                      ['잔여 금액', n.remain],
                    ] as const
                  ).map(([label, value]) => (
                    <tr key={label}>
                      <td style={center}>{label}</td>
                      <td style={center}>{value}</td>
                      <td style={center}>VAT 별도</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <br />
              <b>3. 첨부파일</b>
              <textarea
                style={{ ...field, display: 'block', minHeight: 48, resize: 'vertical' }}
                value={texts.attachments.join('\n')}
                onChange={(e) => onTexts((t) => (t ? { ...t, attachments: e.target.value.split('\n') } : t))}
                disabled={disabled}
                aria-label="첨부파일 (한 줄에 하나)"
                title="한 줄에 하나 — 문서에는 '- ' 를 붙여 넣습니다"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

/** "2026-11-10" → "2026년 11월 10일" */
const koreanDay = (ymd: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd)
  return m ? `${m[1]}년 ${String(Number(m[2]))}월 ${String(Number(m[3]))}일` : ''
}

/** 언어 품의서 — 품의 창 위쪽: PO 요약과 품의 항목(제목에 들어감). */
function LingFormSummary({
  ling,
  poCode,
  subject,
  onSubject,
  title,
  disabled,
}: {
  ling: LingApprovalFacts
  poCode: string
  subject: string
  onSubject: (v: string) => void
  title: string
  disabled: boolean
}) {
  return (
    <>
      <div className={ui.tableWrap} style={{ minHeight: 0 }}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th>PO코드</th>
              <th>프로젝트 코드</th>
              <th>고객사</th>
              <th>작업자</th>
              <th>납기일</th>
              <th style={{ textAlign: 'right' }}>지급 비용(VAT 포함)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{poCode}</td>
              <td>{ling.projectCode || '-'}</td>
              <td className={ui.cellClamp}>{ling.customerName || '-'}</td>
              <td className={ui.cellClamp}>{ling.worker || '-'}</td>
              <td>{koreanDay(ling.due) || '-'}</td>
              <td style={{ textAlign: 'right' }}>{ling.amount}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className={ui.field} style={{ marginTop: 10 }}>
        <label className={ui.label} htmlFor="ling-approval-subject">
          품의 항목 <span className={ui.hint}>(제목에 들어갑니다)</span>
        </label>
        <input id="ling-approval-subject" className={ui.input} value={subject} maxLength={100} onChange={(e) => onSubject(e.target.value)} disabled={disabled} />
      </div>
      <p className={ui.hint}>
        제목: <b>{title}</b> — 요청 배경·첨부서류 글은 [미리보기]에서 고칠 수 있습니다. 지급 비용은 PO 합계에 부가세 10% 를 더한 값입니다.
      </p>
    </>
  )
}

/** 언어 품의서 모양 그대로 (하이웍스 '품의서' 1431) — 점선 칸만 고친다. */
function LingDocPreview({
  title,
  ling,
  texts,
  onTexts,
  approvers,
  disabled,
}: {
  title: string
  ling: LingApprovalFacts
  texts: ApprovalTexts
  onTexts: (fn: (t: ApprovalTexts | null) => ApprovalTexts | null) => void
  approvers: ChosenApprover[]
  disabled: boolean
}) {
  const due = koreanDay(ling.due)
  const headCell: CSSProperties = { ...td, background: '#f2f2f2', textAlign: 'center', fontWeight: 700 }
  return (
    <div style={{ fontFamily: '"맑은 고딕", sans-serif', fontSize: 14, lineHeight: 1.6 }}>
      <p className={ui.hint}>주황 점선 칸은 고칠 수 있습니다. 작업자·납기일·프로젝트 코드·지급 비용은 서버가 PO 에서 다시 읽어 넣습니다. 결재선: {approvers.map((a) => a.user.userName).join(' → ')}</p>
      <table style={{ borderCollapse: 'collapse', width: '100%' }}>
        <colgroup>
          <col style={{ width: 90 }} />
          <col />
        </colgroup>
        <tbody>
          <tr>
            <td style={headCell}>제&nbsp;&nbsp;목</td>
            <td style={{ ...center, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, flexWrap: 'wrap' }}>
              {ling.customerName}
              <input
                style={{ ...field, width: 120, textAlign: 'center' }}
                value={texts.subject ?? ''}
                maxLength={100}
                onChange={(e) => onTexts((t) => (t ? { ...t, subject: e.target.value } : t))}
                disabled={disabled}
                aria-label="품의 항목"
              />
              비용 지급 요청 건{ling.worker ? ` (${ling.worker})` : ''}
            </td>
          </tr>
          <tr>
            <td style={headCell}>일&nbsp;&nbsp;자</td>
            <td style={center}>{due}</td>
          </tr>
          <tr>
            <td style={headCell}>품의 내용</td>
            <td style={{ ...td, verticalAlign: 'top' }}>
              <br />
              1. 품의 요청 배경
              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                - {due}
                <input
                  style={{ ...field, flex: 1 }}
                  value={texts.background ?? ''}
                  maxLength={300}
                  onChange={(e) => onTexts((t) => (t ? { ...t, background: e.target.value } : t))}
                  disabled={disabled}
                  aria-label="품의 요청 배경"
                />
                진행
              </div>
              <div>- 프로젝트 코드: {ling.projectCode}</div>
              <br />
              2. 지급 요청 비용
              <div>- 지급 대상: {ling.worker}</div>
              <div>- 지급 비용: {ling.amount} (VAT 포함)</div>
              <br />
              3. 첨부서류
              <textarea
                style={{ ...field, display: 'block', minHeight: 48, resize: 'vertical' }}
                value={texts.attachments.join('\n')}
                onChange={(e) => onTexts((t) => (t ? { ...t, attachments: e.target.value.split('\n') } : t))}
                disabled={disabled}
                aria-label="첨부서류 (한 줄에 하나)"
                title="한 줄에 하나 — 문서에는 '- ' 를 붙여 넣습니다"
              />
            </td>
          </tr>
          <tr>
            <td colSpan={2} style={{ ...center, padding: '20px 5px' }}>
              &nbsp;- <b>위와 같이 품의 드리오니 허가하여 주시기 바랍니다. -</b>
            </td>
          </tr>
        </tbody>
      </table>
      <p className={ui.hint} style={{ marginTop: 6 }}>
        올라가는 제목: <b>{title}</b>
      </p>
    </div>
  )
}

/** [품의 기안] 을 PO 를 고르지 않고 눌렀을 때 — IMC·MICE PO 하나 또는 여럿을 고른다. */
export function PoApprovalPickModal({
  pos,
  initial,
  onClose,
  onConfirm,
}: {
  pos: readonly { id: string; poCode: string; jobName: string | null; poSubtask?: string | null; poName?: string | null; poTaxSum?: string | null }[]
  initial: readonly string[]
  onClose: () => void
  onConfirm: (ids: string[]) => void
}) {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => new Set(initial))
  const flip = (id: string) =>
    setIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const picked = pos.filter((p) => ids.has(p.id)).map((p) => p.id)
  const won = (v: string | null | undefined) => {
    const x = Number((v ?? '').trim())
    return (v ?? '').trim() && Number.isFinite(x) ? Math.round(x).toLocaleString('ko-KR') : '-'
  }
  return (
    <Modal
      title="품의 기안 — PO 선택"
      onClose={onClose}
      width={760}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => onConfirm(picked)} disabled={picked.length === 0}>
            확정 ({picked.length}건)
          </button>
        </>
      }
    >
      <p className={ui.hint}>하나 또는 여러 PO 를 고르세요. 여러 개면 제목·과업명은 처음 고른 PO 의 작업 기준에 ' 외' 가 붙고, 예산 현황도 그 작업 기준입니다.</p>
      <div className={ui.tableWrap}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th />
              <th>PO코드</th>
              <th>작업</th>
              <th>소분류</th>
              <th>지출내역</th>
              <th style={{ textAlign: 'right' }}>지출금액</th>
            </tr>
          </thead>
          <tbody>
            {pos.map((po) => (
              <tr key={po.id} onClick={() => flip(po.id)} style={{ cursor: 'pointer' }}>
                <td>
                  <input type="checkbox" checked={ids.has(po.id)} onChange={() => flip(po.id)} onClick={(e) => e.stopPropagation()} aria-label={`${po.poCode} 고르기`} />
                </td>
                <td>{po.poCode}</td>
                <td className={ui.cellClamp}>{po.jobName || '-'}</td>
                <td className={ui.cellClamp}>{po.poSubtask || '-'}</td>
                <td className={ui.cellClamp}>{po.poName || '-'}</td>
                <td style={{ textAlign: 'right' }}>{won(po.poTaxSum)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  )
}

/**
 * 첨부파일 놓는 곳 (팀장님 2026-12-14) — 파일을 끌어다 놓거나 눌러서 고르면 그 이름이 문서 '3. 첨부파일' 아래
 * '- 파일명' 한 줄씩으로 들어간다(이미 있는 이름은 건너뜀). 파일 자체는 올리지 않는다 — 하이웍스 결재 문서에 파일을
 * 붙이는 주소를 아직 몰라서, 이름만 적고 실제 파일은 제출 뒤 하이웍스에서 붙인다(팀장님 '이름만 목록에').
 * 칩의 ✕ 는 그 줄을 지운다. 미리보기의 첨부파일 칸과 같은 목록이다.
 */
/**
 * 첨부파일 — 문서에 찍히는 **붙임 목록 글**과, 결재 문서에 진짜로 달리는 **파일** 둘 다.
 *
 * ## 2026-12-16 이전에는 이름만 받았다
 *
 * 파일을 끌어다 놓으면 이름만 '- 파일명' 으로 문서에 적히고, 안내문이 "실제 파일은 제출한 뒤
 * 하이웍스에서 붙여 주세요" 라고 말했다. 하이웍스 API 에 첨부 기능이 생겼으므로(팀장님
 * 2026-12-16) 이제 같은 자리에서 **올라간다**. 자리를 새로 만들지 않은 이유는, 파일을 끌어다 놓은
 * 사람이 기대하는 일이 원래 이것이기 때문이다 — 두 칸으로 나누면 "이름 칸" 과 "파일 칸" 중 어디에
 * 놓아야 하는지를 매번 생각해야 한다.
 *
 * 글과 파일은 **따로** 들고 있다. 붙임 목록은 미리보기에서 자유롭게 고칠 수 있는 글이고(파일이
 * 없는 줄도 얼마든지 있을 수 있다 — '붙임 1. 별도 송부' 같은), 파일은 토큰으로 식별된다. 파일을
 * 빼면 그 파일이 만든 줄도 같이 빠지지만, 사람이 직접 고쳐 쓴 줄은 건드리지 않는다.
 */
function AttachmentDrop({
  lines,
  onLines,
  disabled,
  poId,
  files,
  onFiles,
}: {
  lines: string[]
  onLines: (next: string[]) => void
  disabled: boolean
  poId: string
  files: DocumentFile[]
  onFiles: (next: DocumentFile[]) => void
}) {
  const [over, setOver] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const filled = lines.filter((l) => l.trim().length > 0)
  const { pick, error, clearError, isPending } = useDocumentUploads({ poId, files, onChange: onFiles })
  const busy = disabled || isPending

  // 창 안 다른 곳에 잘못 놓아도 브라우저가 파일을 열어 작성 중인 내용을 잃지 않게.
  useEffect(() => {
    const stop = (e: globalThis.DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
    }
    window.addEventListener('dragover', stop)
    window.addEventListener('drop', stop)
    return () => {
      window.removeEventListener('dragover', stop)
      window.removeEventListener('drop', stop)
    }
  }, [])

  /*
   * 올리기가 **먼저**, 붙임 줄은 올라간 것만. 줄부터 적고 올리면, 올리기가 실패했을 때 문서에는
   * '- 견적서.pdf' 가 남고 파일은 없는 상태가 된다 — 결재자에게는 첨부가 빠진 것이 아니라 첨부가
   * 있다고 적힌 문서로 보인다.
   */
  const add = async (picked: FileList | File[]) => {
    const added = await pick([...picked])
    if (added.length === 0) return
    const seen = new Set(filled.map((l) => l.trim()))
    const names = added.map((f) => f.fileName.trim()).filter((n) => n && !seen.has(n) && (seen.add(n), true))
    if (names.length > 0) onLines([...filled, ...names])
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    if (!busy && e.dataTransfer.files.length > 0) void add(e.dataTransfer.files)
  }

  return (
    <div className={ui.field} style={{ marginTop: 14 }}>
      <span className={ui.label}>첨부파일</span>
      <div
        onDragOver={(e) => {
          e.preventDefault()
          if (!busy) setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        onClick={() => !busy && picker.current?.click()}
        role="button"
        tabIndex={0}
        aria-label="첨부파일 놓는 곳"
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !busy) {
            e.preventDefault()
            picker.current?.click()
          }
        }}
        style={{
          border: `2px dashed ${over ? '#EC9820' : '#c8c8d8'}`,
          background: over ? '#fff7ec' : '#fafafc',
          borderRadius: 8,
          padding: '14px 16px',
          textAlign: 'center',
          cursor: disabled ? 'default' : 'pointer',
        }}
      >
        <div>
          <b>첨부할 파일을 여기로 끌어다 놓으세요</b> (또는 눌러서 고르기)
        </div>
        <div className={ui.hint}>
          고르는 즉시 올라가고, <b>품의를 올릴 때 하이웍스 결재 문서에 그대로 첨부됩니다.</b> 파일
          이름은 문서 '3. 첨부파일' 아래에 '- 파일명' 으로 한 줄씩 들어갑니다. 한 개당 최대{' '}
          {String(MAX_DOCUMENT_FILE_BYTES / 1024 / 1024)}MB, 최대 {String(MAX_DOCUMENT_FILES)}개.
        </div>
        {isPending ? <div className={ui.hint}>올리는 중…</div> : null}
        <input
          ref={picker}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => {
            if (e.target.files) void add(e.target.files)
            e.target.value = ''
          }}
          disabled={busy}
        />
      </div>
      {error ? <ErrorNotice error={new Error(error)} /> : null}
      {files.length > 0 ? (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }}>
          {files.map((file) => (
            <span key={file.token} className={ui.badge}>
              {file.fileName}
              <button
                type="button"
                className={ui.btnLink}
                style={{ marginLeft: 4 }}
                onClick={(e) => {
                  e.stopPropagation()
                  clearError()
                  onFiles(files.filter((f) => f.token !== file.token))
                  /* 그 파일이 만든 줄도 같이 뺀다. 사람이 고쳐 쓴 줄은 이름이 달라 그대로 남는다. */
                  onLines(filled.filter((l) => l.trim() !== file.fileName.trim()))
                }}
                disabled={busy}
              >
                빼기
              </button>
            </span>
          ))}
        </div>
      ) : null}
      {filled.length > 0 ? (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }}>
          {filled.map((name, i) => (
            <span key={`${name}-${String(i)}`} className={ui.tgPanel} style={{ padding: '2px 8px' }}>
              - {name}{' '}
              <button type="button" className={ui.btnLink} onClick={() => onLines(filled.filter((_, j) => j !== i))} disabled={disabled} title="목록에서 빼기" aria-label={`${name} 빼기`}>
                ✕
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  )
}
