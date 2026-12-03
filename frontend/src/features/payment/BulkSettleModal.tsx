/**
 * 선택한 PO 한꺼번에 정산완료 (팀장님 2026-12-03) — 지급일을 고르고 무엇이 바뀌는지 알려 준다.
 *
 * 바뀌는 것: 지급 상태 → 정산완료, 지급일 → 고른 날(기본 오늘), 지급액 → 각 PO 의 총액(PO 통화 그대로),
 * PO 진행 상태 → 완료. 승인 안 된 PO·이미 정산완료인 PO·취소된 PO 는 건너뛴다(건수를 알려 준다).
 */
import { useState } from 'react'
import { Modal } from '@/shared/ui/Modal'
import { DateTextInput } from '@/shared/ui/DateField'
import { todayKst } from '@/shared/utils/format'
import ui from '@/shared/ui/ui.module.css'

export function BulkSettleModal(props: {
  count: number
  skipped: { unapproved: number; paid: number; cancelled: number }
  onClose: () => void
  onConfirm: (day: string) => void
}) {
  const [day, setDay] = useState(todayKst())
  const { unapproved, paid, cancelled } = props.skipped
  const skippedText = [
    unapproved > 0 ? `승인되지 않은 ${String(unapproved)}건` : '',
    paid > 0 ? `이미 정산완료인 ${String(paid)}건` : '',
    cancelled > 0 ? `취소된 ${String(cancelled)}건` : '',
  ].filter(Boolean)
  return (
    <Modal
      title="선택한 PO 정산"
      onClose={props.onClose}
      width={460}
      footer={
        <>
          <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={props.onClose}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={!day} onClick={() => props.onConfirm(day)}>
            정산완료로 바꾸기
          </button>
        </>
      }
    >
      <p style={{ margin: '0 0 12px' }}>
        선택한 PO <b>{props.count}건</b>을 <b>정산완료</b>로 바꿉니다.
      </p>
      <div className={ui.field} style={{ marginBottom: 12 }}>
        <label className={ui.label} htmlFor="bulk-settle-day">
          지급일
        </label>
        <DateTextInput id="bulk-settle-day" value={day} onChange={setDay} autoFocus />
      </div>
      <div className={`${ui.alert} ${ui.alertInfo}`} role="note" style={{ lineHeight: 1.6 }}>
        함께 바뀌는 것
        <br />· <b>지급액</b> — 각 PO 의 총액을 그 PO 의 통화 그대로 채웁니다 (USD PO 는 USD 금액).
        <br />· <b>PO 진행 상태</b> — '완료'로 바뀝니다.
        {skippedText.length > 0 ? (
          <>
            <br />· 건너뜀: {skippedText.join(', ')}
          </>
        ) : null}
      </div>
    </Modal>
  )
}
