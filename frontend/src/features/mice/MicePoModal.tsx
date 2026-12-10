/**
 * MICE PO 등록·수정 (팀장님 2026-12-10, db/042) — IMC PO 창 준용.
 *   위: PO 구분 · 작업 · 지급 / 시트(한 줄 = PO 하나) / 합계 / 비고(아래)
 *   시트: 대분류 / 소분류 (그 작업 MICE 세부작업에서 고르기 + 직접 입력) / 지출일자(어떤 모양이든, 달력, yyyy.mm.dd) /
 *         협력업체 / 지출내역 / 지출금액(부가세 포함) / 공제방식(부가세 공제 기본) / 공제 후 금액 / 결제방식(필수) / 지출자명(작성자 기본)
 * 시트 공통 규칙: 실행취소(useSheetUndo) · 행 우클릭(useSheetRowMenu) · 쓰는 칸 보이기(sheetReveal) · 여러 칸 붙여넣기 · 칸 복사 점선.
 */
import { useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { useCreatePurchaseOrder, useUpdatePurchaseOrder } from '@/apis/queries/neotms.mutation'
import { useJob, useJobs, useProfile } from '@/apis/queries/neotms.query'
import { codeOptions, MONEY_STATE_UNPAID, MONEY_STATES } from '@/apis/neotms.codes'
import type { JobRow, PurchaseOrderInput, PurchaseOrderRow } from '@/apis/neotms.types'
import { CalendarGlyph, CalendarPopup } from '@/shared/ui/DateField'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import type { PickerOption } from '@/shared/ui/RecordPicker'
import ui from '@/shared/ui/ui.module.css'
import { formatMoney } from '@/shared/utils/money'
import { todayKst } from '@/shared/utils/format'
import { normalizeAmount, parseClipboard } from '@/features/payment/settlePaste'
import css from '@/features/payment/SettlementBulkModal.module.css'
import sub from '@/features/imc/SubtaskEditor.module.css'
import { useSheetUndo } from '@/shared/ui/useSheetUndo'
import { revealCell, sheetScrollPad } from '@/shared/ui/sheetReveal'
import { useSheetRowMenu } from '@/shared/ui/useSheetRowMenu'
import { useCopyMark } from '@/shared/ui/useCopyMark'
import { isMultiCellPaste } from '@/features/imc/subtaskGrid'
import { PoJobPicker } from '@/features/purchaseorders/PoPickers'
import { PoKindToggle, type PoKind } from '@/features/imc/ImcPoModal'
import { centsToText, deductFromText, DEDUCT_KINDS, visibleSubtasks, type DeductKind } from '@/features/imc/imc'
import {
  blankMiceLine,
  checkMiceLines,
  dotDay,
  isBlankMiceLine,
  MICE_PAY_METHODS,
  miceLineCalc,
  miceLineFromPo,
  miceLineIso,
  micePoInput,
  payFromText,
  withMiceDay,
  type MiceLine,
} from './micePo'

const START_ROWS = 8
const COLS = ['대분류', '소분류', '지출일자', '협력업체', '지출내역', '지출금액(부가세 포함)', '공제방식', '공제 후 금액', '결제방식', '지출자명'] as const
/** 칠 수 있는 열 (공제 후 금액은 자동). */
const EDIT_COLS = [0, 1, 2, 3, 4, 5, 6, 8, 9]
const DEDUCT_BG: Record<DeductKind, string> = { vat: '#FFC8AA', wht: '#FFE5A0', none: '#E8EAED' }
const CUSTOM = '__custom'
/** 합계 줄의 '합계' 칸이 덮는 열 수 (A~E) · 끝의 빈 칸 수 (I·J). */
const SUM_LABEL_COLS = 5
const SUM_TAIL_COLS = 2

interface Props {
  purchaseOrder: PurchaseOrderRow | null
  fixedJob: PickerOption | null
  jobScopeProjectId: string | null
  onKindChange: (k: PoKind, projectId?: string | null) => void
  onClose: () => void
  onSaved: (message: string, saved?: { id: string; poCode: string }) => void
}

export function MicePoModal({ purchaseOrder: po, fixedJob, jobScopeProjectId, onKindChange, onClose, onSaved }: Props) {
  const createPo = useCreatePurchaseOrder()
  const updatePo = useUpdatePurchaseOrder()
  const pending = createPo.isPending || updatePo.isPending
  const [error, setError] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [tried, setTried] = useState(false)
  const me = useProfile().data?.name ?? ''

  const [jobPick, setJobPick] = useState<PickerOption | null>(po ? { id: po.jobId, title: po.jobName || po.jobCode || po.jobId } : fixedJob)
  const jobRow = useJob(jobPick?.id ?? null)
  const projectId = jobScopeProjectId ?? jobRow.data?.projectId ?? null
  const jobsQuery = useJobs({ limit: 100, projectId: projectId ?? undefined }, !!projectId)
  const jobs: JobRow[] = jobsQuery.data?.pages.flatMap((p) => p.items) ?? []
  const job = jobs.find((j) => j.id === jobPick?.id) ?? jobRow.data ?? null
  /* 작업이 정해지지 않았고 프로젝트에 MICE 작업이 하나뿐이면 그 작업 (렌더 중 한 번). */
  const miceJobs = jobs.filter((j) => j.jobType === 'MICE')
  const onlyJob = !po && !jobPick && !jobsQuery.isFetching ? (miceJobs.length === 1 ? miceJobs[0] : jobs.length === 1 ? jobs[0] : undefined) : undefined
  if (onlyJob) setJobPick({ id: onlyJob.id, title: onlyJob.jobName || onlyJob.jobCode })

  const [moneyState, setMoneyState] = useState(po ? (po.poMoneyState ?? '') : MONEY_STATE_UNPAID)
  const [memo, setMemo] = useState(po?.poContent ?? '')
  const [lines, setLines] = useState<MiceLine[]>(() => (po ? [miceLineFromPo(po)] : Array.from({ length: START_ROWS }, () => blankMiceLine(me))))
  /* 작성자 이름이 늦게 오면 빈 지출자명을 채운다 (한 번). */
  const [meSeeded, setMeSeeded] = useState(!!po || !!me)
  if (!meSeeded && me) {
    setMeSeeded(true)
    setLines(lines.map((l) => (l.spender ? l : { ...l, spender: me })))
  }
  const blank = () => blankMiceLine(me)
  const [active, setActive] = useState<{ r: number; c: number }>({ r: 0, c: 0 })

  const undoer = useSheetUndo<MiceLine[]>(lines, (next) => {
    setLines(next)
    setDirty(true)
    setError(null)
  })
  const edit = (next: MiceLine[], key?: string) => undoer.change(next, key)
  const patch = (r: number, p: Partial<MiceLine>) =>
    edit(
      lines.map((l, i) => (i === r ? { ...l, ...p } : l)),
      `${String(r)}:${Object.keys(p).join(',')}`,
    )
  const rowMenu = useSheetRowMenu({
    disabled: pending || !!po,
    onInsert: (at, n) => edit([...lines.slice(0, at), ...Array.from({ length: n }, blank), ...lines.slice(at)]),
    onDelete: (picked) => {
      const left = lines.filter((_, i) => !picked.has(i))
      edit(left.length > 0 ? left : [blank()])
    },
  })
  const addRows = (n: number) => edit([...lines, ...Array.from({ length: n }, blank)])

  /* 대분류·소분류 목록 — 그 작업의 MICE 세부작업 (맞춤 줄 포함, 설정 줄 제외). */
  const subs = visibleSubtasks(job?.jobSubtasks ?? [])
  const majors = [...new Set(subs.map((s) => s.major.trim()).filter(Boolean))]
  const minorsOf = (major: string) => [...new Set(subs.filter((s) => !major.trim() || s.major.trim() === major.trim()).map((s) => s.minor.trim()).filter(Boolean))]
  /** 소분류를 고르면 대분류가 비어 있을 때 그 소분류의 대분류로. */
  const majorOfMinor = (minor: string) => subs.find((s) => s.minor.trim() === minor.trim())?.major.trim() ?? ''

  const totals = lines.reduce(
    (t, l) => {
      const c = miceLineCalc(l)
      return c ? { before: t.before + c.amount, tax: t.tax + c.tax, after: t.after + c.after } : t
    },
    { before: 0n, tax: 0n, after: 0n },
  )
  const view = (c: bigint) => formatMoney(centsToText(c))
  const amountText = (a: string) => (a === '' ? '' : normalizeAmount(a) ? formatMoney(normalizeAmount(a)) : a)

  /* 엑셀처럼 — 방향키·Enter, 여러 칸 붙여넣기. */
  const cellId = (r: number, c: number) => `micepo-${String(r)}-${String(c)}`
  const focusCell = (r: number, c: number) => {
    const el = document.getElementById(cellId(Math.max(0, Math.min(lines.length - 1, r)), c))
    if (!el) return
    el.focus({ preventScroll: true })
    revealCell(el)
  }
  const copy = useCopyMark()
  const cellText = (r: number, c: number): string => {
    const l = lines[r]
    if (!l) return ''
    return [l.major, l.minor, l.day, l.vendor, l.memo, amountText(l.amount), DEDUCT_KINDS.find((d) => d.value === l.kind)?.label ?? '', '', l.pay, l.spender][c] ?? ''
  }
  const applyPaste = (r: number, c: number, raw: string) => {
    const data = parseClipboard(raw)
    const next = lines.map((l) => ({ ...l }))
    data.forEach((cells, i) => {
      const row = r + i
      while (next.length <= row) next.push(blank())
      cells.forEach((v, k) => {
        const col = c + k
        const t = v.trim()
        const line = next[row]!
        if (col === 0) line.major = t
        else if (col === 1) line.minor = t
        else if (col === 2) Object.assign(line, withMiceDay(line, t))
        else if (col === 3) line.vendor = t
        else if (col === 4) line.memo = t
        else if (col === 5) line.amount = t.replace(/[,원₩\s]/g, '')
        else if (col === 6) {
          const hit = deductFromText(t)
          if (hit) line.kind = hit
        } else if (col === 8) Object.assign(line, payFromText(t))
        else if (col === 9) line.spender = t
      })
    })
    edit(next)
  }
  const onPaste = (r: number, c: number) => (e: ClipboardEvent<HTMLElement>) => {
    const raw = e.clipboardData.getData('text/plain')
    const isSelect = e.currentTarget instanceof HTMLSelectElement
    const fromCell = copy.copied !== null && raw === cellText(copy.copied.r, copy.copied.c)
    if (!isSelect && !fromCell && !isMultiCellPaste(raw)) return
    e.preventDefault()
    applyPaste(r, c, raw)
  }
  const onKey = (r: number, c: number) => (e: KeyboardEvent<HTMLInputElement | HTMLSelectElement>) => {
    if (copy.onKey(e)) return
    if (copy.onSelectKey(e, r, c, () => cellText(r, c), (raw) => applyPaste(r, c, raw))) return
    // Alt+↓ 는 드롭다운 목록 열기 — 그대로 둔다.
    if (e.nativeEvent.isComposing || e.altKey) return
    const el = e.currentTarget
    const text = el instanceof HTMLInputElement
    // 드롭다운 칸(공제방식·결제방식)도 방향키는 칸 이동 (팀장님 2026-12-10 — 값은 바뀌지 않는다).
    const atStart = !text || (el.selectionStart === 0 && el.selectionEnd === 0)
    const atEnd = !text || el.selectionStart === el.value.length
    const k = EDIT_COLS.indexOf(c)
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'ArrowDown') {
      e.preventDefault()
      if (r === lines.length - 1 && !po) {
        addRows(1)
        setTimeout(() => focusCell(r + 1, c))
      } else focusCell(r + 1, c)
    } else if ((e.key === 'Enter' && e.shiftKey) || e.key === 'ArrowUp') {
      e.preventDefault()
      focusCell(r - 1, c)
    } else if (e.key === 'ArrowRight' && (atEnd || !text)) {
      e.preventDefault()
      if (k < EDIT_COLS.length - 1) focusCell(r, EDIT_COLS[k + 1]!)
    } else if (e.key === 'ArrowLeft' && (atStart || !text)) {
      e.preventDefault()
      if (k > 0) focusCell(r, EDIT_COLS[k - 1]!)
    }
  }
  /** 칸 공통 속성. */
  const cellProps = (r: number, c: number) => ({
    id: cellId(r, c),
    disabled: pending,
    onFocus: () => setActive({ r, c }),
    onKeyDown: onKey(r, c),
    onPaste: onPaste(r, c),
    onCopy: copy.onCopy(r, c, () => cellText(r, c)),
    'aria-label': `${String(r + 1)}행 ${COLS[c]}`,
  })

  /* 지출일자 달력 — 다른 날짜 칸과 같은 석 달 달력. */
  const calAnchor = useRef<HTMLElement | null>(null)
  const [calRow, setCalRow] = useState<number | null>(null)

  const checked = checkMiceLines(lines)
  const noPay = new Set(tried ? checked.noPay : [])

  const onSubmit = async () => {
    setTried(true)
    const { rows, problem } = checked
    if (problem) {
      setError(problem)
      return
    }
    if (!job) {
      setError('작업을 골라 주세요.')
      return
    }
    const ctx = (orig?: PurchaseOrderRow) => ({ orig, jobCategory: job.jobCategory, moneyState: moneyState || null, content: memo.trim() || null })
    const made: { id: string; poCode: string }[] = []
    try {
      for (const r of rows) {
        if (po && r.line.poId === po.id) {
          await updatePo.mutateAsync({ id: po.id, input: micePoInput(r.line, r.day, r.amount, ctx(po)) })
        } else {
          const created = await createPo.mutateAsync({ ...micePoInput(r.line, r.day, r.amount, ctx()), jobId: job.id } as PurchaseOrderInput)
          made.push({ id: created.id, poCode: created.poCode })
        }
      }
    } catch (err) {
      if (made.length > 0) {
        onSaved(`MICE PO ${String(made.length)}건(${made.map((m) => m.poCode).join(', ')})까지 저장했습니다. 나머지는 저장하지 못했습니다 — 다시 열어 확인해 주세요.`)
        onClose()
        return
      }
      throw err
    }
    if (po) onSaved(`${po.poCode} PO를 수정했습니다.`, { id: po.id, poCode: po.poCode })
    else onSaved(made.length === 1 ? `MICE PO ${made[0]!.poCode} 를 등록했습니다.` : `MICE PO ${String(made.length)}건 등록 (${made.map((m) => m.poCode).join(', ')})`, made[0])
    onClose()
  }

  return (
    <Modal
      title={po ? 'PO 수정 (MICE)' : 'PO 등록 (MICE)'}
      onClose={onClose}
      isDirty={dirty && !pending}
      width={1180}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose} disabled={pending}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void onSubmit()} disabled={pending || !job}>
            {pending ? '저장 중…' : '저장'}
          </button>
        </>
      }
    >
      <ErrorNotice error={error ?? createPo.error ?? updatePo.error} />
      {calRow !== null && lines[calRow] ? (
        <CalendarPopup
          key={calRow}
          anchor={calAnchor}
          value={miceLineIso(lines[calRow]!) ?? ''}
          onPick={(next) => {
            patch(calRow, { day: dotDay(next), iso: next })
            setCalRow(null)
          }}
          onClose={() => setCalRow(null)}
        />
      ) : null}
      {po ? (
        <p className={ui.hint}>
          PO 코드 <strong>{po.poCode}</strong> — 코드는 변경할 수 없습니다.
        </p>
      ) : null}

      <div className={ui.formGrid}>
        {/* 위: PO 구분 · 작업 · 지급 (IMC PO 창과 같다) */}
        <div className={ui.formRow} style={{ gridTemplateColumns: 'auto minmax(0, 1fr) 180px' }}>
          <PoKindToggle value="mice" kinds={['trans', 'mice']} onChange={(k) => onKindChange(k, projectId)} disabled={pending || !!po} />
          {po || projectId ? (
            <div className={ui.field}>
              <label className={ui.label} htmlFor="micepo-job">
                작업
              </label>
              <select
                id="micepo-job"
                className={ui.select}
                value={jobPick?.id ?? ''}
                disabled={pending || !!po}
                onChange={(e) => {
                  const j = jobs.find((x) => x.id === e.target.value)
                  if (!j) return
                  setJobPick({ id: j.id, title: j.jobName || j.jobCode })
                  setDirty(true)
                }}
              >
                {!jobPick ? <option value="">{jobsQuery.isFetching ? '작업 읽는 중…' : '작업 선택'}</option> : null}
                {(job && !jobs.some((j) => j.id === job.id) ? [job, ...jobs] : jobs).map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.jobName || j.jobCode} ({j.jobCode})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <PoJobPicker
              value={jobPick}
              projectId={null}
              disabled={pending}
              onChange={(option) => {
                setJobPick(option)
                setDirty(true)
              }}
            />
          )}
          <div className={ui.field}>
            <label className={ui.label} htmlFor="micepo-money">
              지급
            </label>
            <select
              id="micepo-money"
              className={ui.select}
              value={moneyState}
              onChange={(e) => {
                setMoneyState(e.target.value)
                setDirty(true)
              }}
            >
              {codeOptions(MONEY_STATES, moneyState).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className={ui.fieldWide}>
          <div className={css.formulaBar}>
            <b>
              {COLS[active.c]} {active.r + 1}
            </b>
            <span>
              한 줄이 PO 한 건으로 등록됩니다. 대분류·소분류는 작업의 세부작업에서 고르거나 직접 입력 · 지출일자는 어떤 모양이든(1210, 12/10, 2026-12-10) · 결제방식은 꼭 고르기 · 엑셀에서 여러 칸 붙여넣기 ·
              행 번호 우클릭으로 행 추가·삭제
            </span>
            {po ? null : (
              <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                <span className={ui.hint}>행 추가</span>
                {[1, 5, 10, 20].map((n) => (
                  <button key={n} type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={pending} onClick={() => addRows(n)}>
                    +{n}
                  </button>
                ))}
              </span>
            )}
          </div>
          <div
            className={sub.sheet}
            style={sheetScrollPad(56, 34)}
            onKeyDownCapture={undoer.onKeyDownCapture}
            onFocusCapture={(e) => {
              undoer.breakGroup()
              revealCell(e.target)
            }}
          >
            <datalist id="micepo-majors">
              {majors.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            <table className={sub.grid}>
              <colgroup>
                <col style={{ width: 40 }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '11%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '9%' }} />
                <col style={{ width: '9%' }} />
                <col style={{ width: '9%' }} />
                <col style={{ width: '8%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th className={sub.corner} rowSpan={2} />
                  {COLS.map((name, i) => (
                    <th key={name} className={`${sub.colHead} ${sub.letterHead}`}>
                      {String.fromCharCode(65 + i)}
                    </th>
                  ))}
                </tr>
                <tr>
                  {COLS.map((name) => (
                    <th key={name} className={`${sub.colHead} ${sub.nameHead}`}>
                      <span className={sub.name}>{name}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lines.map((l, r) => {
                  const c = miceLineCalc(l)
                  const dayBad = !!l.day.trim() && !miceLineIso(l)
                  const minors = minorsOf(l.major)
                  return (
                    <tr key={r} className={`${active.r === r ? sub.activeRow : ''} ${rowMenu.rowClass(r)}`} {...rowMenu.rowProps(r)}>
                      <td className={sub.rowHead} {...rowMenu.rowHeadProps(r)}>
                        {r + 1}
                      </td>
                      <td className={copy.isCopied(r, 0) ? sub.copied : undefined}>
                        <input {...cellProps(r, 0)} className={sub.cell} autoComplete="off" list="micepo-majors" value={l.major} onChange={(e) => patch(r, { major: e.target.value })} />
                      </td>
                      <td className={copy.isCopied(r, 1) ? sub.copied : undefined}>
                        <datalist id={`micepo-minors-${String(r)}`}>
                          {minors.map((m) => (
                            <option key={m} value={m} />
                          ))}
                        </datalist>
                        <input
                          {...cellProps(r, 1)}
                          className={sub.cell}
                          autoComplete="off"
                          list={`micepo-minors-${String(r)}`}
                          value={l.minor}
                          onChange={(e) => {
                            const v = e.target.value
                            const major = !l.major.trim() && minors.includes(v.trim()) ? majorOfMinor(v) : l.major
                            patch(r, major !== l.major ? { minor: v, major } : { minor: v })
                          }}
                        />
                      </td>
                      <td className={copy.isCopied(r, 2) ? sub.copied : undefined} style={{ position: 'relative' }}>
                        <input
                          {...cellProps(r, 2)}
                          className={`${sub.cell} ${sub.cellWithPick}`}
                          autoComplete="off"
                          value={l.day}
                          style={dayBad ? { color: '#d93025' } : undefined}
                          title={dayBad ? '날짜를 읽을 수 없습니다' : undefined}
                          placeholder={r === 0 && !l.day ? dotDay(todayKst()) : undefined}
                          onChange={(e) => patch(r, { day: e.target.value, iso: undefined })}
                          onBlur={() => {
                            // 칸을 떠나면 어떤 모양으로 넣었든 yyyy.mm.dd 로 (팀장님 2026-12-10).
                            const next = withMiceDay(l, l.day)
                            if (l.day.trim() && (next.day !== l.day || next.iso !== l.iso)) patch(r, { day: next.day, iso: next.iso })
                          }}
                        />
                        {pending ? null : (
                          <button
                            type="button"
                            className={ui.dateIcon}
                            style={{ width: 20, height: 20, right: 2 }}
                            tabIndex={-1}
                            aria-expanded={calRow === r}
                            aria-label={`${String(r + 1)}행 지출일자 달력`}
                            title="달력"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={(e) => {
                              calAnchor.current = e.currentTarget
                              setCalRow(calRow === r ? null : r)
                            }}
                          >
                            <CalendarGlyph />
                          </button>
                        )}
                      </td>
                      <td className={copy.isCopied(r, 3) ? sub.copied : undefined}>
                        <input {...cellProps(r, 3)} className={sub.cell} autoComplete="off" maxLength={200} value={l.vendor} onChange={(e) => patch(r, { vendor: e.target.value })} />
                      </td>
                      <td className={copy.isCopied(r, 4) ? sub.copied : undefined}>
                        <input {...cellProps(r, 4)} className={sub.cell} autoComplete="off" maxLength={500} value={l.memo} onChange={(e) => patch(r, { memo: e.target.value })} />
                      </td>
                      <td className={copy.isCopied(r, 5) ? sub.copied : undefined}>
                        <input
                          {...cellProps(r, 5)}
                          className={`${sub.cell} ${sub.num}`}
                          autoComplete="off"
                          inputMode="decimal"
                          value={amountText(l.amount)}
                          onChange={(e) => patch(r, { amount: e.target.value.replace(/,/g, '') })}
                        />
                      </td>
                      <td className={copy.isCopied(r, 6) ? sub.copied : undefined}>
                        <select {...cellProps(r, 6)} className={sub.cell} value={l.kind} style={{ background: DEDUCT_BG[l.kind] }} onChange={(e) => patch(r, { kind: e.target.value as DeductKind })}>
                          {DEDUCT_KINDS.map((d) => (
                            <option key={d.value} value={d.value}>
                              {d.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className={sub.calc} title={c && l.kind === 'wht' ? `소득세 ${view(c.incomeTax)} + 지방소득세 ${view(c.localTax)}` : undefined}>
                        {c ? view(c.after) : ''}
                      </td>
                      <td
                        className={copy.isCopied(r, 8) ? sub.copied : undefined}
                        style={noPay.has(r) ? { background: '#fde2e1', boxShadow: 'inset 0 0 0 1px #d93025' } : undefined}
                        title={noPay.has(r) ? '결제방식을 골라 주세요' : undefined}
                      >
                        {l.payCustom ? (
                          <input
                            {...cellProps(r, 8)}
                            className={sub.cell}
                            autoComplete="off"
                            maxLength={50}
                            placeholder="직접 입력"
                            value={l.pay}
                            onChange={(e) => patch(r, { pay: e.target.value })}
                            onBlur={() => {
                              if (!l.pay.trim()) patch(r, { pay: '', payCustom: false })
                            }}
                          />
                        ) : (
                          <select
                            {...cellProps(r, 8)}
                            className={sub.cell}
                            value={l.pay}
                            onChange={(e) => {
                              if (e.target.value === CUSTOM) {
                                patch(r, { pay: '', payCustom: true })
                                setTimeout(() => focusCell(r, 8))
                              } else patch(r, { pay: e.target.value })
                            }}
                          >
                            <option value="">선택</option>
                            {MICE_PAY_METHODS.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                            <option value={CUSTOM}>직접 입력…</option>
                          </select>
                        )}
                      </td>
                      <td className={copy.isCopied(r, 9) ? sub.copied : undefined}>
                        <input {...cellProps(r, 9)} className={sub.cell} autoComplete="off" maxLength={100} value={l.spender} onChange={(e) => patch(r, { spender: e.target.value })} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className={sub.sumRow}>
                  <td className={sub.rowHead}>Σ</td>
                  <td colSpan={SUM_LABEL_COLS} className={sub.sumLabel}>
                    합계 ({String(lines.filter((l) => !isBlankMiceLine(l)).length)}건)
                  </td>
                  <td className={sub.sumCell}>{view(totals.before)}</td>
                  <td className={sub.sumCell} title="세액 합계">
                    {totals.tax > 0n ? `세액 ${view(totals.tax)}` : ''}
                  </td>
                  <td className={sub.sumCell}>{view(totals.after)}</td>
                  <td colSpan={SUM_TAIL_COLS} />
                </tr>
              </tfoot>
            </table>
          </div>
          {rowMenu.menuNode}
        </div>

        <div className={ui.fieldWide}>
          <div className={ui.formRow} style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
            {(
              [
                ['공제 후 합계', totals.after, 'PO 비용(마진 계산)으로 잡히는 금액'],
                ['세액 합계', totals.tax, '부가세 공제는 지출 − 지출÷1.1(원 미만 반올림), 3.3% 는 소득세 3%·지방소득세 0.3% 각각 10원 미만 절사'],
                ['공제 전 합계', totals.before, '지출금액(부가세 포함) 합계'],
              ] as const
            ).map(([label, v, hint]) => (
              <div key={label} className={ui.field}>
                <span className={ui.label}>{label}</span>
                <output className={`${ui.input} ${ui.inputNum} ${ui.tgTotal}`}>{view(v)}</output>
                <span className={ui.hint}>{hint}</span>
              </div>
            ))}
          </div>
        </div>

        <div className={ui.fieldWide}>
          <label className={ui.label} htmlFor="micepo-memo">
            비고
          </label>
          <textarea
            id="micepo-memo"
            className={ui.textarea}
            rows={2}
            value={memo}
            onChange={(e) => {
              setMemo(e.target.value)
              setDirty(true)
            }}
          />
        </div>
      </div>
    </Modal>
  )
}
