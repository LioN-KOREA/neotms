/**
 * 선택한 PO 한꺼번에 정산완료 (팀장님 2026-12-03) — 지급일을 고르고 무엇이 바뀌는지 알려 준다.
 *
 * 바뀌는 것: 지급 상태 → 정산완료, 지급일 → 고른 날(기본 오늘), 지급액 → 각 PO 의 총액(PO 통화 그대로),
 * PO 진행 상태 → 완료. 승인 안 된 PO·이미 정산완료인 PO·취소된 PO 는 건너뛴다(건수를 알려 준다).
 *
 * ## 정산과 함께 인보이스도 발행 (팀장님 2026-12-16)
 *
 * 지급 기록과 청구 문서를 한 번에 끝내기 위한 것이다. **기본은 꺼져 있다** — 체크 하나로 번역가
 * 수만큼 문서가 만들어지고, 잘못 만든 인보이스는 취소라는 흔적을 남기기 때문이다. 발행될 문서가
 * 몇 장이고 누구 앞으로인지를 체크하기 **전에** 보여 준다.
 */
import { useState } from 'react'
import { Modal } from '@/shared/ui/Modal'
import { DateTextInput } from '@/shared/ui/DateField'
import { todayKst } from '@/shared/utils/format'
import ui from '@/shared/ui/ui.module.css'
import { describeSkipped, type InvoiceSplit } from './poInvoiceGroups'

export function BulkSettleModal(props: {
  count: number
  skipped: { unapproved: number; paid: number; cancelled: number }
  /** 정산할 PO 를 번역가별로 나눈 것. 발행 권한이 없으면 null 이고 선택지도 나오지 않는다. */
  invoicePreview?: InvoiceSplit | null
  onClose: () => void
  onConfirm: (day: string, alsoInvoice: boolean) => void
}) {
  const [day, setDay] = useState(todayKst())
  const [alsoInvoice, setAlsoInvoice] = useState(false)
  const preview = props.invoicePreview ?? null
  const groups = preview?.groups ?? []
  /*
   * 금액을 채울 수 없는 묶음. 두 가지 경우가 있고 사람에게는 같은 일이다 — 통화가 섞였거나, PO
   * 중에 금액이 빈 것이 있거나. 어느 쪽이든 **합계라고 부를 수 있는 숫자가 없다**는 뜻이므로
   * 한 문장으로 알리되, 이유는 둘 다 적는다(앞의 안내가 '통화가 섞여서' 라고만 말해서 금액이
   * 빈 경우에 틀린 설명이 되고 있었다).
   */
  const blankAmount = groups.filter((g) => !g.total).map((g) => g.translatorName)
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
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={!day} onClick={() => props.onConfirm(day, alsoInvoice && groups.length > 0)}>
            {alsoInvoice && groups.length > 0 ? '정산하고 인보이스 발행' : '정산완료로 바꾸기'}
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

      {preview ? (
        <div className={ui.field} style={{ marginTop: 12 }}>
          <label className={ui.check} htmlFor="bulk-settle-invoice">
            <input
              id="bulk-settle-invoice"
              type="checkbox"
              checked={alsoInvoice}
              disabled={groups.length === 0}
              onChange={(e) => setAlsoInvoice(e.target.checked)}
            />
            <span className={ui.checkText}>
              <span className={ui.checkLabel}>정산과 함께 인보이스도 발행</span>
            </span>
          </label>
          {groups.length === 0 ? (
            <span className={ui.hint}>
              발행할 수 있는 PO 가 없습니다
              {describeSkipped(preview.skipped) ? ` — ${describeSkipped(preview.skipped)}.` : '.'}
            </span>
          ) : (
            <span className={ui.hint}>
              번역가 {groups.length}명 앞으로 인보이스 <b>{groups.length}건</b>을 함께 발행합니다 (
              {groups.map((g) => g.translatorName).join(', ')}). 발행일과 지급일은 위에서 고른
              지급일이고, 입금 상태는 <b>지급완료</b>로 적힙니다.
              {describeSkipped(preview.skipped) ? ` 제외: ${describeSkipped(preview.skipped)}.` : ''}
              {blankAmount.length > 0
                ? ` 금액을 비워 두는 인보이스: ${blankAmount.join(', ')} — 통화가 섞였거나 금액이 없는 PO 가 있어` +
                  ' 합계를 만들 수 없습니다. 발행 뒤 적어 주세요.'
                : ''}
            </span>
          )}
        </div>
      ) : null}
    </Modal>
  )
}
