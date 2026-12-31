/**
 * 선택한 PO 한꺼번에 정산완료 (팀장님 2026-12-03) — 지급일을 고르고 무엇이 바뀌는지 알려 준다.
 *
 * 바뀌는 것: 지급일(기본 오늘)·지급액(기본 각 PO 의 총액, PO 통화 그대로). 지급액이 총액에 못 미치면 부분정산,
 * 아니면 정산완료. PO 가 여럿이면 [PO별 지급일·지급액 따로 정하기] 를 펴서 하나씩 정할 수 있다 (팀장님 2026-12-21).
 * 승인 안 된 PO·이미 정산완료인 PO·취소된 PO 는 건너뛴다(건수를 알려 준다).
 *
 * ## 정산과 함께 인보이스도 발행 (팀장님 2026-12-16)
 *
 * 지급 기록과 청구 문서를 한 번에 끝내기 위한 것이다. **기본은 꺼져 있다** — 체크 하나로 번역가
 * 수만큼 문서가 만들어지고, 잘못 만든 인보이스는 취소라는 흔적을 남기기 때문이다. 발행될 문서가
 * 몇 장이고 누구 앞으로인지를 체크하기 **전에** 보여 준다.
 */
import { useState } from 'react'
import type { PurchaseOrderRow } from '@/apis/neotms.types'
import { Modal } from '@/shared/ui/Modal'
import { DateField } from '@/shared/ui/DateField'
import { NumberInput } from '@/shared/ui/NumberInput'
import { todayKst } from '@/shared/utils/format'
import { formatMoneyWithCoin } from '@/shared/utils/money'
import ui from '@/shared/ui/ui.module.css'
import { MONEY_STATE_PARTIAL } from '@/apis/neotms.codes'
import { describeSkipped, type InvoiceSplit } from './poInvoiceGroups'
import { payoutOf } from '@/features/purchaseorders/poTax'
import { isValidSettlePrice, settleItemFor, type SettleItem } from './poSettleInput'

