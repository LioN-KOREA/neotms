import { useRef, useState } from 'react'
import { useQuote, useSaveQuote } from '@/apis/quote.api'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Icon } from '@/shared/ui/Icon'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { savePdfFromElement } from '../payment/print/exportPdf'
import css from './quote.module.css'
import { QuoteDocView } from './QuoteDocView'
import type { CustomerContact, JobRow } from '@/apis/neotms.types'
import { changedJobs, contactQuoteFields, normalizeDoc, quoteFileBase, quoteTitle, quoteTotals, type QuoteDoc } from './quoteModel'

/**
 * 견적서 편집 창 (팀장님 2026-12-01).
 *
 *   작성 중: 칸을 고치고 [저장] 또는 [확정]. 확정하면 잠기고 [수정] [⤓ PDF] [⤓ XLSX] 가 나온다.
 *   확정  : [수정] 을 누르면 다시 고칠 수 있다 (저장하면 '작성 중' 으로 돌아간다).
 * 새 견적서(`seed`)는 처음 [저장]·[확정] 할 때 프로젝트에 남는다.
 */
export function QuoteModal(props: {
  projectId: string
  quoteId: string | null
  seed?: QuoteDoc
  /** 프로젝트의 작업 — 저장된 견적서의 작업이 바뀌었는지 본다. `jobsComplete`: 다 불러왔는가. */
  jobs: readonly JobRow[]
  jobsComplete: boolean
  /** 프로젝트 고객사의 담당자 — [담당자 불러오기] 로 고객 칸을 채운다 (팀장님 2026-12-02). */
  contacts: readonly CustomerContact[]
  /** [새 견적서 만들기] — 같은 작업을 고른 채 고르기 창으로. */
  onRegenerate: (jobIds: string[]) => void
  onClose: () => void
  onNotice: (message: string) => void
}) {
  const loaded = useQuote(props.quoteId)
  if (props.quoteId && !loaded.data) {
    return (
      <Modal title="견적서" onClose={props.onClose} width={420}>
        {loaded.error ? <ErrorNotice error={loaded.error} sticky /> : <p>견적서를 불러오는 중…</p>}
      </Modal>
    )
  }
  const doc = loaded.data ? normalizeDoc(loaded.data.doc) : props.seed
  if (!doc) return null
  return (
    <QuoteEditor
      key={loaded.data?.id ?? 'new'}
      projectId={props.projectId}
      id={loaded.data?.id ?? null}
      initial={doc}
      confirmed={loaded.data?.confirmed ?? false}
      changed={loaded.data ? changedJobs(doc, props.jobs, props.jobsComplete) : []}
      contacts={props.contacts}
      onRegenerate={() => props.onRegenerate(doc.jobIds)}
      onClose={props.onClose}
      onNotice={props.onNotice}
    />
  )
}

