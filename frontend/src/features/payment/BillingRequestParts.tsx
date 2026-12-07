/**
 * 청구 요청 처리 부품 (팀장님 2026-12-07) — 결제 > 청구요청 목록과 프로젝트 상세 '청구 및 정산' 란이 같이 쓴다.
 *   * 관리 버튼은 [발행 완료]·[반려] 만 (입금 확인·되돌리기는 나중에 정함). 카드결제 요청은 발행이 없어 같은 자리에 [결제 완료].
 *   * 청구요청액: 공급가. 일부 청구면 '요청액 / 전체 매출(전체)'.
 *   * 메모: 있으면 [보기] → 작은 창.
 */
import { useState } from 'react'
import { useBillingRequestAction, type BillingRequest } from '@/apis/billing.api'
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { DateField } from '@/shared/ui/DateField'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import { NumberInput } from '@/shared/ui/NumberInput'
import ui from '@/shared/ui/ui.module.css'
import { todayKst } from '@/shared/utils/format'

const won = (n: number | string | null | undefined) =>
  n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('ko-KR', { maximumFractionDigits: 2 })
const total = (r: BillingRequest) => Number(r.amount) + Number(r.vat)
const dueWord = (m: string) => (m === '카드결제' ? '결제요청일' : '발행요청일')

export type Act = { kind: 'issue' | 'card' | 'paid' | 'reject' | 'undo'; row: BillingRequest }

/** 관리 — 요청 상태일 때만 [발행 완료](카드결제는 [결제 완료])·[반려] (팀장님 2026-12-07). */
export function RowButtons({ row, onAct }: { row: BillingRequest; onAct: (a: Act) => void }) {
  if (row.state !== '요청') return <span className={ui.cellMuted}>-</span>
  const sm = `${ui.btn} ${ui.btnSm}`
  const card = row.method === '카드결제'
  return (
    <span style={{ display: 'inline-flex', gap: 4 }}>
      <button type="button" className={`${sm} ${ui.btnPrimary}`} onClick={() => onAct({ kind: card ? 'card' : 'issue', row })}>
        {card ? '결제 완료' : '발행 완료'}
      </button>
      <button type="button" className={sm} onClick={() => onAct({ kind: 'reject', row })}>
        반려
      </button>
    </span>
  )
}

/** 청구요청액 칸 — 공급가. 전체 매출보다 적으면(일부 청구) 전체 매출도 함께. */
export function RequestAmount({ row, salesTotal }: { row: BillingRequest; salesTotal?: string | number | null }) {
  return <AmountWithTotal amount={row.amount} total={salesTotal ?? row.salesTotal} />
}

/** 금액 — 전체 매출보다 적으면(일부) 전체 매출도 함께. 청구 확인·정산 확인 표가 같이 쓴다. */
export function AmountWithTotal({ amount, total }: { amount: string | number | null | undefined; total?: string | number | null }) {
  const amt = Number(amount) || 0
  const all = Number(total ?? '')
  const partial = Number.isFinite(all) && all > 0 && amt < all - 0.5
  return (
    <span style={{ whiteSpace: 'nowrap' }}>
      <b>{won(amt)}원</b>
      {partial ? <span className={ui.hint}> / {won(all)}원(전체)</span> : null}
    </span>
  )
}

/** 메모 — 있으면 [보기] → 작은 창. */
export function MemoButton({ memo, title }: { memo: string | null | undefined; title?: string }) {
  const [open, setOpen] = useState(false)
  if (!memo?.trim()) return <span className={ui.cellMuted}>-</span>
  return (
    <>
      <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => setOpen(true)}>
        보기
      </button>
      {open ? (
        <Modal title={title ?? '메모'} onClose={() => setOpen(false)} width={420} footer={<button type="button" className={ui.btn} onClick={() => setOpen(false)}>닫기</button>}>
          <div style={{ whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.6 }}>{memo}</div>
        </Modal>
      ) : null}
    </>
  )
}

const TITLES: Record<Act['kind'], string> = { issue: '발행 완료', card: '결제 완료', paid: '입금 확인', reject: '반려', undo: '되돌리기' }

