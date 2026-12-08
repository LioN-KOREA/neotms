/**
 * 등록한 인보이스의 [원본 보기] (팀장님 2026-12-08) — 등록 창과 같은 [원본 | PO 표] 화면.
 *
 *   원본 파일을 1분짜리 주소로 받아 이 컴퓨터에서 다시 읽고(스캔본은 OCR 을 다시 한다),
 *   저장된 PO 줄의 번호·인보이스 금액에 빨간 상자를 친다. 오른쪽은 그 인보이스의 PO 표 (확인·제출 그대로 된다).
 */
import { useEffect, useState } from 'react'
import { fetchInvoiceFileUrl, type InvoiceSubmission } from '@/apis/invoiceSubmission.api'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { locateBoxes } from './invoiceBoxes'
import { extractInvoiceText, isLandscape, releaseInvoiceDoc, type ExtractStep } from './invoiceExtract'
import { InvoiceSubmissionCard } from './InvoiceSubmissionCard'
import { InvoiceViewer, InvoiceWorkspace, type ViewerDoc } from './InvoiceViewer'

const STEP_TEXT: Record<ExtractStep, string> = { pdf: 'PDF 읽는 중…', xlsx: '엑셀 읽는 중…', ocr: '스캔본 글자 인식(OCR) 중 — 조금 걸립니다…' }

export function InvoiceFileModal({
  sub,
  me,
  mode,
  onClose,
}: {
  sub: InvoiceSubmission
  me: string | undefined
  mode: 'owner' | 'requested'
  onClose: () => void
}) {
  const [doc, setDoc] = useState<ViewerDoc>({ key: sub.id, name: sub.fileName, pages: [], boxes: [], busy: '원본 파일 받는 중…' })
  // 처음 열 때 한 번 — 표에서 금액을 고쳐도 원본을 다시 읽지 않는다 (상자는 처음 저장된 줄 기준).
  const [lines] = useState(() => sub.lines.map((l) => ({ code: l.rawCode || l.poCode, amount: l.amount === null ? null : Number(l.amount) })))

  useEffect(() => {
    let alive = true
    let made: ViewerDoc | null = null
    void (async () => {
      try {
        const { url } = await fetchInvoiceFileUrl(sub.id)
        const res = await fetch(url)
        if (!res.ok) throw new Error(`원본 파일을 받지 못했습니다 (${String(res.status)}).`)
        const file = new File([await res.blob()], sub.fileName, { type: sub.fileType ?? '' })
        const read = await extractInvoiceText(file, (s) => alive && setDoc((d) => ({ ...d, busy: STEP_TEXT[s] })))
        made = {
          key: sub.id,
          name: sub.fileName,
          pages: read.pages,
          boxes: locateBoxes(
            read.tokens,
            lines.map((l) => ({ code: l.code, amount: l.amount !== null && Number.isFinite(l.amount) ? l.amount : null, kind: 'hit' as const })),
          ),
        }
        if (alive) setDoc(made)
        else releaseInvoiceDoc(made)
      } catch (e) {
        if (alive) setDoc((d) => ({ ...d, busy: null, error: e instanceof Error ? e.message : String(e) }))
      }
    })()
    return () => {
      alive = false
      releaseInvoiceDoc(made)
    }
  }, [sub.id, sub.fileName, sub.fileType, lines])

  return (
    <Modal
      title={`인보이스 대조 검토 — ${sub.vendorName || sub.fileName}`}
      onClose={onClose}
      width={1880}
      footer={
        <button type="button" className={ui.btn} onClick={onClose}>
          닫기
        </button>
      }
    >
      <InvoiceWorkspace
        landscape={isLandscape(doc)}
        height="calc(100vh - 230px)"
        viewer={<InvoiceViewer docs={[doc]} index={0} onIndex={() => undefined} />}
        side={<InvoiceSubmissionCard sub={sub} me={me} mode={mode} hideFileButton />}
      />
    </Modal>
  )
}
