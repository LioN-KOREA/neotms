/**
 * IMC PO 등록·수정 (팀장님 2026-12-07, db/031).
 *
 * IMC 사용자가 PO 창에서 'PO 구분' 을 IMC PO 로 두면 이 창이 열린다.
 *   위: 기준 작업(이 프로젝트의 작업 목록을 정한다) · 거래처 · 지급 상태 · 비고 — 모든 줄에 같이 적용
 *   표(엑셀처럼): 작업 / 소분류(그 작업의 세부작업) / 지출일자 / 지출금액 / 공제 분류 / 공제 후 금액
 *   아래: 공제 후 합계 · 세액 합계 · 공제 전 합계 (자동)
 * 저장하면 **한 줄에 PO 하나씩** 등록된다. 수정 창은 그 PO 한 줄만.
 *
 * 저장 칸: po_type IMC · po_category = 작업의 업무 분류 · po_subtask = 소분류 · po_tax = 공제율(0/10/3.3)
 *   po_tax_sum = 지출금액(공제 전) · po_tax_price = 세액 · po_price_sum = po_price_ksum = 공제 후 금액(PO 비용)
 *   po_sday = po_eday = po_money_day = 지출일자.
 */
import { fitInView } from '@/shared/ui/fitInView'
import { useFormulaDraft } from '@/shared/ui/useFormulaDraft'
import { useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useRowDeselect } from './useRowDeselect'
import { useCreatePurchaseOrder, useUpdatePurchaseOrder } from '@/apis/queries/neotms.mutation'
import { useJob, useJobs } from '@/apis/queries/neotms.query'
import { codeOptions, MONEY_STATE_UNPAID, MONEY_STATES } from '@/apis/neotms.codes'
import type { JobRow, PurchaseOrderInput, PurchaseOrderRow } from '@/apis/neotms.types'
import { CalendarGlyph, CalendarPopup } from '@/shared/ui/DateField'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import type { PickerOption } from '@/shared/ui/RecordPicker'
import { DomFormulaBar } from '@/shared/ui/DomFormulaBar'
import ui from '@/shared/ui/ui.module.css'
import { formatMoney } from '@/shared/utils/money'
import { todayKst } from '@/shared/utils/format'
import { normalizeAmount, normalizeDay, parseClipboard } from '@/features/payment/settlePaste'
import css from '@/features/payment/SettlementBulkModal.module.css'
// 표 모양은 세부작업 표와 같게 (팀장님 2026-12-08 — '세부작업 입력창을 준용')
import sub from './SubtaskEditor.module.css'
import { useCellPick } from '@/shared/ui/useCellPick'
import { useSheetUndo } from '@/shared/ui/useSheetUndo'
import { revealCell, sheetScrollPad } from '@/shared/ui/sheetReveal'
import { useCopyMark } from '@/shared/ui/useCopyMark'
import { isMultiCellPaste } from './subtaskGrid'
import { PoJobPicker } from '@/features/purchaseorders/PoPickers'
import { dayLabel, fillPoLines, lineIso, withDay, type Line } from './poGrid'
import { imcPoInput } from './imcPoInput'
import { centsToText, deduct, deductFromRate, deductFromText, deductChoices, deductName, whtRate, DEDUCT_KINDS, toCents, type DeductKind } from './imc'

export type PoKind = 'trans' | 'imc' | 'mice'
const PO_KIND_LABEL: Record<PoKind, string> = { trans: '번역 PO', imc: 'IMC PO', mice: 'MICE PO' }

/** PO 구분 토글 — 모든 PO 등록 창에 번역 PO / IMC PO / MICE PO 세 개 (팀장님 2026-12-14). 기본값은 사용자 역할로 정한다(PurchaseOrderFormModal). */
export function PoKindToggle({
  value,
  onChange,
  disabled,
  kinds = ['trans', 'imc', 'mice'],
}: {
  value: PoKind
  onChange: (v: PoKind) => void
  disabled?: boolean
  kinds?: readonly PoKind[]
}) {
  return (
    <div className={ui.field}>
      <span className={ui.label}>PO 구분</span>
      <span className={ui.jobTabs} style={{ whiteSpace: 'nowrap' }} role="group" aria-label="PO 구분">
        {kinds.map((k) => (
          <button key={k} type="button" disabled={disabled} className={`${ui.jobTab} ${value === k ? ui.jobTabOn : ''}`} aria-pressed={value === k} onClick={() => onChange(k)}>
            {PO_KIND_LABEL[k]}
          </button>
        ))}
      </span>
    </div>
  )
}

const START_ROWS = 8
/** 연도 없는 날짜(1207)의 해. */
function thisYear(): number {
  return new Date().getFullYear()
}
// 공제 분류 기본 = 부가세 공제 (팀장님 2026-12-08)
const blank = (jobId = ''): Line => ({ jobId, subtask: '', day: '', memo: '', amount: '', kind: 'vat' })
const readDay = (t: string) => normalizeDay(t, thisYear())
/** 공제 분류 칸 색 (팀장님 2026-12-08) — 부가세 공제 #FFC8AA · 3.3% #FFE5A0 · 미공제 #E8EAED. */
const DEDUCT_BG: Record<DeductKind, string> = { vat: '#FFC8AA', wht: '#FFE5A0', etc: '#D9D2E9', none: '#E8EAED' }
function lineFromPo(p: PurchaseOrderRow): Line {
  const iso = p.poMoneyDay ?? p.poSday ?? ''
  return {
    poId: p.id,
    jobId: p.jobId,
    subtask: p.poSubtask ?? '',
    ...(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? { day: dayLabel(iso), iso } : { day: iso }),
    memo: p.poName ?? '',
    amount: p.poTaxSum ?? p.poPriceSum ?? '',
    kind: deductFromRate(p.poTax),
  }
}
const COLS = ['작업', '소분류', '지출일자', '지출내역', '지출금액', '공제 분류', '공제 후 금액'] as const
const isBlank = (l: Line) => !l.subtask.trim() && !l.day.trim() && !(l.memo ?? '').trim() && !l.amount.trim()
/** 합계 줄의 '합계' 칸이 덮는 열 수 (A·B·C). */
const SUM_LABEL_COLS = 4


