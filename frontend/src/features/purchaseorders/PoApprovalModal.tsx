import { useEffect, useState, type CSSProperties } from 'react'
import { previewApprovalDocument, submitApprovalDocument, type ApprovalPreview, type ApprovalTexts } from '@/apis/approvalDocument.api'
import { useHiworksCredential } from '@/apis/queries/neotms.query'
import { ErrorNotice, InfoNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { ApprovalLinePicker, type ChosenApprover } from './ApprovalLinePicker'

/**
 * 품의 기안 — 품의서(지출/예산) (팀장님 2026-12-14). IMC·MICE 프로젝트 상세의 PO [품의](한 건)와
 * [품의 기안](여러 건)이 연다.
 *
 * 흐름: 품의 창(제목·결재선) → [미리보기 ›] → 미리보기(문서 모양 그대로, 글 칸은 고칠 수 있음) → [제출].
 * 바로 올리는 단추는 없다. 금액(지출금액·예산 현황)은 서버가 PO 와 작업에서 읽은 값이라 고칠 수 없고,
 * 제출 때도 서버가 다시 읽는다 — 화면이 보내는 것은 글뿐이다.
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

  const ready = !!data && !!texts && title.trim().length > 0 && chosen.length > 0 && hasStored
  const why = !hasStored
    ? '내 정보에 Hiworks 계정을 저장해야 합니다'
    : title.trim().length === 0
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
        title: title.trim(),
        poIds,
        ...texts,
        attachments: texts.attachments.filter((a) => a.trim().length > 0),
        approvers: chosen.map((c) => ({ userId: c.user.userId, role: c.role })),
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
      title={step === 'form' ? `품의 기안 — 품의서(지출/예산) (PO ${String(poIds.length)}건)` : '품의 미리보기 — 확인·수정 후 제출'}
      onClose={onClose}
      width={step === 'form' ? 820 : 900}
      isDirty={chosen.length > 0 || (!!data && title !== data.title)}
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
