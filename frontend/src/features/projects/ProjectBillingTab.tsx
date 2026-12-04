/**
 * 프로젝트 등록·수정 창의 [청구·정산] 탭 (팀장님 2026-12-04, db/026).
 *
 *   * 맨 위: 프로젝트 전체 매출액(모든 작업 공급가 합, 취소 제외). 선결제로 소진된 금액이 있으면 빼고 남은 '청구·정산할 금액'.
 *   * 청구 파트: 청구일 / 청구 여부 / 청구액 / 잔액.   * 정산 파트: 정산일 / 정산 여부 / 정산액 / 잔액.
 *   * '일부 청구'·'일부 정산' 에 체크하면 방식별로 금액을 나눠 여러 줄.
 * 저장은 창의 [저장] 이 한다(ProjectFormModal) — 이 탭은 입력 상태만 바꾼다.
 */
import type { ProjectBilling } from '@/apis/billing.api'
import { DateField } from '@/shared/ui/DateField'
import { NumberInput } from '@/shared/ui/NumberInput'
import ui from '@/shared/ui/ui.module.css'
import { BILL_LABELS, BILL_METHODS, SETTLE_LABELS, SETTLE_METHODS } from '@/features/pmsheet/settle'
import { addLine, dueOf, partTotals, togglePartial, type BillingDraft, type BillingKind, type DraftLine, type DraftPart } from './billingDraft'

const won = (n: number) => `${n.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}원`

interface Props {
  data: ProjectBilling | undefined
  loading: boolean
  draft: BillingDraft
  onChange: (next: BillingDraft) => void
  disabled?: boolean
}

export function ProjectBillingTab({ data, loading, draft, onChange, disabled }: Props) {
  if (loading || !data) return <p className={ui.hint}>청구·정산 내역을 읽는 중…</p>
  const sales = Number(data.salesTotal)
  const covered = Number(data.prepayCovered)
  const due = dueOf(sales, covered)
  const setPart = (kind: BillingKind, part: DraftPart) => onChange({ ...draft, [kind]: part })

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className={ui.tgPanel} style={{ padding: '10px 12px', display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <span>
          전체 매출액 <b style={{ fontSize: 15 }}>{won(sales)}</b> <span className={ui.hint}>(모든 작업 공급가 합 · 취소 제외)</span>
        </span>
        {covered > 0 ? (
          <span>
            선결제 소진 <b>{won(covered)}</b> → 청구·정산할 금액 <b style={{ color: '#EC9820' }}>{won(due)}</b>
          </span>
        ) : null}
      </div>
      <Part kind="bill" part={draft.bill} due={due} onChange={(p) => setPart('bill', p)} disabled={disabled} />
      <Part kind="settle" part={draft.settle} due={due} onChange={(p) => setPart('settle', p)} disabled={disabled} />
      <p className={ui.hint} style={{ margin: 0 }}>
        금액은 공급가(부가세 제외) 기준입니다. 저장하면 프로젝트 진행상태가 '청구·정산'(정산 잔액이 0 이면 '종료')으로, 작업 진행상태가
        '일부청구'·'전체청구'로 자동으로 바뀝니다.
      </p>
    </div>
  )
}

function Part({ kind, part, due, onChange, disabled }: { kind: BillingKind; part: DraftPart; due: number; onChange: (p: DraftPart) => void; disabled?: boolean }) {
  const bill = kind === 'bill'
  const word = bill ? '청구' : '정산'
  const methods: readonly string[] = bill ? BILL_METHODS : SETTLE_METHODS
  const labels: Record<string, string> = bill ? BILL_LABELS : SETTLE_LABELS
  const totals = partTotals(part, due)
  const setLine = (i: number, patch: Partial<DraftLine>) => onChange({ ...part, lines: part.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) })
  const lines = part.partial ? part.lines : part.lines.slice(0, 1)

  return (
    <div className={ui.tgPanel}>
      <div className={ui.tgTitle}>
        {word}
        <label style={{ fontWeight: 400, display: 'inline-flex', gap: 4, alignItems: 'center' }}>
          <input type="checkbox" checked={part.partial} disabled={disabled} onChange={(e) => onChange(togglePartial(part, e.target.checked, due))} />
          일부 {word}
        </label>
        <span className={ui.hint} style={{ marginLeft: 'auto' }}>
          {word}액 {won(totals.amount)} · 잔액{' '}
          <b style={{ color: totals.left > 0 ? '#EC9820' : totals.left < 0 ? '#d93025' : undefined }}>{won(totals.left)}</b>
        </span>
      </div>
      <div style={{ padding: '4px 10px 10px', display: 'flex', flexDirection: 'column', gap: 6 }}>
        {lines.map((l, i) => (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: '1.1fr 1.4fr 1fr auto', gap: 8, alignItems: 'end' }}>
            <DateField id={`bl-${kind}-day-${String(i)}`} label={`${word}일`} value={l.day} onChange={(v) => setLine(i, { day: v })} disabled={disabled || !l.method} />
            <div className={ui.field}>
              <label className={ui.label} htmlFor={`bl-${kind}-m-${String(i)}`}>
                {word} 여부
              </label>
              <select
                id={`bl-${kind}-m-${String(i)}`}
                className={ui.select}
                value={l.method}
                disabled={disabled}
                onChange={(e) => setLine(i, { method: e.target.value, ...(e.target.value ? {} : { day: '' }) })}
              >
                <option value="">{bill ? '미청구' : '미정산'}</option>
                {methods.map((m) => (
                  <option key={m} value={m}>
                    {labels[m] ?? m}
                  </option>
                ))}
              </select>
            </div>
            <div className={ui.field}>
              <label className={ui.label} htmlFor={`bl-${kind}-a-${String(i)}`}>
                {word}액
              </label>
              {part.partial ? (
                <NumberInput id={`bl-${kind}-a-${String(i)}`} value={l.amount} onValueChange={(v) => setLine(i, { amount: v })} disabled={disabled || !l.method} />
              ) : (
                <input id={`bl-${kind}-a-${String(i)}`} className={ui.input} readOnly value={l.method ? `${due.toLocaleString('ko-KR', { maximumFractionDigits: 2 })} (전액)` : '-'} />
              )}
            </div>
            {part.partial && part.lines.length > 1 ? (
              <button
                type="button"
                className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                title="이 줄 지우기"
                disabled={disabled}
                onClick={() => onChange({ ...part, lines: part.lines.filter((_, j) => j !== i) })}
              >
                ✕
              </button>
            ) : (
              <span />
            )}
          </div>
        ))}
        {part.partial ? (
          <div>
            <button type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={disabled} onClick={() => onChange(addLine(part, due))}>
              + {word} 줄 추가
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