export function BulkSettleModal(props: {
  count: number
  /** 번역가 id → 소득세율 (PO 에 세율이 없는 번역 PO 용. 못 읽었으면 없음). */
  rates: Readonly<Record<string, string | null>>
  /** 정산할 PO — 지급액 기본값(실제 보내는 돈)과 PO별 설정 표에 쓴다 (팀장님 2026-12-21). */
  targets: readonly PurchaseOrderRow[]
  skipped: { unapproved: number; paid: number }
  /** 정산할 PO 를 번역가별로 나눈 것. 발행 권한이 없으면 null 이고 선택지도 나오지 않는다. */
  invoicePreview?: InvoiceSplit | null
  onClose: () => void
  onConfirm: (day: string, alsoInvoice: boolean, items: SettleItem[]) => void
}) {
  const [day, setDay] = useState(todayKst())
  const [alsoInvoice, setAlsoInvoice] = useState(false)
  /*
   * PO 별로 고친 값만 담는다. 고치지 않은 PO 는 기본값을 따른다 — 위 지급일을 바꾸면 고치지 않은 PO 의
   * 지급일도 따라 바뀌고, 지급액은 그 PO 의 실제 보내는 돈이다 (팀장님 2026-12-21).
   */
  const [overrides, setOverrides] = useState<Record<string, { day?: string; price?: string }>>({})
  const [open, setOpen] = useState(false)
  const setOverride = (id: string, patch: { day?: string; price?: string }) =>
    setOverrides((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }))
  const payout = (row: PurchaseOrderRow, on: string) => payoutOf(row, row.translatorId ? props.rates[row.translatorId] : undefined, on)
  const items = props.targets.map((row) => settleItemFor(row, day, (on) => payout(row, on), overrides[row.id]))
  const dueText = (row: PurchaseOrderRow, on: string) => {
    const due = payout(row, on)
    const coin = row.poCoinCode?.trim() || 'KRW'
    return due === null ? `총액 ${formatMoneyWithCoin(row.poPriceSum, coin)} — 세율을 몰라 직접 적어 주세요` : `지급 예정액 ${formatMoneyWithCoin(due, coin)} (총액 ${formatMoneyWithCoin(row.poPriceSum, coin)})`
  }
  const single = props.targets.length === 1
  const partialN = items.filter((i) => i.state === MONEY_STATE_PARTIAL).length
  const unknownN = props.targets.filter((row, i) => payout(row, items[i]!.day) === null && !isValidSettlePrice(items[i]!.price)).length
  const allValid = items.length > 0 && items.every((i) => !!i.day && isValidSettlePrice(i.price))
  const preview = props.invoicePreview ?? null
  const groups = preview?.groups ?? []
  /*
   * 금액을 채울 수 없는 묶음. 두 가지 경우가 있고 사람에게는 같은 일이다 — 통화가 섞였거나, PO
   * 중에 금액이 빈 것이 있거나. 어느 쪽이든 **합계라고 부를 수 있는 숫자가 없다**는 뜻이므로
   * 한 문장으로 알리되, 이유는 둘 다 적는다(앞의 안내가 '통화가 섞여서' 라고만 말해서 금액이
   * 빈 경우에 틀린 설명이 되고 있었다).
   */
  const blankAmount = groups.filter((g) => !g.total).map((g) => g.translatorName)
  const { unapproved, paid } = props.skipped
  const skippedText = [
    unapproved > 0 ? `승인되지 않은 ${String(unapproved)}건` : '',
    paid > 0 ? `이미 정산완료인 ${String(paid)}건` : '',
  ].filter(Boolean)
  return (
    <Modal
      title="선택한 PO 정산"
      onClose={props.onClose}
      width={open ? 660 : 460}
      footer={
        <>
          <button type="button" className={`${ui.btn} ${ui.btnGhost}`} onClick={props.onClose}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={!day || !allValid} onClick={() => props.onConfirm(day, alsoInvoice && groups.length > 0, items)}>
            {alsoInvoice && groups.length > 0 ? '정산하고 인보이스 발행' : partialN === items.length ? '부분정산으로 바꾸기' : '정산하기'}
          </button>
        </>
      }
    >
      <p style={{ margin: '0 0 12px' }}>
        선택한 PO <b>{props.count}건</b>을 <b>정산</b>합니다. 지급액이 지급 예정액에 못 미치면 <b>부분정산</b>이 됩니다.
      </p>
      <div style={{ marginBottom: 12 }}>
        <DateField id="bulk-settle-day" label="지급일" value={day} onChange={setDay} noButtons />
      </div>
      {single ? (
        <div className={ui.field} style={{ marginBottom: 12 }}>
          <label className={ui.label} htmlFor="bulk-settle-price">
            지급액 ({props.targets[0]!.poCoinCode?.trim() || 'KRW'})
          </label>
          <NumberInput
            id="bulk-settle-price"
            value={items[0]!.price}
            onValueChange={(v) => setOverride(props.targets[0]!.id, { price: v })}
          />
          <span className={ui.hint}>
            {dueText(props.targets[0]!, items[0]!.day)}
            {items[0]!.state === MONEY_STATE_PARTIAL ? ' — 지급 예정액보다 적어 부분정산으로 저장됩니다.' : ''}
          </span>
        </div>
      ) : (
        <div style={{ marginBottom: 12 }}>
          <button type="button" className={`${ui.btn} ${ui.btnSm}`} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? '▾' : '▸'} PO별 지급일·지급액 따로 정하기
            {partialN > 0 ? ` (부분정산 ${String(partialN)}건)` : ''}
          </button>
          {unknownN > 0 ? (
            <div className={ui.hint} style={{ marginTop: 4 }}>
              세율을 몰라 지급액을 직접 적어야 하는 PO {unknownN}건이 있습니다 — 펼쳐서 적어 주세요.
            </div>
          ) : null}
          {open ? (
            <div style={{ marginTop: 8, maxHeight: 320, overflowY: 'auto', display: 'grid', gap: 8 }}>
              {props.targets.map((row, i) => {
                const it = items[i]!
                return (
                  <div key={row.id} style={{ display: 'grid', gridTemplateColumns: '230px 1fr 1fr', gap: 8, alignItems: 'center' }}>
                    {/* 총액·부분정산 표시는 왼쪽 정보 칸에 — 입력칸 밑에 글을 붙이면 그 칸만 커져 날짜 칸과 세로 위치가 어긋난다. */}
                    <div style={{ fontSize: 12, lineHeight: 1.4, overflowWrap: 'anywhere' }}>
                      <b>{row.poCode}</b> <span className={ui.cellMuted}>{row.poTranName || '번역가 미지정'}</span>
                      <br />
                      <span className={ui.cellMuted}>{dueText(row, it.day)}</span>
                      {it.state === MONEY_STATE_PARTIAL ? <b style={{ color: '#EC9820' }}> · 부분정산</b> : null}
                    </div>
                    <DateField id={`bulk-settle-day-${row.id}`} label={`${row.poCode} 지급일`} noLabel noButtons value={it.day} onChange={(v) => setOverride(row.id, { day: v })} />
                    <NumberInput
                      aria-label={`${row.poCode} 지급액`}
                      value={it.price}
                      onValueChange={(v) => setOverride(row.id, { price: v })}
                    />
                  </div>
                )
              })}
            </div>
          ) : null}
        </div>
      )}
      <div className={`${ui.alert} ${ui.alertInfo}`} role="note" style={{ lineHeight: 1.6 }}>
        함께 바뀌는 것
        <br />· <b>지급액</b> — 기본은 각 PO 의 실제 보내는 돈(세금 반영)을 그 PO 의 통화로 채웁니다. 그보다 적게 적으면 그 PO 는 부분정산입니다.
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
