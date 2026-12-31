/**
 * 입력창 시트 (팀장님 2026-12-10) — 등록창·수정창 안의 표 입력을 엑셀처럼. ReactGrid 4 한 장.
 * 원칙: `TMS 업데이트 프로젝트\neotms 시트 만들기 기본 원칙.md` 12장 '입력창 시트'.
 *
 *   - 모양: 맨 위 열 글자(A, B…) 줄 + 열 이름 줄(필수는 빨간 *) · 왼쪽 행 번호 · 눈금선 · 위쪽 수식 입력줄(주소 + 값)
 *     열 글자·행 번호는 업무 워크시트처럼 가운데 정렬·회색 바탕 (팀장님 2026-12-10)
 *   - 칸: 한 번 누르기 = 선택, 바로 치기 = 통째로 바꿈, 더블클릭·F2 = 고치기, Enter/Tab/방향키, Esc = 취소, 한글 바로 치기
 *   - 범위: 끌기·Shift+방향키 선택, Ctrl+C 범위 복사(움직이는 점선), Delete 로 여러 칸 지우기, 채우기 손잡이
 *   - 붙여넣기: 엑셀·구글 시트에서 여러 줄 → 고른 칸부터 채우고 줄이 모자라면 늘림(grow), 남는 열은 버림
 *   - 실행취소: Ctrl+Z / Ctrl+Y (Ctrl+Shift+Z) — 칸 고치기·붙여넣기·지우기·행 넣기/지우기 모두
 *   - 행: 행 번호(또는 칸) 우클릭 → 위/아래에 행 넣기 · 행 지우기. grow 면 끝에 늘 빈 줄 하나
 *   - 문제 줄(bad) 은 옅은 빨강 + 마우스를 올리면 이유
 */
import { useNavigate } from 'react-router'
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { ReactGrid, type CellChange, type CellLocation, type Column, type Id, type MenuOption, type Range, type Row } from '@silevis/reactgrid'
import '@silevis/reactgrid/styles.css'
import { parseClipboard } from '@/features/payment/settlePaste'
import { SheetCellTemplate, SheetHeaderTemplate, type SheetCell, type SheetHeaderCell } from '@/features/pmsheet/sheetCells'
import { FormulaBar } from '@/features/pmsheet/PmSheet'
import { CopyMarquee } from '@/features/pmsheet/CopyMarquee'
import { useImeTyping } from '@/features/pmsheet/imeTyping'
import pm from '@/features/pmsheet/PmSheet.module.css'
import { normalizeDay } from '@/features/payment/settlePaste'
import { CalendarPopup } from '@/shared/ui/DateField'
import { addDays, formatDateField, todayKst } from '@/shared/utils/format'
import { revealCell } from './sheetReveal'

export interface InputSheetColumn {
  key: string
  label: string
  width: number
  required?: boolean
  /** 칸 값을 고칠 때마다 다듬기 (예: 전화 하이픈). */
  normalize?: (text: string) => string
  /** 보기 전용 열 — 고치기·붙여넣기·지우기에서 빠진다. */
  readOnly?: boolean
  /** 드롭다운 목록 (팀장님 2026-12-17) — 칸을 누르면 목록에서 고른다. 붙여넣기는 목록 밖 글자도 들어가고, 그건 호출한 쪽이 걸러낸다. */
  choices?: readonly string[]
  align?: 'left' | 'center' | 'right'
  /** 날짜 열 — 값은 `YYYY-MM-DD`, 칸에는 `2026-12-10(목)`. 어떤 날짜 모양으로 쳐도 알아보고(normalizeDay),
   *  칸 양옆 ‹ › 로 하루씩, 오른쪽 달력 단추(석 달 팝오버). 못 알아본 값은 그대로 두고 빨갛게. */
  date?: boolean
  /** 칸 글자를 링크로 (프로젝트 코드 → 상세). 줄 번호를 받아 주소를 돌려준다. */
  link?: (rowIndex: number) => string | undefined
}
export interface InputSheetRow {
  key: string
  cells: string[]
}

