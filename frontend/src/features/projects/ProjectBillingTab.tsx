/**
 * 프로젝트 등록·수정 창의 [청구·정산] 탭 (팀장님 2026-12-04, db/026).
 *
 *   * 맨 위: 프로젝트 전체 매출액(모든 작업 공급가 합, 취소 제외). 선결제로 소진된 금액이 있으면 빼고 남은 '청구·정산할 금액'.
 *   * 청구: 청구 유형 / 발행일 / 청구액 (줄 추가로 여러 줄), 잔액.   * 정산: 정산 유형 / 정산일 / 정산액, 잔액 (팀장님 2026-12-04 2차).
 *   * 유형을 고르면 금액은 남은 잔액 전부(고칠 수 있음), 금액은 잔액 안에서만, 잔액 0 이면 줄 추가 막음.
 * 저장은 창의 [저장] 이 한다(ProjectFormModal) — 이 탭은 입력 상태만 바꾼다.
 */
import type { ProjectBilling } from '@/apis/billing.api'
import { DateField } from '@/shared/ui/DateField'
import { NumberInput } from '@/shared/ui/NumberInput'
import ui from '@/shared/ui/ui.module.css'
import { BILL_LABELS, BILL_METHODS, SETTLE_LABELS, SETTLE_METHODS } from '@/features/pmsheet/settle'
import { StatusChip } from '@/shared/ui/StatusChip'
import { resultText } from './billingRequestMath'
import { addLine, canAddLine, dueOf, lineMax, partTotals, removeLine, setAmount, setMethod, type BillingDraft, type BillingKind, type DraftPart } from './billingDraft'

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
      {data.requests.length > 0 ? (
        <div className={ui.tgPanel}>
          <div className={ui.tgTitle}>청구 요청 (경영지원부 처리)</div>
          <div style={{ padding: '4px 10px 10px', display: 'flex', flexDirection: 'column', gap: 4 }}>
            {data.requests.map((r) => (
              <div key={r.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <StatusChip value={r.state} />
                <span>
                  {r.method} {won(Number(r.amount))}
                </span>
                <span className={ui.hint}>
                  {r.requestedAt} {r.requestedName}
                  {resultText(r) ? ` · ${resultText(r)}` : ''}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <p className={ui.hint} style={{ margin: 0 }}>
        여기는 실제로 발행·정산된 것을 적는 곳입니다 (청구 요청은 프로젝트 상세의 [청구]). 금액은 공급가(부가세 제외) 기준이고, 저장하면 청구상태·정산상태와
        작업 진행상태('일부청구'·'전체청구')가 자동으로 바뀝니다. 경영지원부가 청구요청에서 처리한 줄도 여기에 보입니다.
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
  const addable = canAddLine(part, due)

  return (
    <div className={ui.tgPanel}>
      <div className={ui.tgTitle}>
        {word}
        <span className={ui.hint} style={{ marginLeft: 'auto' }}>
          {word}액 {won(totals.amount)} · 잔액{' '}
          <b style={{ color: totals.left > 0 ? '#EC9820' : totals.left < 0 ? '#d93025' : undefined }}>{won(totals.left)}</b>
        </span>
      </div>
      <div style={{ padding: '4px 10px 10px', display: 'flex', flexDirection: 'column', gap: 6 }}>
        {part.lines.map((l, i) => (
          // 입력란 기준으로 가로 줄을 맞춘다 — 세 칸 모두 이름표가 위에 있고 위쪽 정렬 (날짜 단추는 날짜 칸 아래로).
          <div key={i} style={{ display: 'grid', gridTemplateColumns: '1.4fr 1.1fr 1fr 32px', gap: 8, alignItems: 'start' }}>
            <div className={ui.field}>
              <label className={ui.label} htmlFor={`bl-${kind}-m-${String(i)}`}>
                {word} 유형
              </label>
              <select
                id={`bl-${kind}-m-${String(i)}`}
                className={ui.select}
                value={l.method}
                disabled={disabled}
                onChange={(e) => onChange(setMethod(part, i, e.target.value, due))}
              >
                <option value="">{i === 0 ? (bill ? '미청구' : '미정산') : '유형 고르기'}</option>
                {methods.map((m) => (
                  <option key={m} value={m}>
                    {labels[m] ?? m}
                  </option>
                ))}
              </select>
            </div>
            <DateField
              id={`bl-${kind}-day-${String(i)}`}
              label={bill ? '발행일' : '정산일'}
              value={l.day}
              onChange={(v) => onChange({ lines: part.lines.map((x, j) => (j === i ? { ...x, day: v } : x)) })}
              disabled={disabled || !l.method}
            />
            <div className={ui.field}>
              <label className={ui.label} htmlFor={`bl-${kind}-a-${String(i)}`}>
                {word}액
              </label>
              <NumberInput
                id={`bl-${kind}-a-${String(i)}`}
                value={l.amount}
                onValueChange={(v) => onChange(setAmount(part, i, v, due))}
                disabled={disabled || !l.method}
                title={`잔액 안에서만 적을 수 있습니다 (최대 ${won(lineMax(part, i, due))})`}
              />
            </div>
            {part.lines.length > 1 ? (
              <button
                type="button"
                className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                style={{ marginTop: 22 }}
                title="이 줄 지우기"
                disabled={disabled}
                onClick={() => onChange(removeLine(part, i))}
              >
                ✕
              </button>
            ) : (
              <span />
            )}
          </div>
        ))}
        <div>
          <button
            type="button"
            className={`${ui.btn} ${ui.btnSm}`}
            disabled={disabled || !addable}
            title={addable ? undefined : `잔액이 없어 ${word} 줄을 더할 수 없습니다`}
            onClick={() => onChange(addLine(part))}
          >
            + {word} 줄 추가
          </button>
        </div>
      </div>
    </div>
  )
}
