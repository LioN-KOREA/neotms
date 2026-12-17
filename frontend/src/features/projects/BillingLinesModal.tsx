/**
 * 상세창 [+ 청구 확인 추가]·[+ 정산 확인 추가] 창 (팀장님 2026-12-07).
 * 프로젝트 수정 창 [청구·정산] 탭의 청구(또는 정산) 부분만 — 같은 부품(ProjectBillingTab)이라 어느 쪽에서 적어도 같은 줄이다.
 * [확인] 을 누르면 바로 저장된다. 확인하지 않은 입력이 있으면 닫을 때 묻는다.
 */
import { useState } from 'react'
import { useProjectBilling } from '@/apis/billing.api'
import { ErrorNotice, SuccessNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { askCloseUnconfirmed } from './billingClose'
import { emptyDraft, hasUnconfirmed, type BillingKind } from './billingDraft'
import { ProjectBillingTab } from './ProjectBillingTab'

/** `kind` 를 생략하면 청구·정산 둘 다 (상세창 [청구·정산 등록], 팀장님 2026-12-17). */
export function BillingLinesModal({ projectId, kind, onClose }: { projectId: string; kind?: BillingKind; onClose: () => void }) {
  const query = useProjectBilling(projectId)
  const [inputs, setInputs] = useState(emptyDraft)
  const [notice, setNotice] = useState<string | null>(null)
  const word = kind === undefined ? '청구·정산' : kind === 'bill' ? '청구' : '정산'
  const close = () => {
    if (!hasUnconfirmed(inputs, kind)) {
      onClose()
      return
    }
    void askCloseUnconfirmed(word).then((ok) => {
      if (ok) onClose()
    })
  }
  return (
    <Modal
      title={kind === undefined ? '청구·정산 등록' : `${word} 확인 추가`}
      onClose={close}
      width={680}
      footer={
        <button type="button" className={ui.btn} onClick={close}>
          닫기
        </button>
      }
    >
      <ErrorNotice error={query.error} />
      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}
      <ProjectBillingTab projectId={projectId} data={query.data} loading={query.isLoading} inputs={inputs} onInputs={setInputs} kinds={kind === undefined ? ['bill', 'settle'] : [kind]} onNotice={setNotice} />
    </Modal>
  )
}
