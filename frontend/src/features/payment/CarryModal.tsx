/**
 * 이월금 설정 창 (팀장님 2026-12-15, db/044) — 결제 > 정산 확인 [이월금 설정].
 *
 * 업체와 이월 금액(부가세 포함)을 넣고 [확인] 하면 그 업체의 전기 이월에 더해진다 (customer_ledger kind 'carry').
 * 앞에 '-' 를 붙이면 미리 받은 돈(전기 이월에서 뺌). 넣은 이월금은 [이월금 등록 내역] 탭에 보이고, 거기서 고치고 지운다.
 *
 * 해외 업체 (2026-12-15, db/045): 업체를 고르면 그 업체 통화를 알아 와서, 금액은 그 통화로 넣는다 (서버가 원화도 함께 저장).
 * 통화 칸 (2026-12-21): 이월 금액 오른쪽 잠긴 칸 — 고르는 것이 아니라 업체 통화(KRW·USD 등)가 저절로 채워진다. 업체를 고르기 전엔 '-'.
 * 고치기 (edit 를 주면): 업체는 그대로, 금액·메모만 — 외화로 넣은 줄은 외화 금액을 고친다.
 */
import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { addCarry, carryCoin, settlementKeys, updateCarry, type CarryEntry } from '@/apis/settlement.api'
import { CustomerPicker } from '@/features/customers/CustomerPicker'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { NumberInput } from '@/shared/ui/NumberInput'
import type { PickerOption } from '@/shared/ui/RecordPicker'
import ui from '@/shared/ui/ui.module.css'

const fmt = (v: number) => v.toLocaleString('ko-KR', { maximumFractionDigits: 2 })

export function CarryModal({ onClose, onDone, edit }: { onClose: () => void; onDone: (message: string) => void; edit?: CarryEntry }) {
  const qc = useQueryClient()
  const [customer, setCustomer] = useState<PickerOption | null>(edit ? { id: edit.customerId, title: edit.customerName ?? '' } : null)
  const [amount, setAmount] = useState(edit ? (edit.coin && edit.amountFx !== null ? edit.amountFx : edit.amount) : '')
  const [memo, setMemo] = useState(edit?.memo ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 고른 업체의 통화 — 해외면 'USD' 등, 국내면 null, 알아보는 중이면 undefined. */
  const [coin, setCoin] = useState<string | null | undefined>(edit ? (edit.amountFx !== null ? edit.coin : null) : null)
  const value = Number(amount.replace(/,/g, ''))
  const ready = !!customer && Number.isFinite(value) && value !== 0 && coin !== undefined

  useEffect(() => {
    if (edit || !customer) return
    let alive = true
    carryCoin(customer.id)
      .then((r) => alive && setCoin(r.coin))
      .catch(() => alive && setCoin(null))
    return () => {
      alive = false
    }
  }, [customer, edit])

  /** 통화 칸 글자 — 해외 업체는 그 통화, 국내 업체는 KRW, 업체를 아직 안 골랐거나 알아보는 중이면 '-'. */
  const coinLabel = !customer || coin === undefined ? '-' : (coin ?? 'KRW')
  const save = async () => {
    if (!customer) return setError('업체를 골라 주세요.')
    if (!ready) return setError('이월 금액을 넣어 주세요 (0 이 아닌 금액).')
    setBusy(true)
    setError(null)
    try {
      const v = String(Math.round(value * 100) / 100)
      if (edit) {
        await updateCarry(edit.id, v, memo.trim() || null)
        onDone(`${customer.title} 이월금을 ${coin ? `${coin} ${fmt(value)}` : `${fmt(value)}원`}으로 고쳤습니다.`)
      } else {
        await addCarry(customer.id, v, memo.trim() || null)
        onDone(`${customer.title} 전기 이월에 ${coin ? `${coin} ${fmt(value)}` : `${fmt(value)}원`}을 더했습니다.`)
      }
      void qc.invalidateQueries({ queryKey: settlementKeys.list })
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const dirty = edit ? amount !== (edit.coin && edit.amountFx !== null ? edit.amountFx : edit.amount) || memo !== (edit.memo ?? '') : !!customer || amount !== '' || memo !== ''

  return (
    <Modal
      title={edit ? '이월금 수정' : '이월금 설정'}
      onClose={onClose}
      width={520}
      isDirty={dirty}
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
        {edit ? (
          <div className={ui.field}>
            <span className={ui.label}>업체명</span>
            <span style={{ padding: '4px 0', fontWeight: 600 }}>{edit.customerName || '-'}</span>
          </div>
        ) : (
          <CustomerPicker
            label="업체명"
            value={customer}
            onChange={(c) => {
              setCustomer(c)
              setCoin(c ? undefined : null)
            }}
            required
            suggest
            disabled={busy}
          />
        )}
        <div className={ui.field}>
          <label className={ui.label} htmlFor="carry-amount">
            이월 금액 (부가세 포함) <span style={{ color: '#d93025' }}>*</span>
          </label>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <NumberInput id="carry-amount" className={ui.input} value={amount} onValueChange={setAmount} disabled={busy} autoComplete="off" style={{ flex: 1 }} />
            <input
              className={ui.input}
              value={coinLabel}
              readOnly
              tabIndex={-1}
              aria-label="통화 (업체 통화로 자동, 바꿀 수 없음)"
              title="업체 통화로 자동으로 채워집니다 (바꿀 수 없음)"
              style={{ width: 84, textAlign: 'center', fontWeight: 600, background: '#f1f3f4', color: '#5f6368', cursor: 'not-allowed' }}
            />
          </span>
          <span className={ui.hint}>
            그 업체의 전기 이월에 더해집니다. 미리 받은 돈이면 앞에 - 를 붙여 주세요.
            {coin ? ` 해외 업체라 ${coin} 로 넣습니다 (원화는 작업 환율로 함께 저장).` : ''}
          </span>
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
