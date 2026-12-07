/**
 * 프로젝트 [청구·정산] 탭 (팀장님 2026-12-04, db/026) — 2026-12-07 개편.
 *
 *   * 맨 위: 프로젝트 전체 매출액(모든 작업 공급가 합, 취소 제외). 선결제로 소진된 금액이 있으면 빼고 남은 '청구·정산할 금액'.
 *   * 청구·정산 각각: 입력란(새로 적을 때만) → 확정한 줄 표 → [확인] [+ 줄 추가].
 *   * 정산 유형이 카드결제면 입력란 아래에 견적서·결제 영수증 첨부 칸(CardFilesDrop). [확인] 으로 저장되는 카드결제 줄에 붙고, 표의 📎 로 연다 — db/030.
 *       [확인] 을 누르면 입력한 줄이 바로 저장되어 표로 간다. 표의 ✕ 도 바로 지운다(청구 요청에서 생긴 줄은 못 지움).
 *       표 열: 청구 방식 / 청구일 / 청구액 / 상태(일부 발행·전체 발행) — 정산도 같은 모양(일부 정산·전체 정산).
 *   * 청구 요청: 아직 처리하지 않은(요청)·반려된 요청만. 발행 완료되면 표에 줄로 들어가고 여기서는 사라진다.
 *       경영지원부·시스템관리자에게는 [발행 완료]·[반려].
 * 입력 상태는 부모가 들고 있다 — 확인하지 않은 입력이 있으면 창을 닫을 때 묻는다 (hasUnconfirmed).
 * 상세창의 [+ 청구 확인 추가]·[+ 정산 확인 추가] 창(BillingLinesModal)도 이 부품을 쓴다.
 */
import { useState, type ReactNode } from 'react'
import { openBillingFile, useSaveProjectBilling, type BillingFile, type BillingLine, type ProjectBilling } from '@/apis/billing.api'
import { ActDialog, RowButtons, type Act } from '@/features/payment/BillingRequestParts'
import { BILL_LABELS, BILL_METHODS, SETTLE_LABELS, SETTLE_METHODS } from '@/features/pmsheet/settle'
import { askConfirm } from '@/shared/ui/dialogs'
import { DateField } from '@/shared/ui/DateField'
import { NumberInput } from '@/shared/ui/NumberInput'
import { StatusChip } from '@/shared/ui/StatusChip'
import ui from '@/shared/ui/ui.module.css'
import {
  addLine,
  canAddLine,
  confirmLines,
  dueOf,
  lineMax,
  lineStates,
  partTotals,
  removeLine,
  savedAmount,
  savedSum,
  setAmount,
  setMethod,
  type BillingDraft,
  type BillingKind,
  type DraftPart,
} from './billingDraft'
import { CardFilesDrop } from './CardFilesDrop'

const won = (n: number) => `${n.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}원`
const round2 = (n: number) => Math.round(n * 100) / 100

interface Props {
  projectId: string
  data: ProjectBilling | undefined
  loading: boolean
  /** 입력란 상태 (확인 전). */
  inputs: BillingDraft
  onInputs: (next: BillingDraft) => void
  /** 보일 부분 — 기본 청구·정산 둘 다. */
  kinds?: readonly BillingKind[]
  /** 청구 요청 칸을 보일지 (수정창 탭만). */
  showRequests?: boolean
  /** [발행 완료]·[반려] — 경영지원부·시스템관리자. */
  canProcess?: boolean
  onNotice?: (m: string) => void
  disabled?: boolean
}