function QuoteEditor(props: {
  projectId: string
  id: string | null
  initial: QuoteDoc
  confirmed: boolean
  changed: string[]
  contacts: readonly CustomerContact[]
  onRegenerate: () => void
  onClose: () => void
  onNotice: (message: string) => void
}) {
  const save = useSaveQuote()
  const [id, setId] = useState(props.id)
  const [doc, setDoc] = useState(props.initial)
  const [confirmed, setConfirmed] = useState(props.confirmed)
  const [dirty, setDirty] = useState(props.id === null)
  const [busy, setBusy] = useState<'pdf' | 'xlsx' | null>(null)
  const [error, setError] = useState<unknown>(null)
  const page = useRef<HTMLDivElement>(null)

  const change = (next: QuoteDoc) => {
    setDoc(next)
    setDirty(true)
  }

  const persist = async (nextConfirmed: boolean) => {
    setError(null)
    try {
      const row = await save.mutateAsync({
        id,
        projectId: props.projectId,
        input: { title: quoteTitle(doc), doc, total: String(quoteTotals(doc).total), confirmed: nextConfirmed },
      })
      setId(row.id)
      setConfirmed(row.confirmed)
      setDirty(false)
      props.onNotice(nextConfirmed ? '견적서를 확정했습니다. PDF·XLSX 로 내려받을 수 있습니다.' : '견적서를 저장했습니다.')
    } catch (e) {
      setError(e)
    }
  }

  const download = async (kind: 'pdf' | 'xlsx') => {
    setBusy(kind)
    setError(null)
    try {
      const base = quoteFileBase(doc)
      if (kind === 'pdf') {
        if (!page.current) return
        await savePdfFromElement(page.current, `${base}.pdf`)
      } else {
        const { buildQuoteXlsx, downloadBlob } = await import('./quoteXlsx')
        downloadBlob(await buildQuoteXlsx(doc), `${base}.xlsx`)
      }
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }

  const editing = !confirmed
  return (
    <Modal
      title={`견적서${confirmed ? ' — 확정' : id ? ' — 작성 중' : ' — 새로 만들기'}`}
      onClose={props.onClose}
      width={860}
      isDirty={dirty}
      footer={
        editing ? (
          <>
            <button type="button" className={ui.btn} onClick={props.onClose}>
              닫기
            </button>
            <button type="button" className={ui.btn} disabled={save.isPending} onClick={() => void persist(false)}>
              저장
            </button>
            <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={save.isPending || doc.lines.length === 0} onClick={() => void persist(true)}>
              확정
            </button>
          </>
        ) : (
          <>
            <button type="button" className={ui.btn} onClick={props.onClose}>
              닫기
            </button>
            <button type="button" className={ui.btn} onClick={() => setConfirmed(false)} title="다시 고칩니다 — 저장하면 '작성 중' 으로 돌아갑니다">
              수정
            </button>
            <button type="button" className={ui.btn} disabled={busy !== null} onClick={() => void download('pdf')}>
              <Icon name="download" size={14} /> {busy === 'pdf' ? 'PDF 만드는 중…' : 'PDF'}
            </button>
            <button type="button" className={ui.btn} disabled={busy !== null} onClick={() => void download('xlsx')}>
              <Icon name="download" size={14} /> {busy === 'xlsx' ? 'XLSX 만드는 중…' : 'XLSX'}
            </button>
          </>
        )
      }
    >
      {error ? <ErrorNotice error={error} /> : null}
      {props.changed.length > 0 ? (
        <div className={css.stale} role="alert">
          <span>
            ⚠ 이 견적서를 만든 뒤 작업이 업데이트되었습니다 ({props.changed.join(', ')}). 견적서를 다시 만들어 주세요.
          </span>
          <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={props.onRegenerate}>
            새 견적서 만들기
          </button>
        </div>
      ) : null}
      {editing && props.contacts.length > 0 ? (
        <div className={css.contactPick}>
          <label htmlFor="quote-contact">담당자 불러오기</label>
          <select
            id="quote-contact"
            className={ui.select}
            value=""
            onChange={(e) => {
              const c = props.contacts.find((x) => x.id === e.target.value)
              if (c) change({ ...doc, ...contactQuoteFields(c) })
            }}
          >
            <option value="">고객사 담당자를 고르면 고객 이름·연락처·이메일이 채워집니다</option>
            {props.contacts.map((c) => (
              <option key={c.id ?? ''} value={c.id ?? ''}>
                {[c.name, c.position, c.dept].filter(Boolean).join(' · ')}
                {c.email ? ` <${c.email}>` : ''}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {editing ? (
        <p className={css.hint}>
          파란 칸을 눌러 고치세요. 금액·합계·절사·공급가액·부가세·총합계는 자동 계산되며, 직접 적으면 그 값을 씁니다(노란 칸, ↺ 로 자동). 서비스 항목·언어·마감일은 윗줄과 같으면 칸이 합쳐집니다.
        </p>
      ) : null}
      <div className={css.scroll}>
        <div ref={page}>
          <QuoteDocView doc={doc} editing={editing} onChange={change} />
        </div>
      </div>
    </Modal>
  )
}
