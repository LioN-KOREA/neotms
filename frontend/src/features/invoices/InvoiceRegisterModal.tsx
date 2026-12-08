/**
 * [+ 인보이스 등록] 창 (팀장님 2026-12-07, db/029).
 *
 *   1. 인보이스 파일을 끌어다 놓거나 골라 넣는다 (PDF·엑셀·그림, 여러 개면 파일마다 한 건).
 *   2. [분석] — 이 컴퓨터에서 글자를 읽고(스캔본은 OCR) PO 번호·금액을 찾는다(invoiceParse.ts) → 서버에서 그 번호의 PO 를 찾는다
 *      → 원본 파일을 올리고 '작성중' 으로 저장 → 아래에 PO 목록(확인·확인요청·제출 버튼)이 나온다.
 *   PO 를 하나도 찾지 못한 파일은 저장하지 않고 이유만 보인다.
 *   분석 뒤 (팀장님 2026-12-08): 왼쪽 원본 보기(80%, 끌어서 옮기기, PO 번호·금액 빨간 상자) | 오른쪽 PO 표.
 *     원본이 가로로 길면 위아래. ‹ › 로 인보이스를 넘기면 그 인보이스의 표가 짙은 보라 테두리 (표를 눌러도 원본이 바뀐다).
 */
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { createInvoiceSubmission, invoiceKeys, matchInvoicePos, uploadInvoiceFile, useInvoiceSubmissions } from '@/apis/invoiceSubmission.api'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { locateBoxes, type BoxTarget } from './invoiceBoxes'
import { ACCEPT, extractInvoiceText, fileKindOf, isLandscape, releaseInvoiceDoc, type ExtractStep } from './invoiceExtract'
import { vendorOf } from './invoiceMail'
import { parseInvoiceLines } from './invoiceParse'
import { InvoiceSubmissionCard } from './InvoiceSubmissionCard'
import { InvoiceViewer, InvoiceWorkspace, type ViewerDoc } from './InvoiceViewer'
import vstyles from './InvoiceViewer.module.css'
import { matchLines } from './invoiceView'

interface Outcome {
  file: string
  /** 저장된 인보이스 id. */
  id?: string
  notes: string[]
  error?: string
  /** 원본 보기 (쪽 그림·상자). */
  doc: ViewerDoc
}

const STEP_TEXT: Record<ExtractStep, string> = { pdf: 'PDF 읽는 중', xlsx: '엑셀 읽는 중', ocr: '스캔본 글자 인식(OCR) 중 — 처음에는 조금 걸립니다' }