interface Props {
  purchaseOrder: PurchaseOrderRow | null
  /** 여러 IMC PO 를 표에 채워 한꺼번에 수정 (팀장님 2026-12-08 — 프로젝트 상세 'PO 수정'). */
  bulkPos?: readonly PurchaseOrderRow[] | null
  fixedJob: PickerOption | null
  jobScopeProjectId: string | null
  /** PO 구분을 바꿀 때 — 지금 고른 프로젝트도 넘겨 번역 PO 창이 그 프로젝트로 이어지게 (팀장님 2026-12-08). */
  onKindChange: (k: PoKind, projectId?: string | null) => void
  /**
   * IMC 업무 워크시트의 [등록] (팀장님 2026-12-08) — 시트 줄의 값을 채운 채로 새 PO 창을 연다.
   * 주면 PO 구분 토글은 잠근다(시트 줄은 IMC PO 로만 등록).
   */
  seed?: { line: Line; memo: string } | null
  onClose: () => void
  onSaved: (message: string, saved?: { id: string; poCode: string }) => void
}

export function ImcPoModal({ purchaseOrder: po, bulkPos = null, fixedJob, jobScopeProjectId, onKindChange, seed = null, onClose, onSaved }: Props) {
  const createPo = useCreatePurchaseOrder()
  const updatePo = useUpdatePurchaseOrder()
  const pending = createPo.isPending || updatePo.isPending
  const [error, setError] = useState<string | null>(null)
  const fx = useFormulaDraft()
  const [dirty, setDirty] = useState(false)

  /** 고치는 PO 들 — 'PO 수정'(여러 건) 또는 PO 한 건 수정. 없으면 새로 등록. */
  const editPos: readonly PurchaseOrderRow[] | null = bulkPos && bulkPos.length > 0 ? bulkPos : po ? [po] : null
  const first = editPos?.[0] ?? null
  const origOf = (id: string | undefined) => (id ? editPos?.find((p) => p.id === id) : undefined)

  /** 기준 작업 — 이 작업의 프로젝트에 있는 작업들이 표의 '작업' 목록이 된다. */
  const [baseJob, setBaseJob] = useState<PickerOption | null>(
    first ? { id: first.jobId, title: first.jobName || first.jobCode || first.jobId } : fixedJob,
  )
  const baseRow = useJob(baseJob?.id ?? null)
  const projectId = jobScopeProjectId ?? baseRow.data?.projectId ?? null
  const jobsQuery = useJobs({ limit: 100, projectId: projectId ?? undefined }, !!projectId)
  const jobs: JobRow[] = jobsQuery.data?.pages.flatMap((p) => p.items) ?? []
  const jobOf = (id: string) => jobs.find((j) => j.id === id) ?? (baseRow.data?.id === id ? baseRow.data : undefined)

  /*
   * 지급·비고 — 새 줄에는 늘 넣고, 불러온 PO 에는 손댔을 때만 덮어쓴다(안 건드리면 PO 마다 원래 값).
   * 번역가 칸은 IMC PO 창에서 없앴다 (팀장님 2026-12-08) — 불러온 PO 는 원래 번역가를 그대로 둔다.
   */
  const sameMoney = editPos && editPos.every((p) => p.poMoneyState === first?.poMoneyState) ? (first?.poMoneyState ?? '') : ''
  const [moneyState, setMoneyState] = useState(editPos ? sameMoney : MONEY_STATE_UNPAID)
  const [moneyTouched, setMoneyTouched] = useState(false)
  const [memo, setMemo] = useState(editPos && editPos.length === 1 ? (first?.poContent ?? '') : (seed?.memo ?? ''))
  const [memoTouched, setMemoTouched] = useState(false)
  const [lines, setLines] = useState<Line[]>(() =>
    editPos ? editPos.map(lineFromPo) : seed ? [seed.line] : Array.from({ length: START_ROWS }, () => blank(fixedJob?.id ?? '')),
  )
  const [active, setActive] = useState<{ r: number; c: number }>({ r: 0, c: 0 })

  /*
   * 프로젝트에 작업이 하나뿐이면 작업 칸이 빈 줄을 모두 그 작업으로 (팀장님 2026-12-08).
   * 이펙트 대신 렌더 중에 한 번 맞춘다 — 작업 목록이 처음 하나로 확인됐을 때만.
   */
  const onlyJobId = !editPos && !jobsQuery.isFetching && jobs.length === 1 ? jobs[0]!.id : null
  const [seededJob, setSeededJob] = useState<string | null>(null)
  if (onlyJobId && seededJob !== onlyJobId) {
    setSeededJob(onlyJobId)
    if (lines.some((l) => !l.jobId)) setLines(lines.map((l) => (l.jobId ? l : { ...l, jobId: onlyJobId })))
  }

  /** 실행취소 (팀장님 2026-12-10, 모든 입력 시트) — 표를 바꾸는 일은 모두 edit 를 거친다. */
  const undoer = useSheetUndo<Line[]>(lines, (next) => {
    setLines(next)
    setDirty(true)
    setError(null)
  })
  const edit = (next: Line[], key?: string) => undoer.change(next, key)
  const patch = (r: number, p: Partial<Line>) =>
    edit(
      lines.map((l, i) => (i === r ? { ...l, ...p } : l)),
      `${String(r)}:${Object.keys(p).join(',')}`,
    )

  /* Ctrl 로 떨어진 칸 고르고 Delete (팀장님 2026-12-31) — 작업·공제 분류 드롭다운은 비우지 않는다. */
  const pick = useCellPick((cells) => {
    edit(
      lines.map((l, r) => {
        const cols = new Set(cells.filter((x) => x.r === r).map((x) => x.c))
        return { ...l, ...(cols.has(1) ? { subtask: '' } : {}), ...(cols.has(2) ? { day: '', iso: undefined } : {}), ...(cols.has(3) ? { memo: '' } : {}), ...(cols.has(4) ? { amount: '' } : {}) }
      }),
    )
  }, pending)
  /** 줄의 금액(센트)과 공제 결과. */
  const calc = (l: Line) => {
    const a = toCents(normalizeAmount(l.amount) ?? '')
    return a === null ? null : { amount: a, ...deduct(a, l.kind, lineIso(l, readDay)) }
  }
  const totals = lines.reduce(
    (t, l) => {
      const c = calc(l)
      return c ? { before: t.before + c.amount, tax: t.tax + c.tax, after: t.after + c.after } : t
    },
    { before: 0n, tax: 0n, after: 0n },
  )

  /* 엑셀처럼 — 방향키·Enter·Tab, 여러 칸 붙여넣기(작업·소분류는 이름으로 찾는다). */
  const cellId = (r: number, c: number) => `imcpo-${String(r)}-${String(c)}`
  const focusCell = (r: number, c: number) => document.getElementById(cellId(Math.max(0, Math.min(lines.length - 1, r)), Math.max(0, Math.min(5, c))))?.focus()
  /** 칸 복사·점선 테두리 (팀장님 2026-12-10). 복사하는 글은 붙여넣기가 다시 알아보는 모양 그대로. */
  const copy = useCopyMark()
  const cellText = (r: number, c: number): string => {
    const l = lines[r]
    if (!l) return ''
    if (c === 0) {
      const j = jobOf(l.jobId)
      return j ? (j.jobName ?? '').trim() || j.jobCode : ''
    }
    if (c === 1) return l.subtask
    if (c === 2) return l.day
    if (c === 3) return l.memo ?? ''
    if (c === 4) return l.amount === '' ? '' : (normalizeAmount(l.amount) ? formatMoney(normalizeAmount(l.amount)) : l.amount)
    return deductName(l.kind, whtRate(lineIso(l, readDay)))
  }
  const onKey = (r: number, c: number) => (e: KeyboardEvent<HTMLInputElement | HTMLSelectElement>) => {
    if (copy.onKey(e)) return
    if (copy.onSelectKey(e, r, c, () => cellText(r, c), (raw) => applyPaste(r, c, raw))) return
    // Alt+↓ 는 드롭다운 목록 열기 — 그대로 둔다. 드롭다운 칸(작업·소분류·공제 분류)도 방향키는 칸 이동 (팀장님 2026-12-10).
    if (e.altKey || e.nativeEvent.isComposing) return
    const el = e.currentTarget
    const text = el instanceof HTMLInputElement
    const atStart = !text || (el.selectionStart === 0 && el.selectionEnd === 0)
    const atEnd = !text || el.selectionStart === el.value.length
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'ArrowDown') {
      e.preventDefault()
      if (r === lines.length - 1) edit([...lines, blank(lines[r]?.jobId || (onlyJobId ?? ''))])
      setTimeout(() => focusCell(r + 1, c))
    } else if ((e.key === 'Enter' && e.shiftKey) || e.key === 'ArrowUp') {
      e.preventDefault()
      focusCell(r - 1, c)
    } else if (e.key === 'ArrowRight' && atEnd) {
      e.preventDefault()
      if (c < 5) focusCell(r, c + 1)
    } else if (e.key === 'ArrowLeft' && atStart) {
      e.preventDefault()
      if (c > 0) focusCell(r, c - 1)
    }
  }
  /**
   * 붙여넣기 — 여러 줄이면 고른 칸부터 그 모양대로, 줄이 모자라면 늘려서 모두 넣는다. 열이 넘치면 들어가는 만큼만 (팀장님 2026-12-10).
   * 드롭다운 칸(작업·소분류·공제 분류)도 받는다 — 한 칸짜리도 맞는 항목으로 고른다(글자 칸은 한 칸이면 보통대로).
   */
  const onPaste = (r: number, c: number) => (e: ClipboardEvent<HTMLElement>) => {
    const raw = e.clipboardData.getData('text/plain')
    const isSelect = e.currentTarget instanceof HTMLSelectElement
    // 점선으로 복사한 칸 하나를 붙이면 엑셀처럼 칸 값을 통째로 바꾼다(커서 자리에 끼워 넣지 않음).
    const fromCell = copy.copied !== null && raw === cellText(copy.copied.r, copy.copied.c)
    if (!isSelect && !fromCell && !isMultiCellPaste(raw)) return
    e.preventDefault()
    applyPaste(r, c, raw)
  }
  /** 붙여넣기 본체 — 고른 칸부터 그 모양대로, 줄이 모자라면 늘린다. 넘치는 열은 버린다. */
  const applyPaste = (r: number, c: number, raw: string) => {
    const data = parseClipboard(raw)
    const next = lines.map((l) => ({ ...l }))
    data.forEach((cells, i) => {
      const row = r + i
      while (next.length <= row) next.push(blank(next[next.length - 1]?.jobId || (onlyJobId ?? '')))
      cells.forEach((v, k) => {
        const col = c + k
        const t = v.trim()
        const line = next[row]!
        if (col === 0) {
          const hit = jobs.find((j) => j.jobCode.toLowerCase() === t.toLowerCase() || (j.jobName ?? '').trim().toLowerCase() === t.toLowerCase())
          // 이미 저장된 PO 줄의 작업은 바꾸지 않는다(그 칸은 잠겨 있다).
          if (hit && !line.poId) line.jobId = hit.id
        } else if (col === 1) line.subtask = t
        else if (col === 2) Object.assign(line, withDay(line, t, readDay))
        else if (col === 3) line.memo = v.trim()
        else if (col === 4) line.amount = t.replace(/[,원₩\s]/g, '')
        else if (col === 5) {
          const hit = deductFromText(t)
          if (hit) line.kind = hit
        }
      })
    })
    edit(next)
  }

  /*
   * 행 고르기·우클릭 메뉴·끌어서 복사 (팀장님 2026-12-08 — 세부작업 표와 같은 방식). 수정 창(한 줄)은 줄을 늘리거나 빼지 않는다.
   */
  const sheetOn = !pending
  const [selRows, setSelRows] = useState<Set<number>>(new Set())
  const [anchor, setAnchor] = useState<number | null>(null)
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  useRowDeselect(selRows.size > 0 && !menu, setSelRows)
  const [fill, setFill] = useState<{ from: { r: number; c: number }; toR: number } | null>(null)
  const rangeSet = (a: number, b: number) => new Set(Array.from({ length: Math.abs(a - b) + 1 }, (_, k) => Math.min(a, b) + k))
  const pickRow = (e: ReactMouseEvent, i: number) => {
    if (e.button !== 0) return
    e.preventDefault()
    // preventDefault 로 글자 칸의 포커스가 남아 칸 떠날 때 처리(날짜 바꾸기 등)가 안 돌았다 — 직접 내려 준다 (2026-12-08).
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    setMenu(null)
    if (e.shiftKey && anchor !== null) setSelRows(rangeSet(anchor, i))
    else if (e.ctrlKey || e.metaKey) {
      const next = new Set(selRows)
      if (next.has(i)) next.delete(i)
      else next.add(i)
      setSelRows(next)
      setAnchor(i)
    } else {
      setSelRows(new Set([i]))
      setAnchor(i)
      setDragFrom(i)
    }
  }
  const openMenu = (e: ReactMouseEvent, i: number) => {
    if (!sheetOn) return
    e.preventDefault()
    if (!selRows.has(i)) {
      setSelRows(new Set([i]))
      setAnchor(i)
    }
    setMenu({ x: Math.min(e.clientX, window.innerWidth - 200), y: Math.min(e.clientY, window.innerHeight - 120) })
  }
  const closeMenu = () => setMenu(null)
  const picked = [...selRows].sort((a, b) => a - b)
  const pickedLabel = picked.length === 1 ? `${String(picked[0]! + 1)}행` : `${String(picked.length)}개 행`
  const defaultJob = () => onlyJobId ?? baseJob?.id ?? lines[0]?.jobId ?? ''
  /** 위 '작업' 칸의 값 — 고칠 수 있는 줄(등록 안 된 줄)이 모두 같은 작업이면 그 작업, 아니면 ''. */
  const headJob = (() => {
    const free = lines.filter((l) => !l.poId)
    const ids = new Set((free.length > 0 ? free : lines).map((l) => l.jobId))
    return ids.size === 1 ? [...ids][0]! : ''
  })()
  const doInsert = (where: 'above' | 'below') => {
    const at = where === 'above' ? picked[0]! : picked[picked.length - 1]! + 1
    const add = Array.from({ length: picked.length }, () => blank(defaultJob()))
    edit([...lines.slice(0, at), ...add, ...lines.slice(at)])
    setSelRows(rangeSet(at, at + picked.length - 1))
    setAnchor(at)
    closeMenu()
  }
  const doDelete = () => {
    const left = lines.filter((_, i) => !selRows.has(i))
    edit(left.length > 0 ? left : [blank(defaultJob())])
    setSelRows(new Set())
    setAnchor(null)
    closeMenu()
  }
  const addRows = (n: number) => edit([...lines, ...Array.from({ length: n }, () => blank(lines[lines.length - 1]?.jobId || defaultJob()))])

  const fillMove = (ev: ReactPointerEvent<HTMLSpanElement>) => {
    if (!fill) return
    const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-po-pos]')
    if (!hit) return
    const r = Number((hit.dataset.poPos ?? '').split(':')[0])
    if (Number.isFinite(r) && r !== fill.toR) setFill({ from: fill.from, toR: r })
  }
  const fillEnd = () => {
    if (fill && fill.toR !== fill.from.r) edit(fillPoLines(lines, fill.from, fill.toR))
    setFill(null)
  }
  const inFill = (r: number, c: number) => !!fill && c === fill.from.c && r >= Math.min(fill.from.r, fill.toR) && r <= Math.max(fill.from.r, fill.toR)
  const handle = (r: number, c: number) =>
    sheetOn && ((fill && fill.from.r === r && fill.from.c === c) || (!fill && active.r === r && active.c === c)) ? (
      <span
        className={sub.handle}
        title="끌어서 같은 값 복사"
        onPointerDown={(e) => {
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          setFill({ from: { r, c }, toR: r })
        }}
        onPointerMove={fillMove}
        onPointerUp={fillEnd}
        onPointerCancel={() => setFill(null)}
      />
    ) : null
  const tdProps = (r: number, c: number) => ({
    'data-po-pos': `${String(r)}:${String(c)}`,
    'data-fx-pos': `${String(r)}:${String(c)}`,
    className: [inFill(r, c) ? sub.fillRange : '', copy.isCopied(r, c) ? sub.copied : ''].join(' ').trim() || undefined,
  })

  /*
   * 지출일자 달력 (팀장님 2026-12-08) — 다른 날짜 칸과 같은 아이콘·같은 석 달 달력(CalendarPopup).
   * 가운데 달이 누른 아이콘 바로 위나 아래에 오게 뜬다.
   */
  const fxBox = useRef<HTMLDivElement | null>(null)
  const calAnchor = useRef<HTMLElement | null>(null)
  const [calRow, setCalRow] = useState<number | null>(null)

  /** 검사 — 저장할 줄과 첫 문제. */
  const check = (): { rows: { line: Line; day: string; c: NonNullable<ReturnType<typeof calc>> }[]; problem: string | null } => {
    const rows: { line: Line; day: string; c: NonNullable<ReturnType<typeof calc>> }[] = []
    for (const [i, l] of lines.entries()) {
      if (isBlank(l)) continue
      const n = i + 1
      if (!l.jobId) return { rows, problem: `${String(n)}행: 작업을 골라 주세요.` }
      const day = lineIso(l, readDay)
      if (!day) return { rows, problem: `${String(n)}행: 지출일자를 읽을 수 없습니다 (예: 1207, 2026-12-07).` }
      const c = calc(l)
      if (!c || c.amount <= 0n) return { rows, problem: `${String(n)}행: 지출금액을 넣어 주세요.` }
      rows.push({ line: l, day, c })
    }
    return { rows, problem: rows.length === 0 ? '등록할 줄이 없습니다.' : null }
  }

  const onSubmit = async () => {
    const { rows, problem } = check()
    if (problem) {
      setError(problem)
      return
    }
    const inputOf = (r: (typeof rows)[number]) => {
      const orig = origOf(r.line.poId)
      return imcPoInput(
        { memo: r.line.memo, subtask: r.line.subtask, kind: r.line.kind, day: r.day, amount: r.c.amount },
        {
          orig,
          jobCategory: jobOf(r.line.jobId)?.jobCategory,
          moneyState: orig && !moneyTouched ? orig.poMoneyState : moneyState || null,
          content: orig && !memoTouched ? orig.poContent : memo.trim() || null,
        },
      )
    }
    /** 불러온 PO 중 실제로 바뀐 줄만 고친다. */
    const changed = (r: (typeof rows)[number]) => {
      const orig = origOf(r.line.poId)
      if (!orig) return true
      const was = lineFromPo(orig)
      return (
        moneyTouched ||
        memoTouched ||
        was.subtask !== r.line.subtask ||
        (was.memo ?? '').trim() !== (r.line.memo ?? '').trim() ||
        lineIso(was, readDay) !== r.day ||
        toCents(normalizeAmount(was.amount) ?? '') !== r.c.amount ||
        was.kind !== r.line.kind
      )
    }
    const updated: string[] = []
    const made: string[] = []
    const madeRows: { id: string; poCode: string }[] = []
    try {
      for (const r of rows) {
        const orig = origOf(r.line.poId)
        if (orig) {
          if (!changed(r)) continue
          await updatePo.mutateAsync({ id: orig.id, input: inputOf(r) })
          updated.push(orig.poCode)
        } else {
          const created = await createPo.mutateAsync({ ...inputOf(r), jobId: r.line.jobId } as PurchaseOrderInput)
          made.push(created.poCode)
          madeRows.push({ id: created.id, poCode: created.poCode })
        }
      }
    } catch (err) {
      if (made.length + updated.length > 0) {
        onSaved(`IMC PO 수정 ${String(updated.length)}건·등록 ${String(made.length)}건까지 저장했습니다. 나머지는 저장하지 못했습니다 — 다시 열어 확인해 주세요.`)
        onClose()
        return
      }
      throw err
    }
    const parts = [
      updated.length > 0 ? `수정 ${String(updated.length)}건 (${updated.join(', ')})` : '',
      made.length > 0 ? `등록 ${String(made.length)}건 (${made.join(', ')})` : '',
    ].filter(Boolean)
    if (po && !bulkPos && updated.length === 1) onSaved(`${po.poCode} PO를 수정했습니다.`, { id: po.id, poCode: po.poCode })
    // 시트 [등록] 으로 연 창은 첫 줄이 그 시트 줄이다 — 줄을 더 넣었어도 첫 PO 를 그 줄에 잇는다.
    else if (!editPos && (madeRows.length === 1 || (seed && madeRows.length > 0)))
      onSaved(madeRows.length === 1 ? `IMC PO ${madeRows[0]!.poCode} 를 등록했습니다.` : `IMC PO ${parts.join(' · ')}`, madeRows[0])
    else onSaved(parts.length > 0 ? `IMC PO ${parts.join(' · ')}` : '바뀐 PO가 없습니다.')
    onClose()
  }

  const view = (c: bigint) => formatMoney(centsToText(c))

  return (
    <Modal
      title={editPos ? `PO 수정 (IMC${editPos.length > 1 ? ` · ${String(editPos.length)}건` : ''})` : 'PO 등록 (IMC)'}
      onClose={onClose}
      isDirty={dirty && !pending}
      width={980}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose} disabled={pending}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void onSubmit()} disabled={pending || (!projectId && !editPos)}>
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
          value={lineIso(lines[calRow]!, readDay) ?? ''}
          onPick={(next) => {
            patch(calRow, { day: dayLabel(next), iso: next })
            setCalRow(null)
          }}
          onClose={() => setCalRow(null)}
        />
      ) : null}
      {editPos ? (
        <p className={ui.hint}>
          PO 코드 <strong>{editPos.map((p) => p.poCode).join(', ')}</strong> — 코드는 변경할 수 없습니다. 바뀐 줄만 저장되고, 새로 넣은 줄은 새 PO로
          등록됩니다. 표에서 지운 PO는 삭제되지 않습니다.
        </p>
      ) : null}

      <div className={ui.formGrid}>
        {/* PO 구분 · 작업(프로젝트 안에서 열면) 또는 프로젝트·작업 찾기 · 지급 한 줄 (팀장님 2026-12-08·12-09), 번역가 칸은 없앰 */}
        {/* 토글 세 개가 들어가게 작업란을 줄임 (팀장님 2026-12-14) */}
        <div className={ui.formRow} style={{ gridTemplateColumns: 'max-content minmax(0, 1fr) 160px' }}>
          <PoKindToggle value="imc" onChange={(k) => onKindChange(k, projectId)} disabled={pending || !!editPos || !!seed} />
          {editPos || fixedJob || jobScopeProjectId ? (
            /*
             * 프로젝트 칸 대신 작업 고르기 (팀장님 2026-12-09) — 이 창은 늘 그 프로젝트의 PO 라 프로젝트 칸은 필요 없다.
             * 고르면 표의 모든 줄(이미 등록된 PO 줄은 빼고)이 그 작업으로. 작업이 하나면 그 작업이 기본.
             * 줄마다 작업이 다르면 '줄마다 다름'.
             */
            <div className={ui.field}>
              <label className={ui.label} htmlFor="imcpo-job">
                작업
              </label>
              <select
                id="imcpo-job"
                className={ui.select}
                value={headJob}
                disabled={pending || lines.every((l) => !!l.poId)}
                onChange={(e) => {
                  const id = e.target.value
                  if (!id) return
                  const j = jobOf(id)
                  setBaseJob({ id, title: j?.jobName || j?.jobCode || id })
                  edit(lines.map((l) => (l.poId || l.jobId === id ? l : { ...l, jobId: id, subtask: '' })))
                }}
              >
                {headJob === '' ? <option value="">{jobs.length === 0 ? '작업 읽는 중…' : lines.some((l) => l.jobId) ? '줄마다 다름' : '작업 선택'}</option> : null}
                {(headJob && !jobs.some((j) => j.id === headJob) && jobOf(headJob) ? [jobOf(headJob)!, ...jobs] : jobs).map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.jobName || j.jobCode} ({j.jobCode})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <PoJobPicker
              value={baseJob}
              projectId={null}
              disabled={pending}
              onChange={(option) => {
                setBaseJob(option)
                setDirty(true)
                // 새 프로젝트의 작업 목록 — 작업 칸이 비어 있던 줄은 그 작업으로.
                setLines((prev) => prev.map((l) => ({ ...l, jobId: option?.id ?? '' })))
              }}
            />
          )}
          <div className={ui.field}>
            <label className={ui.label} htmlFor="imcpo-money">
              지급
            </label>
            <select
              id="imcpo-money"
              className={ui.select}
              value={moneyState}
              onChange={(e) => {
                setMoneyState(e.target.value)
                setMoneyTouched(true)
                setDirty(true)
              }}
            >
              {editPos && !moneyTouched && moneyState === '' ? <option value="">각 PO 그대로</option> : null}
              {codeOptions(MONEY_STATES, moneyState).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className={ui.fieldWide} ref={fxBox}>
          <DomFormulaBar boxRef={fxBox} />
          <div className={css.formulaBar}>
            <span>엑셀·구글 시트에서 여러 줄을 복사해 붙여넣을 수 있습니다. 한 줄이 PO 한 건으로 등록됩니다. (지출일자 예: 1207, 12/07, 2026-12-07(월)) 칸 오른쪽 아래 네모를 끌면 같은 값 복사 · 행 번호 우클릭으로 행 추가·삭제</span>
            {/* 줄 추가 단추는 위 오른쪽 — 세부작업 표와 같다 */}
            {(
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
            data-fx-sheet=""
            style={sheetScrollPad(56, 34)}
            {...pick.boxProps}
            onKeyDownCapture={(e) => {
              if (!pick.onKeyDown(e)) undoer.onKeyDownCapture(e)
            }}
            onFocusCapture={(e) => {
              undoer.breakGroup()
              revealCell(e.target)
            }}
          >
            <table className={sub.grid}>
              <colgroup>
                <col style={{ width: 40 }} />
                <col style={{ width: '17%' }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: '12%' }} />
                <col style={{ width: '19%' }} />
                <col style={{ width: '13%' }} />
                <col style={{ width: '12%' }} />
                <col style={{ width: '13%' }} />
              </colgroup>
              {/* 머리: 열 문자 줄 / 열 이름 줄(가운데), 사이 테두리 — 세부작업 표와 같다 */}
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
                  const job = jobOf(l.jobId)
                  const subs = [...new Set((job?.jobSubtasks ?? []).map((s) => s.minor.trim()).filter(Boolean))]
                  const c = calc(l)
                  return (
                    <tr key={r} className={`${active.r === r ? sub.activeRow : ''} ${selRows.has(r) ? sub.selRow : ''}`} onContextMenu={(e) => openMenu(e, r)}>
                      <td
                        data-row-head
                        className={sub.rowHead}
                        title={`${l.poId ? `${origOf(l.poId)?.poCode ?? ''} · ` : ''}누르면 행 선택 · Shift/Ctrl 로 여러 행 · 우클릭: 행 추가·삭제`}
                        onMouseDown={(e) => pickRow(e, r)}
                        onMouseEnter={(e) => {
                          if (e.buttons === 1 && dragFrom !== null) setSelRows(rangeSet(dragFrom, r))
                        }}
                      >
                        {r + 1}
                      </td>
                      <td {...tdProps(r, 0)}>
                        <select
                          id={cellId(r, 0)}
                          className={sub.cell}
                          value={l.jobId}
                          disabled={pending || !!l.poId}
                          onFocus={() => setActive({ r, c: 0 })}
                          onKeyDown={onKey(r, 0)}
                          onPaste={onPaste(r, 0)}
                          onCopy={copy.onCopy(r, 0, () => cellText(r, 0))}
                          onChange={(e) => patch(r, { jobId: e.target.value, subtask: '' })}
                          aria-label={`${String(r + 1)}행 작업`}
                        >
                          <option value="">{projectId ? '선택' : '프로젝트를 먼저'}</option>
                          {(job && !jobs.some((j) => j.id === job.id) ? [job, ...jobs] : jobs).map((j) => (
                            <option key={j.id} value={j.id}>
                              {j.jobName || j.jobCode} ({j.jobCode})
                            </option>
                          ))}
                        </select>
                        {handle(r, 0)}
                      </td>
                      <td {...tdProps(r, 1)}>
                        <select
                          id={cellId(r, 1)}
                          className={sub.cell}
                          value={l.subtask}
                          disabled={pending}
                          onFocus={() => setActive({ r, c: 1 })}
                          onKeyDown={onKey(r, 1)}
                          onPaste={onPaste(r, 1)}
                          onCopy={copy.onCopy(r, 1, () => cellText(r, 1))}
                          onChange={(e) => patch(r, { subtask: e.target.value })}
                          aria-label={`${String(r + 1)}행 소분류`}
                        >
                          <option value="">{subs.length > 0 ? '선택' : '세부작업 없음'}</option>
                          {(l.subtask && !subs.includes(l.subtask) ? [l.subtask, ...subs] : subs).map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                        {handle(r, 1)}
                      </td>
                      <td {...tdProps(r, 2)}>
                        <input
                          id={cellId(r, 2)}
                          autoComplete="off"
                          className={`${sub.cell} ${sub.cellWithPick}`}
                          value={l.day}
                          disabled={pending}
                          onFocus={() => setActive({ r, c: 2 })}
                          onKeyDown={onKey(r, 2)}
                          onPaste={onPaste(r, 2)}
                          onCopy={copy.onCopy(r, 2, () => cellText(r, 2))}
                          onChange={(e) => patch(r, { day: e.target.value, iso: undefined })}
                          onBlur={() => {
                            // 칸을 떠나면 어떤 모양으로 넣었든 'mm월 dd일' 로 (팀장님 2026-12-08). 해는 iso 에 남는다.
                            const next = withDay(l, l.day, readDay)
                            if (next.day !== l.day || next.iso !== l.iso) patch(r, { day: next.day, iso: next.iso })
                          }}
                          placeholder={r === 0 && !l.day ? dayLabel(todayKst()) : undefined}
                          title={l.iso ?? undefined}
                          aria-label={`${String(r + 1)}행 지출일자`}
                        />
                        {/* 달력 단추 (팀장님 2026-12-08) — 숨은 날짜 칸의 브라우저 달력을 띄운다 */}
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
                        {handle(r, 2)}
                      </td>
                      <td {...tdProps(r, 3)}>
                        {/* 지출내역 (팀장님 2026-12-08) — IMC 업무 워크시트의 지출내역과 같은 값 (PO 의 po_name) */}
                        <input
                          id={cellId(r, 3)}
                          autoComplete="off"
                          className={sub.cell}
                          value={l.memo ?? ''}
                          disabled={pending}
                          maxLength={500}
                          onFocus={() => setActive({ r, c: 3 })}
                          onKeyDown={onKey(r, 3)}
                          onPaste={onPaste(r, 3)}
                          onCopy={copy.onCopy(r, 3, () => cellText(r, 3))}
                          onChange={(e) => patch(r, { memo: e.target.value })}
                          aria-label={`${String(r + 1)}행 지출내역`}
                        />
                        {handle(r, 3)}
                      </td>
                      <td {...tdProps(r, 4)}>
                        <input
                          id={cellId(r, 4)}
                          autoComplete="off"
                          className={`${sub.cell} ${sub.num}`}
                          value={fx.show(`${String(r)}:amount`, l.amount === '' ? '' : (normalizeAmount(l.amount) ? formatMoney(normalizeAmount(l.amount)) : l.amount))}
                          disabled={pending}
                          inputMode="decimal"
                          onFocus={() => setActive({ r, c: 4 })}
                          onKeyDown={onKey(r, 4)}
                          onPaste={onPaste(r, 4)}
                          onCopy={copy.onCopy(r, 4, () => cellText(r, 4))}
                          onChange={(e) => {
                            // 산술 수식 '=…' — 칸을 떠날 때 계산 (팀장님 2026-12-14).
                            if (fx.typing(`${String(r)}:amount`, e.target.value, e.currentTarget)) return
                            patch(r, { amount: e.target.value.replace(/,/g, '') })
                          }}
                          onBlur={(e) => fx.commit(`${String(r)}:amount`, (v) => patch(r, { amount: v }), e.currentTarget)}
                          aria-label={`${String(r + 1)}행 지출금액`}
                        />
                        {handle(r, 4)}
                      </td>
                      <td {...tdProps(r, 5)}>
                        <select
                          id={cellId(r, 5)}
                          className={sub.cell}
                          value={l.kind}
                          disabled={pending}
                          onFocus={() => setActive({ r, c: 5 })}
                          onKeyDown={onKey(r, 5)}
                          onPaste={onPaste(r, 5)}
                          onCopy={copy.onCopy(r, 5, () => cellText(r, 5))}
                          onChange={(e) => patch(r, { kind: e.target.value as DeductKind })}
                          style={{ background: DEDUCT_BG[l.kind] }}
                          aria-label={`${String(r + 1)}행 공제 분류`}
                        >
                          {deductChoices(DEDUCT_KINDS, lineIso(l, readDay)).map((d) => (
                            <option key={d.value} value={d.value}>
                              {d.label}
                            </option>
                          ))}
                        </select>
                        {handle(r, 5)}
                      </td>
                      <td className={sub.calc} data-fx-pos={`${String(r)}:6`} title={c && l.kind === 'wht' ? `소득세 ${view(c.incomeTax)} + 지방소득세 ${view(c.localTax)}` : undefined}>
                        {c ? view(c.after) : ''}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              {/* 맨 아래 고정 합계 줄 (팀장님 2026-12-08 — 세부작업 표와 같다) */}
              <tfoot>
                <tr className={sub.sumRow}>
                  <td className={sub.rowHead}>Σ</td>
                  <td colSpan={SUM_LABEL_COLS} className={sub.sumLabel}>
                    합계
                  </td>
                  <td className={sub.sumCell}>{view(totals.before)}</td>
                  <td className={sub.sumCell} title="세액 합계">
                    {totals.tax > 0n ? `세액 ${view(totals.tax)}` : ''}
                  </td>
                  <td className={sub.sumCell}>{view(totals.after)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          {menu && picked.length > 0
            ? createPortal(
                <>
                  <div
                    style={{ position: 'fixed', inset: 0, zIndex: 999 }}
                    onMouseDown={closeMenu}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      closeMenu()
                    }}
                  />
                  <div ref={(el) => fitInView(el)} className={sub.menu} style={{ left: menu.x, top: menu.y }} role="menu" onKeyDown={(e) => e.key === 'Escape' && closeMenu()}>
                    <button type="button" role="menuitem" autoFocus onClick={() => doInsert('above')}>
                      위에 행 {picked.length}개 삽입
                    </button>
                    <button type="button" role="menuitem" onClick={() => doInsert('below')}>
                      아래에 행 {picked.length}개 삽입
                    </button>
                    <hr />
                    <button type="button" role="menuitem" className={sub.menuDanger} onClick={doDelete}>
                      {pickedLabel} 삭제
                    </button>
                  </div>
                </>,
                document.body,
              )
            : null}
        </div>

        <div className={ui.fieldWide}>
          <div className={ui.formRow} style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
            {[
              ['공제 후 합계', totals.after, 'PO 비용(마진 계산)으로 잡히는 금액'],
              ['세액 합계', totals.tax, '부가세 공제는 지출 − 지출÷1.1(원 미만 반올림), 원천징수는 지출일자가 2027-01-01 부터면 2.2%(소득세 2%·지방소득세 0.2%), 그 전은 3.3% — 각각 10원 미만 절사'],
              ['공제 전 합계', totals.before, '지출금액 합계'],
            ].map(([label, v, hint]) => (
              <div key={label as string} className={ui.field}>
                <span className={ui.label}>{label as string}</span>
                <output className={`${ui.input} ${ui.inputNum} ${ui.tgTotal}`}>{view(v as bigint)}</output>
                <span className={ui.hint}>{hint as string}</span>
              </div>
            ))}
          </div>
        </div>

        <div className={ui.fieldWide}>
          <label className={ui.label} htmlFor="imcpo-memo">
            비고
          </label>
          <textarea id="imcpo-memo" className={ui.textarea} rows={2} value={memo} onChange={(e) => {
            setMemo(e.target.value)
            setMemoTouched(true)
            setDirty(true)
          }} />
        </div>
      </div>
    </Modal>
  )
}