export function ActDialog({ act, onClose, onDone }: { act: Act; onClose: () => void; onDone: (m: string) => void }) {
  const run = useBillingRequestAction()
  const r = act.row
  const [day, setDay] = useState(todayKst())
  const [issueNo, setIssueNo] = useState('')
  const [amount, setAmount] = useState(r.amount)
  const [text, setText] = useState('')
  const label = `${r.prjCode ?? ''} ${r.method} ${won(r.amount)}원`

  const go = async () => {
    const body =
      act.kind === 'issue'
        ? { action: 'issue' as const, day, issueNo: issueNo.trim() || null, note: text.trim() || null }
        : act.kind === 'card'
          ? { action: 'card' as const, day, note: text.trim() || null }
          : act.kind === 'paid'
            ? { action: 'paid' as const, day, amount: amount.replace(/,/g, ''), note: text.trim() || null }
            : act.kind === 'reject'
              ? { action: 'reject' as const, reason: text.trim() }
              : { action: 'undo' as const }
    try {
      await run.mutateAsync({ id: r.id, body })
      onDone(`${label} — ${TITLES[act.kind]} 했습니다.`)
      onClose()
    } catch {
      /* 오류는 아래에 보인다 */
    }
  }

  if (act.kind === 'undo') {
    const back = r.state === '발행' ? '요청' : r.state === '반려' ? '요청' : r.method === '카드결제' ? '요청' : '발행'
    return (
      <ConfirmDialog
        title="되돌리기"
        message={`${label} 을(를) '${r.state}' 에서 '${back}' 로 되돌릴까요?`}
        detail={r.state === '반려' ? undefined : '이 단계에서 청구·정산 탭에 생긴 줄도 함께 지워집니다.'}
        confirmLabel="되돌리기"
        pending={run.isPending}
        onConfirm={() => void go()}
        onCancel={onClose}
      />
    )
  }

  const ready = act.kind === 'reject' ? text.trim().length > 0 : !!day && (act.kind !== 'paid' || Number(amount.replace(/,/g, '')) >= 0)
  return (
    <Modal
      title={`${TITLES[act.kind]} — ${label}`}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose} disabled={run.isPending}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} disabled={!ready || run.isPending} onClick={() => void go()}>
            {TITLES[act.kind]}
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <p className={ui.hint} style={{ margin: 0 }}>
          {r.customerName} · 공급가 {won(r.amount)}원 · 부가세 {won(r.vat)}원 · 합계 {won(total(r))}원
          {r.dueDay ? ` · ${dueWord(r.method)} ${r.dueDay}` : ''}
        </p>
        {act.kind === 'reject' ? (
          <div className={ui.field}>
            <label className={`${ui.label} ${ui.required}`} htmlFor="brq-act-text">
              반려 사유 (요청한 영업담당에게 알림으로 갑니다)
            </label>
            <textarea id="brq-act-text" className={ui.textarea} rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
          </div>
        ) : (
          <>
            <DateField id="brq-act-day" label={act.kind === 'issue' ? '발행일' : act.kind === 'card' ? '결제일' : '입금일'} value={day} onChange={setDay} />
            {act.kind === 'issue' ? (
              <div className={ui.field}>
                <label className={ui.label} htmlFor="brq-act-no">
                  승인번호 (있으면)
                </label>
                <input id="brq-act-no" className={ui.input} value={issueNo} onChange={(e) => setIssueNo(e.target.value)} maxLength={200} />
              </div>
            ) : null}
            {act.kind === 'paid' ? (
              <div className={ui.field}>
                <label className={`${ui.label} ${ui.required}`} htmlFor="brq-act-amount">
                  입금액 (공급가 기준 — 정산 기록에 이 금액이 들어갑니다)
                </label>
                <NumberInput id="brq-act-amount" value={amount} onValueChange={setAmount} />
              </div>
            ) : null}
            <div className={ui.field}>
              <label className={ui.label} htmlFor="brq-act-text">
                처리 메모
              </label>
              <input id="brq-act-text" className={ui.input} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
            </div>
          </>
        )}
        {run.error ? <ErrorNotice error={run.error} /> : null}
      </div>
    </Modal>
  )
}
