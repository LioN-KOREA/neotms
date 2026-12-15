/**
 * 이월금 설정 창 (팀장님 2026-12-15, db/044) — 결제 > 정산 확인 [이월금 설정].
 *
 * 업체와 이월 금액(부가세 포함)을 넣고 [확인] 하면 그 업체의 전기 이월에 더해진다 (customer_ledger kind 'carry').
 * 앞에 '-' 를 붙이면 미리 받은 돈(전기 이월에서 뺌). 넣은 이월금은 [정산 등록 내역] 탭에 '이월금' 으로 보이고, 거기서 지운다(경영지원부).
 */
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { addCarry, settlementKeys } from '@/apis/settlement.api'
import { CustomerPicker } from '@/features/customers/CustomerPicker'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { NumberInput } from '@/shared/ui/NumberInput'
import type { PickerOption } from '@/shared/ui/RecordPicker'
import ui from '@/shared/ui/ui.module.css'

export function CarryModal({ onClose, onDone }: { onClose: () => void; onDone: (message: string) => void }) {
  const qc = useQueryClient()
  const [customer, setCustomer] = useState<PickerOption | null>(null)
  const [amount, setAmount] = useState('')
  const [memo, setMemo] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const value = Number(amount.replace(/,/g, ''))
  const ready = !!customer && Number.isFinite(value) && value !== 0

  const save = async () => {
    if (!customer) return setError('업체를 골라 주세요.')
    if (!ready) return setError('이월 금액을 넣어 주세요 (부가세 포함, 0 이 아닌 금액).')
    setBusy(true)
    setError(null)
    try {
      await addCarry(customer.id, String(Math.round(value * 100) / 100), memo.trim() || null)
      void qc.invalidateQueries({ queryKey: settlementKeys.list })
      onDone(`${customer.title} 전기 이월에 ${value.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}원을 더했습니다.`)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title="이월금 설정"
      onClose={onClose}
      width={520}
      isDirty={!!customer || amount !== '' || memo !== ''}
      footer={
        <>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void save()} disabled={busy || !ready}>
            {busy ? '저장 중…' : '확인'}
          </button>
          <button type="button" className={ui.btn} onClick={onClose} disabled={busy}>
            취소
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <CustomerPicker label="업체명" value={customer} onChange={setCustomer} required suggest disabled={busy} />
        <div className={ui.field}>
          <label className={ui.label} htmlFor="carry-amount">
            이월 금액 (부가세 포함) <span style={{ color: '#d93025' }}>*</span>
          </label>
          <NumberInput id="carry-amount" className={ui.input} value={amount} onValueChange={setAmount} disabled={busy} autoComplete="off" />
          <span className={ui.hint}>그 업체의 전기 이월에 더해집니다. 미리 받은 돈이면 앞에 - 를 붙여 주세요.</span>
        </div>
        <div className={ui.field}>
          <label className={ui.label} htmlFor="carry-memo">
            메모
          </label>
          <input id="carry-memo" className={ui.input} value={memo} maxLength={500} onChange={(e) => setMemo(e.target.value)} disabled={busy} autoComplete="off" placeholder="예: 옛 TMS 2025년 말 잔액" />
        </div>
        {error ? <ErrorNotice error={error} /> : null}
      </div>
    </Modal>
  )
}
