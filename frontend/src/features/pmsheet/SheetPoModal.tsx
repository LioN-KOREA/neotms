/**
 * '나의 업무' 시트 번역가·감수자 칸의 [발행] · [보기] · [변경] — 시트 위에 바로 뜨는 PO 창 (팀장님 2026-11-26).
 *
 * 처음에는 프로젝트 화면으로 넘어가서 PO 창을 열었는데, 시트를 떠나지 않도록 바꿨다. 창은 프로젝트 화면의
 * PO 등록·수정 창과 같은 것이다. 보기·변경은 그 PO 를 불러온 뒤에 뜬다.
 *
 * [보기] 는 PO 문서 보기 창을 먼저 띄우고, 그 창의 [PO 수정] 으로 수정 창에 들어간다 (팀장님 2026-12-01).
 * [보기] = 바꿀 값(draft) 없이 연 'edit', [변경] 은 draft 가 있어 바로 수정 창.
 */
import { useState } from 'react'
import { usePurchaseOrder } from '@/apis/queries/neotms.query'
import { PoPrintModal } from '@/features/payment/print/PoPrintModal'
import { PurchaseOrderFormModal } from '@/features/purchaseorders/PurchaseOrderFormModal'
import type { PoAction } from '@/features/purchaseorders/poDraft'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'

export function SheetPoModal(props: { action: PoAction; projectId: string; onClose: () => void; onSaved: (message: string, saved?: { id: string; poCode: string }) => void }) {
  const { action, projectId, onClose, onSaved } = props
  const po = usePurchaseOrder(action.mode === 'edit' ? action.poId : null)
  const [editing, setEditing] = useState(!(action.mode === 'edit' && !action.draft))

  if (action.mode === 'new') {
    return (
      <PurchaseOrderFormModal
        purchaseOrder={null}
        fixedJob={{ id: action.jobId, title: action.jobTitle }}
        jobScopeProjectId={projectId}
        draft={action.draft}
        onClose={onClose}
        onSaved={onSaved}
      />
    )
  }
  if (action.mode === 'pick') {
    // 직접 입력한 행: PRCODE 의 프로젝트 안에서 작업을 고른다 (팀장님 2026-11-30).
    return <PurchaseOrderFormModal purchaseOrder={null} jobScopeProjectId={projectId} draft={action.draft} onClose={onClose} onSaved={onSaved} />
  }
  if (po.data && !editing) {
    return <PoPrintModal po={po.data} onClose={onClose} onEdit={() => setEditing(true)} onMailSent={(m) => onSaved(m)} />
  }
  if (po.data) {
    return <PurchaseOrderFormModal purchaseOrder={po.data} jobScopeProjectId={projectId} draft={action.draft ?? null} onClose={onClose} onSaved={onSaved} />
  }
  return (
    <Modal title="PO" onClose={onClose} width={420}>
      {po.error ? <ErrorNotice error={po.error} sticky /> : <p>PO 를 불러오는 중…</p>}
    </Modal>
  )
}
