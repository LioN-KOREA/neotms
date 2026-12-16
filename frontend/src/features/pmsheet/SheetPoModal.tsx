/**
 * '나의 업무' 시트 번역가·감수자 칸의 [발행] · [보기] · [변경] — 시트 위에 바로 뜨는 PO 창 (팀장님 2026-11-26).
 *
 * 처음에는 프로젝트 화면으로 넘어가서 PO 창을 열었는데, 시트를 떠나지 않도록 바꿨다. 창은 프로젝트 화면의
 * PO 등록·수정 창과 같은 것이다. 보기·변경은 그 PO 를 불러온 뒤에 뜬다.
 *
 * [보기] 는 PO 문서 보기 창을 먼저 띄우고, 그 창의 [PO 수정] 으로 수정 창에 들어간다 (팀장님 2026-12-01).
 * [보기] = 바꿀 값(draft) 없이 연 'edit', [변경] 은 draft 가 있어 바로 수정 창.
 */
import { useMemo, useState } from 'react'
import { useApprovePurchaseOrder } from '@/apis/queries/neotms.mutation'
import { useProfile, usePurchaseOrder, usePurchaseOrders } from '@/apis/queries/neotms.query'
import { approvalPrompt } from '@/features/payment/poBulkApprove'
import { NEOTMS_PERMISSION_PO_APPROVE } from '@/apis/neotms.authorities'
import { may } from '@/shared/permissions'
import { askConfirmText } from '@/shared/ui/dialogs'
import { PO_STATE_CANCELLED } from '@/apis/neotms.codes'
import { PoPrintModal } from '@/features/payment/print/PoPrintModal'
import { PurchaseOrderFormModal } from '@/features/purchaseorders/PurchaseOrderFormModal'
import type { PoAction } from '@/features/purchaseorders/poDraft'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'

export function SheetPoModal(props: {
  action: PoAction
  projectId: string
  onClose: () => void
  onSaved: (message: string, saved?: { id: string; poCode: string }) => void
  /**
   * [보기] 한 칸의 작업·번역/감수 — 그 칸에 PO 가 둘 이상이면(추가 발행) 보기 창에서 골라 본다 (팀장님 2026-12-03).
   * 시트가 고르는 것과 같은 기준: 감수 칸 = 업무 '감수', 번역가 칸 = 그 밖, 취소된 PO 는 뺀다. 발행 순서대로.
   */
  siblingsOf?: { jobId: string; group: 'tr' | 'rv' }
}) {
  const { action, projectId, onClose, onSaved, siblingsOf } = props
  const [pickedId, setPickedId] = useState<string | null>(null)
  const viewing = action.mode === 'edit' && !action.draft
  const po = usePurchaseOrder(pickedId ?? (action.mode === 'edit' ? action.poId : null))
  const [editing, setEditing] = useState(!viewing)
  const { data: profile } = useProfile()
  const approve = useApprovePurchaseOrder()
  const [approveError, setApproveError] = useState<unknown>(null)
  const siblingsQuery = usePurchaseOrders({ jobId: siblingsOf?.jobId ?? null, limit: 100 }, viewing && !!siblingsOf)
  const siblings = useMemo(() => {
    if (!siblingsOf) return []
    const all = siblingsQuery.data?.pages.flatMap((pg) => pg.items) ?? []
    return all
      .filter((r) => r.poState !== PO_STATE_CANCELLED && (siblingsOf.group === 'rv') === (r.poWorkCode === '감수'))
      .sort((a, b) => Number(a.id) - Number(b.id))
  }, [siblingsQuery.data, siblingsOf])
  /** PO 를 바꾸는 동안 앞 PO 를 그대로 보여 준다 — 창이 '불러오는 중' 으로 깜빡이지 않게. */
  const [lastShown, setLastShown] = useState<typeof po.data>(undefined)
  if (po.data && po.data !== lastShown) setLastShown(po.data)
  const shown = po.data ?? (pickedId ? lastShown : undefined)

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
  if (shown && !editing) {
    // [PO 승인] (팀장님 2026-12-16) — 금액 승인 권한이 있고 아직 승인 전·취소 아닌 PO 만.
    const approvable = may(profile, NEOTMS_PERMISSION_PO_APPROVE) && !shown.poApproved && shown.poState !== PO_STATE_CANCELLED
    const onApprove = async () => {
      if (!(await askConfirmText(approvalPrompt([shown], 1), { title: 'PO 승인', confirmLabel: '승인' }))) return
      setApproveError(null)
      try {
        await approve.mutateAsync({ id: shown.id, input: { approved: true } })
        await po.refetch()
        onSaved(`PO [${shown.poCode}]를 승인했습니다.`)
      } catch (err) {
        setApproveError(err)
      }
    }
    return (
      <>
      {approveError ? <ErrorNotice error={approveError} onDone={() => setApproveError(null)} /> : null}
      <PoPrintModal
        onApprove={approvable ? () => void onApprove() : undefined}
        po={shown}
        onClose={onClose}
        onEdit={() => setEditing(true)}
        onMailSent={(m) => onSaved(m)}
        choices={siblings}
        onPick={setPickedId}
      />
      </>
    )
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