export function InvoiceRegisterModal({ me, onClose }: { me: string | undefined; onClose: () => void }) {
  const qc = useQueryClient()
  const mine = useInvoiceSubmissions('mine')
  const [files, setFiles] = useState<File[]>([])
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [outcomes, setOutcomes] = useState<Outcome[]>([])
  const [error, setError] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [index, setIndex] = useState(0)
  const sideRefs = useRef<(HTMLDivElement | null)[]>([])
  // 창을 닫으면 쪽 그림을 놓는다.
  const docsRef = useRef<Outcome[]>([])
  useEffect(() => {
    docsRef.current = outcomes
  }, [outcomes])
  useEffect(() => () => docsRef.current.forEach((o) => releaseInvoiceDoc(o.doc)), [])
  // 넘긴 인보이스의 표가 보이게.
  useEffect(() => {
    sideRefs.current[index]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [index])

  const addFiles = (list: FileList | File[]) => {
    const next = [...list]
    const bad = next.filter((f) => !fileKindOf(f.name))
    setError(bad.length ? `읽을 수 없는 파일은 뺐습니다: ${bad.map((f) => f.name).join(', ')} (PDF·엑셀 xlsx·그림만)` : null)
    setFiles((p) => [...p, ...next.filter((f) => fileKindOf(f.name) && !p.some((q) => q.name === f.name && q.size === f.size))])
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    addFiles(e.dataTransfer.files)
  }

  const analyze = async () => {
    setError(null)
    const results: Outcome[] = []
    for (const file of files) {
      const doc: ViewerDoc = { key: `${file.name}-${String(file.size)}-${String(Date.now())}`, name: file.name, pages: [], boxes: [] }
      try {
        setBusy(`${file.name} — 읽는 중`)
        const text = await extractInvoiceText(file, (s) => setBusy(`${file.name} — ${STEP_TEXT[s]}`))
        doc.pages = text.pages
        const parsed = parseInvoiceLines(text.lines)
        const notes = [...parsed.warnings]
        if (text.ocr) notes.push('스캔본을 OCR 로 읽었습니다 — 번호와 금액을 한 번 더 봐 주세요')
        if (parsed.items.length === 0) {
          results.push({ file: file.name, notes, error: 'PO 번호를 찾지 못했습니다. 파일을 확인해 주세요.', doc })
          continue
        }
        setBusy(`${file.name} — PO 찾는 중`)
        const found = (await matchInvoicePos(parsed.items.map((i) => i.code))).items
        const m = matchLines(parsed.items, found)
        const targets: BoxTarget[] = [
          ...m.lines.map((l) => ({ code: l.item.code, amount: l.item.amount, kind: 'hit' as const })),
          ...m.missing.map((code) => ({ code, amount: null, kind: 'miss' as const })),
          ...m.ambiguous.map((a) => ({ code: a.code, amount: null, kind: 'miss' as const })),
        ]
        doc.boxes = locateBoxes(text.tokens, targets)
        if (m.missing.length) notes.push(`없는 PO 번호: ${m.missing.join(', ')}`)
        for (const a of m.ambiguous) notes.push(`${a.code} — 같은 번호의 PO 가 여럿 (${a.poCodes.join(', ')}), 아래에서 직접 추가해 주세요`)
        if (m.lines.length === 0) {
          results.push({ file: file.name, notes, error: '찾은 번호에 맞는 PO 가 없어 등록하지 않았습니다.', doc })
          continue
        }
        const fromTotal = m.lines.filter((l) => l.item.fromTotal).map((l) => l.po.poCode)
        if (fromTotal.length) notes.push(`${fromTotal.join(', ')} 금액은 인보이스 합계에서 가져왔습니다`)
        setBusy(`${file.name} — 파일 올리는 중`)
        const up = await uploadInvoiceFile(file)
        const sub = await createInvoiceSubmission({
          fileKey: up.fileKey,
          fileName: file.name,
          fileType: up.contentType,
          fileSize: file.size,
          vendorName: vendorOf(m.lines[0]?.po.translatorName) || null,
          currency: parsed.currency ?? m.lines[0]?.po.currency ?? null,
          total: parsed.total === null ? null : String(parsed.total),
          lines: m.lines.map((l) => ({ rawCode: l.item.code, poId: l.po.poId, amount: l.item.amount === null ? null : String(l.item.amount) })),
        })
        results.push({ file: file.name, id: sub.id, notes, doc })
      } catch (e) {
        results.push({ file: file.name, notes: [], error: e instanceof Error ? e.message : String(e), doc })
      }
    }
    setBusy(null)
    setFiles([])
    setOutcomes((p) => [...results, ...p])
    setIndex(0)
    await qc.invalidateQueries({ queryKey: invoiceKeys.all })
  }

  const subs = mine.data?.items ?? []
  return (
    <Modal
      title="인보이스 등록"
      onClose={onClose}
      width={outcomes.length ? 1880 : 1100}
      isDirty={files.length > 0 || !!busy}
      footer={
        <button type="button" className={ui.btn} onClick={onClose} disabled={!!busy}>
          닫기
        </button>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
          onClick={() => picker.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') picker.current?.click()
          }}
          style={{
            border: `2px dashed ${over ? '#EC9820' : '#c8c8d8'}`,
            background: over ? '#fff7ec' : '#fafafc',
            borderRadius: 8,
            padding: outcomes.length ? '8px 16px' : '22px 16px',
            textAlign: 'center',
            cursor: 'pointer',
          }}
        >
          <div>
            <b>인보이스 파일을 여기로 끌어다 놓으세요</b> (또는 눌러서 고르기)
          </div>
          <div className={ui.hint}>PDF · 엑셀(xlsx) · 그림(스캔) — 여러 개면 파일마다 한 건으로 등록합니다</div>
          <input
            ref={picker}
            type="file"
            accept={ACCEPT}
            multiple
            style={{ display: 'none' }}
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files)
              e.target.value = ''
            }}
          />
        </div>
        {files.length ? (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {files.map((f) => (
              <span key={`${f.name}-${String(f.size)}`} className={ui.tgPanel} style={{ padding: '2px 8px' }}>
                {f.name}{' '}
                <button type="button" className={ui.btnLink} onClick={() => setFiles((p) => p.filter((x) => x !== f))} disabled={!!busy} title="빼기">
                  ✕
                </button>
              </span>
            ))}
            <span className={ui.spacer} />
            <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void analyze()} disabled={!!busy}>
              {busy ? '분석 중…' : '분석'}
            </button>
          </div>
        ) : null}
        {busy ? <p className={ui.hint} style={{ margin: 0 }}>{busy}</p> : null}
        {error ? <ErrorNotice error={error} /> : null}
        {outcomes.length ? (
          <InvoiceWorkspace
            landscape={isLandscape(outcomes[index]?.doc)}
            height="calc(100vh - 330px)"
            viewer={<InvoiceViewer docs={outcomes.map((o) => o.doc)} index={Math.min(index, outcomes.length - 1)} onIndex={setIndex} />}
            side={outcomes.map((o, i) => {
              const sub = o.id ? subs.find((s) => s.id === o.id) : undefined
              let body
              if (o.error) body = <ErrorNotice error={`${o.file}: ${o.error}${o.notes.length ? ` (${o.notes.join(' · ')})` : ''}`} />
              else if (!sub)
                body = (
                  <p className={ui.hint}>
                    {o.file} — {mine.isFetching ? '불러오는 중…' : '등록을 취소했습니다.'}
                  </p>
                )
              else body = <InvoiceSubmissionCard sub={sub} me={me} mode="owner" notes={[o.file, ...o.notes]} hideFileButton />
              return (
                <div
                  key={o.doc.key}
                  ref={(el) => {
                    sideRefs.current[i] = el
                  }}
                  className={`${vstyles.pick} ${i === index ? vstyles.current : ''}`}
                  onClickCapture={() => setIndex(i)}
                >
                  {body}
                </div>
              )
            })}
          />
        ) : null}
      </div>
    </Modal>
  )
}