export function ProjectBillingTab({ projectId, data, loading, inputs, onInputs, kinds = ['bill', 'settle'], showRequests, canProcess, onNotice, disabled }: Props) {
  const save = useSaveProjectBilling()
  const [error, setError] = useState<string | null>(null)
  const [act, setAct] = useState<Act | null>(null)
  /** 카드결제 견적서·영수증 (확인 전, 이미 S3 에 올라간 것) — 팀장님 2026-12-07, db/030. */
  const [cardFiles, setCardFiles] = useState<BillingFile[]>([])
  if (loading || !data) return <p className={ui.hint}>청구·정산 내역을 읽는 중…</p>
  const sales = Number(data.salesTotal)
  const covered = Number(data.prepayCovered)
  const due = dueOf(sales, covered)
  const busy = disabled || save.isPending

  const store = async (lines: BillingLine[], done: string) => {
    setError(null)
    try {
      await save.mutateAsync({ projectId, lines })
      onNotice?.(done)
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : '저장하지 못했습니다.')
      return false
    }
  }

  /** [확인] — 적은 줄을 바로 저장. 카드결제 첨부는 이번에 생긴 첫 카드결제 줄에 붙는다. 저장되면 true. */
  const confirm = async (kind: BillingKind): Promise<boolean> => {
    const all = confirmLines(data.lines, kind, inputs[kind], due)
    if ('error' in all) {
      setError(all.error)
      return false
    }
    const lines = all as BillingLine[]
    if (kind === 'settle' && cardFiles.length) {
      const first = lines.findIndex((l, i) => i >= data.lines.length && l.kind === 'settle' && l.method === '카드결제')
      if (first >= 0) lines[first] = { ...lines[first]!, files: [...(lines[first]!.files ?? []), ...cardFiles] }
    }
    if (await store(lines, kind === 'bill' ? '청구를 확정했습니다.' : '정산을 확정했습니다.')) {
      onInputs({ ...inputs, [kind]: { lines: [{ method: '', day: '', amount: '' }] } })
      if (kind === 'settle') setCardFiles([])
      return true
    }
    return false
  }

  const remove = async (index: number) => {
    const l = data.lines[index]
    if (!l) return
    const word = l.kind === 'bill' ? '청구' : '정산'
    const ok = await askConfirm({
      title: `${word} 줄 지우기`,
      message: `이 ${word} 줄을 지울까요?`,
      detail: `${l.method} · ${l.day ?? '날짜 없음'} · ${won(savedAmount(l, due))} — 바로 저장됩니다.`,
      confirmLabel: '지우기',
      tone: 'danger',
    })
    if (ok) await store(data.lines.filter((_, i) => i !== index), `${word} 줄을 지웠습니다.`)
  }

  const open = data.requests.filter((r) => r.state === '요청' || r.state === '반려')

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
      {error ? (
        <p className={ui.hint} style={{ color: '#d93025', margin: 0 }} role="alert">
          {error}
        </p>
      ) : null}
      {kinds.map((kind) => (
        <Part
          key={kind}
          kind={kind}
          data={data}
          due={due}
          part={inputs[kind]}
          onChange={(p) => onInputs({ ...inputs, [kind]: p })}
          onConfirm={() => void confirm(kind)}
          onRemove={(i) => void remove(i)}
          disabled={busy}
          onOpenFile={(key) => void openBillingFile(projectId, key).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))}
          card={
            kind === 'settle' && inputs.settle.lines.some((l) => l.method === '카드결제')
              ? {
                  drop: <CardFilesDrop projectId={projectId} files={cardFiles} onChange={setCardFiles} disabled={busy} />,
                }
              : null
          }
        />
      ))}
      {showRequests && open.length > 0 ? (
        <div className={ui.tgPanel}>
          <div className={ui.tgTitle}>청구 요청 (경영지원부 처리)</div>
          <div style={{ padding: '4px 10px 10px', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {open.map((r) => (
              <div key={r.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <StatusChip value={r.state} />
                <span>
                  {r.method} {won(Number(r.amount))}
                </span>
                <span className={ui.hint}>
                  {r.requestedAt} {r.requestedName}
                  {r.dueDay ? ` · 발행요청일 ${r.dueDay}` : ''}
                  {r.state === '반려' && r.rejectReason ? ` · 반려: ${r.rejectReason}` : ''}
                </span>
                {canProcess && r.state === '요청' ? (
                  <span style={{ marginLeft: 'auto' }}>
                    <RowButtons row={r} onAct={setAct} />
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <p className={ui.hint} style={{ margin: 0 }}>
        여기는 실제로 발행·정산된 것을 적는 곳입니다 (청구 요청은 프로젝트 상세의 [청구]). 줄을 적고 [확인] 을 누르면 바로 저장되어 표로 갑니다. 금액은
        공급가(부가세 제외) 기준이고, 청구상태·정산상태와 작업 진행상태('일부청구'·'전체청구')가 자동으로 바뀝니다.
      </p>
      {act ? <ActDialog act={act} onClose={() => setAct(null)} onDone={(m) => onNotice?.(m)} /> : null}
    </div>
  )
}

function Part(props: {
  kind: BillingKind
  data: ProjectBilling
  due: number
  part: DraftPart
  onChange: (p: DraftPart) => void
  onConfirm: () => void
  onRemove: (index: number) => void
  disabled?: boolean
  /** 첨부 보기 (db/030). */
  onOpenFile?: (key: string) => void
  /** 카드결제 줄을 적는 중일 때 — 견적서·영수증 첨부 칸 (팀장님 2026-12-07). */
  card?: { drop: ReactNode } | null
}) {
  const { kind, data, due, part, onChange, disabled } = props
  const bill = kind === 'bill'
  const word = bill ? '청구' : '정산'
  const dayWord = bill ? '청구일' : '정산일'
  const methods: readonly string[] = bill ? BILL_METHODS : SETTLE_METHODS
  const labels: Record<string, string> = bill ? BILL_LABELS : SETTLE_LABELS
  // 저장된 줄 (전체 목록에서의 자리를 들고 — 지울 때 쓴다).
  const saved = data.lines.map((l, index) => ({ l, index })).filter((x) => x.l.kind === kind)
  const states = lineStates(
    saved.map((x) => x.l),
    due,
  )
  const savedTotal = savedSum(
    saved.map((x) => x.l),
    due,
  )
  const left = Math.max(0, round2(due - savedTotal))
  const totals = partTotals(part, left)
  const addable = canAddLine(part, left)
  const typed = part.lines.some((l) => !!l.method)

  return (
    <div className={ui.tgPanel}>
      <div className={ui.tgTitle}>
        {word}
        <span className={ui.hint} style={{ marginLeft: 'auto' }}>
          확정 {won(savedTotal)}
          {totals.amount > 0 ? ` · 입력 중 ${won(totals.amount)}` : ''} · 잔액{' '}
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
                onChange={(e) => onChange(setMethod(part, i, e.target.value, left))}
              >
                <option value="">선택</option>
                {methods.map((m) => (
                  <option key={m} value={m}>
                    {labels[m] ?? m}
                  </option>
                ))}
              </select>
            </div>
            <DateField
              id={`bl-${kind}-day-${String(i)}`}
              label={dayWord}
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
                onValueChange={(v) => onChange(setAmount(part, i, v, left))}
                disabled={disabled || !l.method}
                title={`잔액 안에서만 적을 수 있습니다 (최대 ${won(lineMax(part, i, left))})`}
              />
            </div>
            {part.lines.length > 1 ? (
              <button
                type="button"
                className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                style={{ marginTop: 22 }}
                title="이 입력 줄 빼기"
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
        {/* 카드결제: 입력란과 버튼 사이에 견적서·영수증 첨부 칸 (팀장님 2026-12-07) */}
        {props.card ? props.card.drop : null}
        {saved.length > 0 ? (
          <table className={ui.table} style={{ marginTop: 4 }}>
            <thead>
              <tr>
                <th>{word} 방식</th>
                <th>{dayWord}</th>
                <th style={{ textAlign: 'right' }}>{word}액</th>
                <th>상태</th>
                <th style={{ width: 40 }} />
              </tr>
            </thead>
            <tbody>
              {saved.map(({ l, index }, i) => (
                <tr key={index}>
                  <td>
                    {labels[l.method] ?? l.method}
                    {(l.files ?? []).map((f) => (
                      <button key={f.key} type="button" className={ui.btnLink} style={{ marginLeft: 6, fontSize: 12 }} title={`${f.name} 보기`} onClick={() => props.onOpenFile?.(f.key)}>
                        📎{f.name.length > 14 ? `${f.name.slice(0, 13)}…` : f.name}
                      </button>
                    ))}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{l.day || <span className={ui.cellMuted}>-</span>}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{won(savedAmount(l, due))}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {states[i] ?? '일부'} {bill ? '발행' : '정산'}
                  </td>
                  <td>
                    {l.requestId ? (
                      <span className={ui.cellMuted} title="청구 요청에서 생긴 줄은 여기서 지울 수 없습니다">
                        요청
                      </span>
                    ) : (
                      <button
                        type="button"
                        className={`${ui.btn} ${ui.btnGhost} ${ui.btnSm}`}
                        title="이 줄 지우기 (바로 저장)"
                        disabled={disabled}
                        onClick={() => props.onRemove(index)}
                      >
                        ✕
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        <div style={{ display: 'flex', gap: 6 }}>
          {/* [확인] 이 앞, [+ 줄 추가] 가 뒤 (팀장님 2026-12-07) */}
          <button
            type="button"
            className={`${ui.btn} ${ui.btnSm} ${ui.btnPrimary}`}
            disabled={disabled || !typed}
            title={typed ? `적은 ${word} 줄을 바로 저장합니다` : `${word} 유형을 고르고 금액을 적은 뒤 누릅니다`}
            onClick={props.onConfirm}
          >
            확인
          </button>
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