const RH = '__rh'
const LETTER_ROW = '__letters'
const NAME_ROW = '__names'
const letter = (i: number) => String.fromCharCode(65 + i)
/** 열 글자·행 번호 모양 — 업무 워크시트(PmSheet lettersRow·행 머리)와 같은 회색·가운데 (팀장님 2026-12-10). */
const CORNER_BG = '#E8EAED'
const LETTER_BG = '#F1F3F4'
const ROWNO_BG = '#F8F9FA'
const HEAD_INK = '#5F6368'
const CENTER = { justifyContent: 'center', textAlign: 'center' } as const
const ISO = /^\d{4}-\d{2}-\d{2}$/
/** 날짜 칸 값 읽기 — 알아보면 `YYYY-MM-DD`, 아니면 그대로. */
function readSheetDay(text: string): string {
  const t = text.trim()
  if (!t) return ''
  return normalizeDay(t, Number(todayKst().slice(0, 4))) ?? t
}
const isBlankSheetRow = (r: InputSheetRow) => r.cells.every((v) => v.trim() === '')

export function InputSheet<R extends InputSheetRow>(props: {
  columns: readonly InputSheetColumn[]
  rows: R[]
  onChange: (rows: R[]) => void
  /** 새 빈 줄 (caller 의 다른 필드 — 예: 저장된 담당자 id — 를 채워 만든다). */
  makeRow: () => R
  bad?: ReadonlyMap<number, string>
  disabled?: boolean
  /** false = 줄이 늘지 않는다(저장된 목록). 기본 true — 끝에 늘 빈 줄, 붙여넣기·Enter 로 늘어남. */
  grow?: boolean
  /** false = 우클릭 행 넣기·지우기 없음 (줄이 정해진 표 — 일괄 발행). 기본 true. */
  rowMenu?: boolean
  height?: number
  emptyText?: string
  /** true = 열 이름(머리글)을 가운데 맞춤 (팀장님 2026-12-17, 번역 PO 일괄등록). */
  centerHeader?: boolean
}) {
  const { columns, rows, onChange, makeRow, disabled = false } = props
  const grow = props.grow !== false
  const navigate = useNavigate()
  const calAnchor = useRef<HTMLElement | null>(null)
  const [cal, setCal] = useState<{ r: number; c: number } | null>(null)
  const N = columns.length
  const box = useRef<HTMLDivElement>(null)
  const [focus, setFocus] = useState<{ r: number; c: number } | null>(null)
  const [ranges, setRanges] = useState<{ r0: number; r1: number; c0: number; c1: number }[]>([])
  const [fxDraft, setFxDraft] = useState<string | null>(null)
  const [widths, setWidths] = useState<Record<string, number>>({})

  /* --- 실행취소 --- */
  const past = useRef<R[][]>([])
  const future = useRef<R[][]>([])
  const latest = useRef(rows)
  useEffect(() => {
    latest.current = rows
  })
  const withTail = (next: R[]): R[] => (grow && (next.length === 0 || !isBlankSheetRow(next[next.length - 1]!)) ? [...next, makeRow()] : next)
  const commit = (next: R[]) => {
    past.current.push(latest.current)
    if (past.current.length > 100) past.current.shift()
    future.current = []
    onChange(withTail(next))
  }
  const undo = () => {
    const prev = past.current.pop()
    if (!prev) return
    future.current.push(latest.current)
    onChange(prev)
  }
  const redo = () => {
    const next = future.current.pop()
    if (!next) return
    past.current.push(latest.current)
    onChange(next)
  }

  const norm = (c: number, v: string) => {
    const col = columns[c]
    if (col?.date) return readSheetDay(v)
    return col?.normalize ? col.normalize(v) : v
  }
  const setCells = (edits: { r: number; c: number; text: string }[]) => {
    if (edits.length === 0) return
    const next = rows.map((row) => ({ ...row, cells: [...row.cells] }))
    for (const e of edits) {
      if (e.c < 0 || e.c >= N || columns[e.c]!.readOnly) continue
      if (e.r >= next.length) {
        if (!grow) continue
        while (next.length <= e.r) next.push({ ...makeRow() })
      }
      next[e.r]!.cells[e.c] = norm(e.c, e.text)
    }
    commit(next)
  }

  /* --- ReactGrid 칸 --- */
  const rowIndex = useMemo(() => new Map(rows.map((r, i) => [r.key, i])), [rows])
  const gridColumns: Column[] = [
    { columnId: RH, width: 40 },
    ...columns.map((c) => ({ columnId: c.key, width: widths[c.key] ?? c.width, resizable: true })),
  ]
  const head = (text: string, extra?: Partial<SheetHeaderCell>): SheetHeaderCell => ({ type: 'sheetHeader', text, nonEditable: true, ...extra })
  const gridRows: Row<SheetCell | SheetHeaderCell>[] = [
    {
      rowId: LETTER_ROW,
      height: 20,
      cells: [
        head('', { style: { background: CORNER_BG } }),
        ...columns.map((_, i) => head(letter(i), { inner: { ...CENTER, color: HEAD_INK, fontSize: 11, fontWeight: 400 }, style: { background: LETTER_BG } })),
      ],
    },
    {
      rowId: NAME_ROW,
      height: 26,
      cells: [
        head('', { style: { background: ROWNO_BG } }),
        ...columns.map((c) => head(c.label, { required: c.required, ...(props.centerHeader ? { inner: { ...CENTER } } : {}) })),
      ],
    },
    ...rows.map((row, r) => {
      const problem = props.bad?.get(r)
      return {
        rowId: row.key,
        height: 26,
        cells: [
          head(String(r + 1), { inner: { ...CENTER, color: problem ? '#d93025' : HEAD_INK, fontSize: 11, fontWeight: 400 }, style: { background: problem ? '#FCE8E6' : ROWNO_BG } }),
          ...row.cells.map((v, c): SheetCell => {
            const col = columns[c]!
            const locked = disabled || !!col.readOnly
            const cell: SheetCell = {
              type: 'sheet',
              text: v,
              nonEditable: locked,
              tooltip: problem,
              ...(col.choices && !locked ? { choices: [...col.choices] } : {}),
              style: problem ? { background: '#fdecea' } : col.readOnly ? { background: '#f8f9fa' } : undefined,
              inner: col.align ? { justifyContent: col.align === 'right' ? 'flex-end' : col.align === 'center' ? 'center' : 'flex-start', textAlign: col.align } : undefined,
            }
            const href = col.link?.(r)
            if (href) {
              cell.href = href
              cell.internal = true
              cell.onNavigate = (h) => void navigate(h)
            }
            if (col.date) {
              const iso = ISO.test(v) ? v : null
              cell.text = iso ? formatDateField(iso) : v
              cell.raw = v
              if (v && !iso) {
                cell.style = { background: '#fdecea' }
                cell.tooltip = '날짜로 알아보지 못했습니다 — 예: 12/10, 20261210, 2026-12-10'
              }
              if (!locked) {
                const base = iso ?? todayKst()
                cell.step = {
                  title: col.label,
                  onPrev: () => setCells([{ r, c, text: addDays(base, -1) }]),
                  onNext: () => setCells([{ r, c, text: addDays(base, 1) }]),
                }
                cell.stepShown = focus?.r === r && focus.c === c
                cell.onCalendar = (el) => {
                  calAnchor.current = el
                  setCal((p) => (p && p.r === r && p.c === c ? null : { r, c }))
                }
              }
            }
            return cell
          }),
        ],
      }
    }),
  ]

  const locOf = (l: CellLocation) => {
    const r = rowIndex.get(String(l.rowId))
    const c = columns.findIndex((col) => col.key === String(l.columnId))
    return r === undefined || c < 0 ? null : { r, c }
  }
  const onCellsChanged = (changes: CellChange<SheetCell>[]) => {
    const edits: { r: number; c: number; text: string }[] = []
    for (const ch of changes) {
      const at = locOf({ rowId: ch.rowId, columnId: ch.columnId })
      if (at) edits.push({ ...at, text: ch.newCell.text ?? '' })
    }
    setCells(edits)
  }
  const onSelectionChanged = (rs: Range[]) => {
    const out: typeof ranges = []
    for (const rg of rs) {
      const rIdx = rg.rows.map((x) => rowIndex.get(String(x.rowId))).filter((x): x is number => x !== undefined)
      const cIdx = rg.columns.map((x) => columns.findIndex((c) => c.key === String(x.columnId))).filter((x) => x >= 0)
      if (rIdx.length && cIdx.length) out.push({ r0: Math.min(...rIdx), r1: Math.max(...rIdx), c0: Math.min(...cIdx), c1: Math.max(...cIdx) })
    }
    setRanges(out)
  }

  /* --- 붙여넣기 (줄 늘리기) · 지우기 · 실행취소 --- */
  const editingInput = (t: EventTarget | null) => t instanceof HTMLInputElement && !t.classList.contains('rg-hidden-element')
  const onPasteCapture = (e: ClipboardEvent<HTMLDivElement>) => {
    if (disabled || !focus) return
    const text = e.clipboardData.getData('text/plain')
    // 칸을 고치는 중 한 줄짜리 글은 그 입력칸에 보통 붙여넣기
    if (editingInput(e.target) && !/[\t\n]/.test(text.replace(/\r?\n+$/, ''))) return
    e.preventDefault()
    e.stopPropagation()
    const data = parseClipboard(text)
    // Ctrl 로 여러 곳을 골랐으면 마지막에 고른 곳에 붙인다 (팀장님 2026-12-31).
    const last = ranges[ranges.length - 1]
    const start = last ? { r: last.r0, c: last.c0 } : focus
    const edits: { r: number; c: number; text: string }[] = []
    data.forEach((cells, i) => cells.forEach((v, j) => edits.push({ r: start.r + i, c: start.c + j, text: v.trim() })))
    setCells(edits)
  }
  const clearSelection = () => {
    const rs = ranges.length ? ranges : focus ? [{ r0: focus.r, r1: focus.r, c0: focus.c, c1: focus.c }] : []
    const edits: { r: number; c: number; text: string }[] = []
    for (const rg of rs) for (let r = rg.r0; r <= rg.r1; r++) for (let c = rg.c0; c <= rg.c1; c++) if (rows[r]?.cells[c] && !columns[c]?.readOnly) edits.push({ r, c, text: '' })
    setCells(edits)
  }
  const ime = useImeTyping(box, {
    canStart: () => !disabled && focus !== null && !columns[focus.c]?.readOnly,
    commit: (text) => {
      if (focus) setCells([{ r: focus.r, c: focus.c, text }])
    },
  })
  const onKeyDownCapture = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (ime.current || disabled) return
    if (editingInput(e.target)) return
    const k = e.key.toLowerCase()
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === 'z' || k === 'ㅋ')) {
      e.preventDefault()
      e.stopPropagation()
      if (e.shiftKey) redo()
      else undo()
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === 'y' || k === 'ㅛ')) {
      e.preventDefault()
      e.stopPropagation()
      redo()
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.altKey) {
      e.preventDefault()
      e.stopPropagation()
      clearSelection()
    }
  }

  /* --- 행 넣기·지우기 (우클릭) --- */
  const rowsOfIds = (ids: Id[], rangesSel: CellLocation[][]) => {
    const set = new Set<number>()
    for (const id of ids) {
      const i = rowIndex.get(String(id))
      if (i !== undefined) set.add(i)
    }
    for (const rg of rangesSel) for (const l of rg) {
      const i = rowIndex.get(String(l.rowId))
      if (i !== undefined) set.add(i)
    }
    if (set.size === 0 && focus) set.add(focus.r)
    return [...set].sort((a, b) => a - b)
  }
  const onContextMenu = (rowIds: Id[], _cols: Id[], _mode: unknown, options: MenuOption[], sel: CellLocation[][]): MenuOption[] => {
    if (disabled || props.rowMenu === false) return options
    const picked = rowsOfIds(rowIds, sel)
    if (picked.length === 0) return options
    const first = picked[0]!
    const last = picked[picked.length - 1]!
    const insertAt = (at: number) => {
      const next = [...rows]
      next.splice(at, 0, ...picked.map(() => makeRow()))
      commit(next)
    }
    return [
      ...options,
      { id: 'rowAbove', label: `위에 행 ${String(picked.length)}개 넣기`, handler: () => insertAt(first) },
      { id: 'rowBelow', label: `아래에 행 ${String(picked.length)}개 넣기`, handler: () => insertAt(last + 1) },
      { id: 'rowDelete', label: `행 ${String(picked.length)}개 지우기 (${String(first + 1)}${picked.length > 1 ? `~${String(last + 1)}` : ''}행)`, handler: () => commit(rows.filter((_, i) => !picked.includes(i))) },
    ]
  }

  const fxRaw = focus ? (rows[focus.r]?.cells[focus.c] ?? '') : ''
  const fxValue = focus && columns[focus.c]?.date && ISO.test(fxRaw) ? formatDateField(fxRaw) : fxRaw
  const calValue = cal ? (rows[cal.r]?.cells[cal.c] ?? '') : ''
  return (
    <div>
      <FormulaBar
        address={focus ? `${letter(focus.c)}${String(focus.r + 1)}` : ''}
        value={fxValue}
        editable={!disabled && focus !== null && !columns[focus.c]?.readOnly}
        draft={fxDraft}
        onDraft={setFxDraft}
        onCancel={() => setFxDraft(null)}
        onCommit={(text) => {
          setFxDraft(null)
          if (focus) setCells([{ r: focus.r, c: focus.c, text }])
        }}
      />
      <div
        ref={box}
        className={pm.gridWrap}
        style={{ height: props.height ?? 260, minHeight: 0, maxHeight: 'none', border: '1px solid #dadce0' }}
        onPasteCapture={onPasteCapture}
        onKeyDownCapture={onKeyDownCapture}
      >
        <ReactGrid
          rows={gridRows}
          columns={gridColumns}
          customCellTemplates={{ sheet: new SheetCellTemplate(), sheetHeader: new SheetHeaderTemplate() }}
          onCellsChanged={onCellsChanged as unknown as (changes: CellChange[]) => void}
          onFocusLocationChanged={(l) => {
            setFxDraft(null)
            setFocus(locOf(l))
            // 시트 상자가 창 밖으로 숨지 않게 — 시트 안 굴림은 ReactGrid 가 한다 (팀장님 2026-12-10, sheetReveal 규칙).
            revealCell(box.current)
          }}
          onSelectionChanged={onSelectionChanged}
          onContextMenu={onContextMenu as never}
          onColumnResized={(id: Id, width: number) => setWidths((w) => ({ ...w, [String(id)]: Math.max(40, Math.round(width)) }))}
          stickyTopRows={2}
          stickyLeftColumns={1}
          enableRangeSelection
          enableRowSelection
          enableFillHandle
          enableColumnResizeOnAllHeaders
        />
        <CopyMarquee />
        {cal ? (
          <CalendarPopup
            key={`${String(cal.r)}:${String(cal.c)}`}
            anchor={calAnchor}
            value={ISO.test(calValue) ? calValue : ''}
            onPick={(next) => {
              setCal(null)
              setCells([{ r: cal.r, c: cal.c, text: next }])
            }}
            onClose={() => setCal(null)}
          />
        ) : null}
        {rows.length === 0 ? <div style={{ padding: '10px 12px', color: '#888', fontSize: 13 }}>{props.emptyText ?? '줄이 없습니다.'}</div> : null}
      </div>
    </div>
  )
}

