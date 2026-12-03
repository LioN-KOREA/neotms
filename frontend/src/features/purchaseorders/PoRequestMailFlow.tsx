import { useState } from 'react'
import type { PurchaseOrderRow } from '@/apis/neotms.types'
import { usePurchaseOrders } from '@/apis/queries/neotms.query'
import { DETAIL_PAGE_SIZE } from '@/shared/config'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { PoRequestMailModal } from './PoRequestMailModal'
import { PoRequestPickModal } from './PoRequestPickModal'

/**
 * 의뢰메일 — PO 하나에서 시작하는 길 (팀장님 2026-12-01).
 *
 * PO 문서 보기 창의 [의뢰메일], 업무 워크시트 번역가·감수자 칸 우클릭의 "의뢰메일 보내기" 가 쓴다.
 * 그 PO 의 프로젝트 PO 를 불러와 **그 PO 가 골라진** PO 선택창을 띄우고, 확정하면 메일 편집창으로 간다.
 * 같은 번역가의 다른 PO 를 더 골라 한 통으로 보낼 수 있다.
 */
export function PoRequestMailFlow(props: {
  poId: string
  projectId: string
  onClose: () => void
  onSent?: (message: string) => void
}) {
  const list = usePurchaseOrders({ limit: DETAIL_PAGE_SIZE, projectId: props.projectId }, !!props.projectId)
  const [picked, setPicked] = useState<PurchaseOrderRow[] | null>(null)

  if (picked) {
    return (
      <PoRequestMailModal
        pos={picked}
        onClose={props.onClose}
        onSent={(message) => {
          props.onSent?.(message)
          props.onClose()
        }}
      />
    )
  }
  const pos = list.data?.pages.flatMap((p) => p.items) ?? []
  if (!list.data) {
    return (
      <Modal title="의뢰메일 — PO 선택" onClose={props.onClose} width={420}>
        {list.error ? <ErrorNotice error={list.error} sticky /> : <p>PO 를 불러오는 중…</p>}
      </Modal>
    )
  }
  return <PoRequestPickModal pos={pos} initial={[props.poId]} onClose={props.onClose} onConfirm={setPicked} />
}
