/**
 * 대시보드(IMC) 시트 — 팀 프로젝트 관리 현황 한 장 (팀장님 2026-12-09). IMC 업무 워크시트(ImcGrid)와 같은 ReactGrid 칸·도구모음.
 *
 *   * 칸 배치는 imcDashModel.ts. 프로젝트에서 온 칸은 보기 전용(기관명 → IMC 시트, 코드 → 프로젝트 상세).
 *   * 사람이 적는 칸(비고·메모·휴가·빈 칸·추가한 열/행)과 꾸밈·메모·열 폭·조건부 서식은 팀 문서(db/037)에 — 팀 모두가 같은 것을 본다.
 *   * 같은 팀 사람이 고친 것은 30초마다(창으로 돌아올 때도) 다시 읽어 보인다. 내가 저장하는 중이 아닐 때만 받아들이고,
 *     남이 고친 것을 받으면 실행 취소 목록을 비운다 (되돌리기가 남의 글을 지우지 않게).
 *   * 실행 취소: 모든 동작은 '바꾸기 전 → 바꾼 뒤' 로 기억하고, 되돌릴 때는 그 차이만큼 서버에 다시 쓴다.
 *   * 셀 수정 기록(db/037 imc_dash_history): 값이 바뀐 칸을 남기고, 우클릭 [수정 기록 보기]·도구모음 [최근 수정] 으로 본다.
 */
import { CopyMarquee } from '../pmsheet/CopyMarquee'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MutableRefObject } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ReactGrid, type CellChange, type CellLocation, type CellStyle, type Column, type Id, type Range, type Row } from '@silevis/reactgrid'
import '@silevis/reactgrid/styles.css'
import { SheetPresence } from '../pmsheet/SheetPresence'
import { CalendarPopup } from '@/shared/ui/DateField'
import type { PmStyle } from '@/apis/pmsheet.types'
import type { ImcExtraRow, ImcSheetFormat } from '@/apis/imcSheet.api'
import { patchImcDashFormat, postImcDashHistory } from '@/apis/imcDashboard.api'
import { askConfirm } from '@/shared/ui/dialogs'
import { ErrorNotice, SuccessNotice } from '@/shared/ui/Feedback'
import { todayKst } from '@/shared/utils/format'
import { cellLink, findUrl, boundLinkText } from '@/shared/sheetLink'
import { closeSheetPopups, focusedCellAnchor, openLinkDialog, openNoteEditor } from '@/features/pmsheet/sheetPopups'
import { SheetCellTemplate, SheetHeaderTemplate, type SheetCell, type SheetHeaderCell } from '@/features/pmsheet/sheetCells'
import { FormulaBar, Stepper } from '@/features/pmsheet/PmSheet'
import { ColorPalette } from '@/features/pmsheet/ColorPalette'
import { BorderMenu, type BorderKind } from '@/features/pmsheet/BorderMenu'
import { FreezeMenu, IconMenu } from '@/features/pmsheet/IconMenus'
import { ALIGN_ICONS, MenuGlyph, TOOL_ICONS, VALIGN_ICONS, WRAP_ICONS } from '@/features/pmsheet/menuIcons'
import { DEFAULT_SHORTCUTS, comboOf } from '@/features/pmsheet/shortcuts'
import { CondFormatModal } from '@/features/pmsheet/PmSheetModals'
import { conditionalStyle, keepDropdownColor } from '@/features/pmsheet/conditional'
import type { SheetColumn } from '@/features/pmsheet/sheetColumns'
import { useImeTyping } from '@/features/pmsheet/imeTyping'
import pm from '@/features/pmsheet/PmSheet.module.css'
import css from '@/features/imcsheet/ImcSheetView.module.css'
import { colIndexToLetter, encodeRowRefs, remapFormulaColumns } from '@/features/imcsheet/imcFormula'
import { type DashCellModel, dashKey, type DashRowModel, type DashSheetData, type DashSheetSpec } from './imcDashModel'
import { ImcDashHistoryModal } from './ImcDashHistoryModal'
import { XlsxDownloadButton } from '@/features/pmsheet/XlsxDownloadButton'
import { xlsxFileName, type XCellIn } from '@/shared/sheetXlsxModel'
import { hiddenGaps } from '@/shared/sheetHide'
import { readHiddenRowIds } from '@/shared/hiddenRowStore'
import { applyRowHide } from '@/shared/sheetHideRows'
import { applyMerges, mergeOfSelection, readMerge } from '@/shared/sheetMerge'
import { forwardHeaderContextMenu } from '@/shared/sheetHeaderMenu'
import { finalRowHeight, MIN_ROW_PX, resizeColTargets, resizeTargets, visualLines } from '@/shared/sheetRowHeight'

const RH = 'RH'
/** 화면 채움 칸의 열·줄 id 머리 (저장하지 않음). */
const FILL = '__fill:'
const LETTERS = 'letters'
const EXTRA_COL_WIDTH = 110
/** 우클릭 '행 지우기' 로 숨길 수 있는 줄 — 빈 줄. */
const BLANK_KINDS = new Set<string>(['gap', 'line'])
/** 조건부 서식을 칠하는 줄 — 프로젝트·참여인력·메모·추가 행. */
const CF_KINDS = new Set<string>(['proj', 'work', 'memo', 'extra', 'line'])

type Cells = ImcSheetFormat['cells']
interface Draft {
  cells: Cells
  cols: Record<string, number>
  /** 끌어서 정한 행 높이(행 id → px, 100% 기준). */
  rowH: Record<string, number>
  colOrder: string[]
  extraRows: ImcExtraRow[]
  hidden: string[]
  cf: ImcSheetFormat['cf'] | null
  /** 숨긴 열 — 사람별 보기(이 컴퓨터), 실행취소 됨. */
  hideCols: string[]
}
interface UndoEntry {
  label: string
  before: Draft
  after: Draft
  /** 프로젝트·작업에 저장한 고치기 — 있으면 문서 대신 이것으로 되돌리고 다시 한다. */
  run?: DashApiRun
}
interface ViewPref {
  zoom?: number
  freezeRows?: number
  freezeCols?: number
}

const hiddenColsKey = (spec: string, team: string) => `neotms.${spec}Dash.hiddenCols.${team}`
function readHiddenCols(spec: string, team: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(hiddenColsKey(spec, team)) ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}
const clean = (s: PmStyle): PmStyle => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== null && v !== undefined && v !== false)) as PmStyle
const fromServer = (f: ImcSheetFormat, team: string, spec: DashSheetSpec): Draft => ({
  cells: { ...(f.cells ?? {}) },
  cols: { ...(f.cols ?? {}) },
  rowH: { ...(f.rowH ?? {}) },
  colOrder: spec.normalizeCols(f.colOrder),
  extraRows: [...(f.extraRows ?? [])],
  hidden: [...(f.hiddenRows ?? [])],
  cf: f.cf ?? null,
  hideCols: readHiddenCols(spec.id, team),
})
/** 서버와 견줄 몫 — 사람별 보기(숨긴 열)는 빼고. */
/**
 * 열쇠 순서와 상관없이 같은 글 — 서버(jsonb)는 열쇠를 제 순서로 돌려주므로, 그냥 JSON.stringify 로 견주면 내가 고친 것도
 * '다른 사람이 고친 것' 으로 보여 실행취소 기록이 지워졌다 (데일리리스트 확인 중 발견, 2026-12-15).
 */
const stable = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(stable) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])])) : v
const sameValue = (a: unknown, b: unknown) => a === b || JSON.stringify(stable(a)) === JSON.stringify(stable(b))
/** 공유 몫이 같은가. 칸이 아주 많은 시트(카카오 6만 칸)라 전체를 글자로 바꾸지 않고, 같은 객체인 칸은 건너뛴다. */
function sameShared(a: Draft, b: Draft): boolean {
  if (a.cells !== b.cells) {
    const keys = Object.keys(a.cells)
    if (keys.length !== Object.keys(b.cells).length) return false
    for (const k of keys) {
      const x = a.cells[k]
      const y = b.cells[k]
      if (x === y) continue
      if (!x || !y || x.v !== y.v || x.n !== y.n || ((x.s || y.s) && !sameValue(x.s, y.s))) return false
    }
  }
  return (['cols', 'rowH', 'colOrder', 'extraRows', 'hidden', 'cf'] as const).every((k) => sameValue(a[k] ?? null, b[k] ?? null))
}
function nextColId(order: readonly string[]): string {
  let n = 1
  const set = new Set(order)
  while (set.has(`x${String(n)}`)) n++
  return `x${String(n)}`
}
function nextExtraRowId(extras: readonly ImcExtraRow[]): string {
  let n = 1
  const set = new Set(extras.map((e) => e.id))
  while (set.has(`ex:${String(n)}`)) n++
  return `ex:${String(n)}`
}

function toCellStyle(st: PmStyle): CellStyle {
  const out: Record<string, unknown> = {}
  if (st.bg) out.background = st.bg
  if (st.fg) out.color = st.fg
  if (st.border && st.border !== 'none' && st.borderSides) {
    const b = { color: st.borderColor ?? '#000000', width: st.border === 'thick' ? '2px' : '1px', style: 'solid' }
    const border: Record<string, unknown> = {}
    if (st.borderSides.includes('t')) border.top = b
    if (st.borderSides.includes('b')) border.bottom = b
    if (st.borderSides.includes('l')) border.left = b
    if (st.borderSides.includes('r')) border.right = b
    out.border = border
  }
  return out as CellStyle
}
function innerStyle(st: PmStyle): CSSProperties {
  const out: CSSProperties = {}
  if (st.bold) out.fontWeight = 700
  if (st.italic) out.fontStyle = 'italic'
  const deco = [st.underline ? 'underline' : '', st.strike ? 'line-through' : ''].filter(Boolean).join(' ')
  if (deco) out.textDecoration = deco
  if (st.size) out.fontSize = `calc(${String(st.size)}px * var(--pm-zoom, 1))`
  if (st.align) {
    out.justifyContent = st.align === 'left' ? 'flex-start' : st.align === 'center' ? 'center' : 'flex-end'
    out.textAlign = st.align
  }
  if (st.valign) out.alignItems = st.valign === 'top' ? 'flex-start' : st.valign === 'middle' ? 'center' : 'flex-end'
  return out
}

/** 칸 단추·한 번 누르기 동작 (데일리리스트 2026-12-15) — 화면이 창을 열고, 고른 값은 api.writeKeys 로 쓴다. */
export interface DashCellAction {
  rowId: string
  col: string
  action: string
  x: number
  y: number
  /** 지금 문서의 칸 값 (열쇠 → 값). */
  values: Readonly<Record<string, string>>
  /** 우클릭 메뉴 항목에서 부른 때 — 고른 칸들 (고른 범위가 없으면 우클릭한 칸). */
  cells?: { rowId: string; col: string }[]
}
export interface DashGridApi {
  /** 열쇠(행:열 또는 숨은 열쇠) 값을 한 번에 — 실행취소 한 단계. 빈 글은 지운다. */
  writeKeys: (label: string, values: Record<string, string>, opts?: { quiet?: boolean }) => void
  /** 지금 문서의 칸 값 (창을 띄운 사이 바뀌었는지 볼 때). */
  readValues: () => Record<string, string>
}
/** 행 우클릭 메뉴에 더 넣는 항목 (데일리리스트 PR생성·JOB생성, 2026-12-17) — 누르면 onCellAction 으로 간다. */
export type DashRowMenuItems = (rowId: string, values: Readonly<Record<string, string>>, col: string, rowIds: readonly string[]) => { label: string; action: string; disabled?: boolean }[]
/** 한 칸을 직접 쳐서 고친 직후 (붙여넣기·여러 칸 제외) — 화면이 창을 띄울 때 쓴다. */
export type DashTypedEdit = (edit: { rowId: string; col: string; text: string; before: string }, values: Readonly<Record<string, string>>) => void

/** 화면이 더한 줄 메뉴 항목의 아이콘 (팀장님 2026-12-23). 없는 동작은 빈 자리만. */
const ROW_ACTION_ICON: Record<string, keyof typeof TOOL_ICONS> = { create: 'taskNew', 'take-mine': 'takeIn', translated: 'translated', delivered: 'delivered' }
const rowGlyph = (name: keyof typeof TOOL_ICONS | undefined, off = false) => (
  <span aria-hidden="true" style={{ display: 'inline-block', width: 16, marginRight: 7, verticalAlign: '-3px', filter: off ? 'grayscale(1)' : undefined, opacity: off ? 0.45 : 1 }}>
    {name ? TOOL_ICONS[name] : null}
  </span>
)

export interface DashApiRun {
  undo: () => Promise<void>
  redo: () => Promise<void>
}
export interface DashApiEdit {
  rowId: string
  field: string
  text: string
}
/** 저장하고 되돌리는 방법을 돌려준다. 바뀐 것이 없으면 null, 못 하면 throw. */
export type DashApiEditor = (edits: DashApiEdit[]) => Promise<DashApiRun | null>

export function ImcDashGrid({
  data,
  dataUpdatedAt,
  incl,
  spec,
  onCellAction,
  apiRef,
  rowMenuItems,
  onTypedEdit,
  onApiEdit,
}: {
  data: DashSheetData
  dataUpdatedAt: number
  incl: boolean
  spec: DashSheetSpec
  onCellAction?: (a: DashCellAction) => void
  apiRef?: MutableRefObject<DashGridApi | null>
  rowMenuItems?: DashRowMenuItems
  onTypedEdit?: DashTypedEdit
  onApiEdit?: DashApiEditor
}) {
  const VIEW_KEY = `neotms.${spec.id}Dash.view`
  const navigate = useNavigate()
  const qc = useQueryClient()
  const team = data.team
  const mayEdit = data.mayEdit
  const [error, setError] = useState<unknown>(null)
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(null), 3000)
    return () => window.clearTimeout(t)
  }, [notice])

  const [st, setSt] = useState<Draft>(() => fromServer(data.format, team, spec))
  const stRef = useRef<Draft>(st)
  const setAll = (next: Draft) => {
    stRef.current = next
    setSt(next)
  }
  /** 방금 붙여넣었는가 — 붙여넣은 한 칸은 '직접 쳐서 고친 것' 이 아니다 (onTypedEdit 이 창을 띄우지 않게). */
  const pastedRef = useRef(false)
  useEffect(() => {
    let timer = 0
    const onPaste = () => {
      pastedRef.current = true
      window.clearTimeout(timer)
      timer = window.setTimeout(() => (pastedRef.current = false), 1500)
    }
    document.addEventListener('paste', onPaste, true)
    return () => {
      document.removeEventListener('paste', onPaste, true)
      window.clearTimeout(timer)
    }
  }, [])
  const pasteJustNow = () => pastedRef.current
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([])
  const [redoStack, setRedoStack] = useState<UndoEntry[]>([])
  /** 저장 중인 요청 수 — 0 일 때만 서버에서 새로 읽은 것을 받아들인다. */
  const pending = useRef(0)
  /** 마지막 저장이 끝난 때 — 이보다 먼저 읽은 서버 값은 내 저장 전 것이라 받지 않는다. */
  const savedAt = useRef(0)
  /** 마지막으로 서버와 맞춘 공유 몫 — 새로 읽은 것이 이것과 다르면 다른 사람이 고친 것. */
  const lastShared = useRef(st)
  const recordNext = useRef(false)
  const lastCells = useRef<Map<string, { v: string; addr: string }> | null>(null)

  // 같은 팀 사람이 고친 것 받기 (팀장님 2026-12-09 '다른 사람의 수정도 내가 볼 수 있게').
  // 내가 저장하는 중이면 잠깐 뒤에 다시 본다 — 저장 중인 칸을 옛 값으로 덮지 않게.
  const [syncTick, setSyncTick] = useState(0)
  const seenFormat = useRef<ImcSheetFormat | null>(data.format)
  useEffect(() => {
    if (pending.current > 0) {
      const t = window.setTimeout(() => setSyncTick((n) => n + 1), 1500)
      return () => window.clearTimeout(t)
    }
    // 내 저장 전에 읽은 값 — 저장 뒤 새로 읽을 때까지 기다린다.
    if (dataUpdatedAt < savedAt.current) return
    // 내용이 그대로면 큰 시트를 다시 견주지 않는다.
    if (data.format === seenFormat.current) return
    seenFormat.current = data.format
    const server = fromServer(data.format, team, spec)
    if (sameShared(server, lastShared.current)) return
    lastShared.current = server
    if (sameShared(server, stRef.current)) return
    const next = { ...server, hideCols: stRef.current.hideCols }
    stRef.current = next
    setSt(next)
    setUndoStack([])
    setRedoStack([])
    setNotice(`${data.updatedByName ?? '팀원'} 님이 고친 내용을 받았습니다${data.updatedAt ? ` (${data.updatedAt.slice(5, 16)})` : ''}.`)
    // dataUpdatedAt 이 바뀔 때(새로 읽음)와 저장 뒤 다시 볼 때만.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataUpdatedAt, syncTick])

  const [view, setView] = useState<ViewPref>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}') as ViewPref
      return { freezeCols: spec.defaultFreezeCols, freezeRows: spec.defaultFreezeRows, ...saved }
    } catch {
      return { freezeCols: spec.defaultFreezeCols, freezeRows: spec.defaultFreezeRows }
    }
  })
  const saveView = (v: ViewPref) => {
    setView(v)
    localStorage.setItem(VIEW_KEY, JSON.stringify(v))
  }
  const zoom = view.zoom ?? 100
  const z = zoom / 100

  /* --- 저장 --- */
  const persist = (from: Draft, to: Draft) => {
    const cells: Record<string, Cells[string] | null> = {}
    for (const k of new Set([...Object.keys(from.cells), ...Object.keys(to.cells)])) {
      if (from.cells[k] !== to.cells[k] && JSON.stringify(from.cells[k] ?? null) !== JSON.stringify(to.cells[k] ?? null)) cells[k] = to.cells[k] ?? null
    }
    const cols: Record<string, number | null> = {}
    for (const k of new Set([...Object.keys(from.cols), ...Object.keys(to.cols)])) if (from.cols[k] !== to.cols[k]) cols[k] = to.cols[k] ?? null
    const rowH: Record<string, number | null> = {}
    for (const k of new Set([...Object.keys(from.rowH), ...Object.keys(to.rowH)])) if (from.rowH[k] !== to.rowH[k]) rowH[k] = to.rowH[k] ?? null
    const orderChanged = JSON.stringify(from.colOrder) !== JSON.stringify(to.colOrder)
    const extraChanged = JSON.stringify(from.extraRows) !== JSON.stringify(to.extraRows)
    const hiddenChanged = JSON.stringify(from.hidden) !== JSON.stringify(to.hidden)
    const cfChanged = JSON.stringify(from.cf) !== JSON.stringify(to.cf)
    if (JSON.stringify(from.hideCols) !== JSON.stringify(to.hideCols)) localStorage.setItem(hiddenColsKey(spec.id, team), JSON.stringify(to.hideCols))
    if (Object.keys(cells).length === 0 && Object.keys(cols).length === 0 && Object.keys(rowH).length === 0 && !orderChanged && !extraChanged && !hiddenChanged && !cfChanged) return
    lastShared.current = to
    pending.current += 1
    patchImcDashFormat(
      team,
      {
      ...(Object.keys(cells).length > 0 ? { cells: cells as Record<string, { s?: Record<string, string | number | boolean | null>; n?: string; v?: string } | null> } : {}),
      ...(Object.keys(cols).length > 0 ? { cols } : {}),
      ...(Object.keys(rowH).length > 0 ? { rowH } : {}),
      ...(orderChanged ? { colOrder: to.colOrder } : {}),
      ...(extraChanged ? { extraRows: to.extraRows } : {}),
      ...(hiddenChanged ? { hiddenRows: to.hidden } : {}),
      ...(cfChanged ? { cf: to.cf ?? null } : {}),
      },
      spec.apiBase,
    )
      .catch((err: unknown) => {
        // 저장이 안 됐으면 다음에 읽은 서버 값으로 되돌린다.
        seenFormat.current = null
        setError(err)
      })
      .finally(() => {
        pending.current -= 1
        if (pending.current === 0) {
          savedAt.current = Date.now()
          void qc.invalidateQueries({ queryKey: spec.queryKey })
        }
      })
  }
  const copyDraft = (d: Draft): Draft => ({
    cells: { ...d.cells },
    cols: { ...d.cols },
    rowH: { ...d.rowH },
    colOrder: [...d.colOrder],
    extraRows: d.extraRows.map((x) => ({ ...x })),
    hidden: [...d.hidden],
    cf: d.cf,
    hideCols: [...d.hideCols],
  })
  const act = (label: string, change: (d: Draft) => void, opts?: { quiet?: boolean }) => {
    if (!mayEdit) return
    const before = stRef.current
    const d = copyDraft(before)
    change(d)
    setAll(d)
    persist(before, d)
    recordNext.current = true
    // quiet = 실행취소 목록에 올리지 않는다 (프로젝트·작업을 만든 기록 — 되돌리면 같은 프로젝트를 또 만들게 된다).
    if (!opts?.quiet) {
      // 칸이 아주 많은 시트(카카오)는 사본이 커서 단계 수를 줄인다.
      setUndoStack((u) => [...u.slice(Object.keys(before.cells).length > 5000 ? -29 : -99), { label, before, after: d }])
      setRedoStack([])
    }
    setError(null)
  }
  const restore = (target: Draft) => {
    const cur = stRef.current
    // 되돌려도 지워지면 안 되는 열쇠 (데일리리스트의 프로젝트 연결) — 지금 값을 그대로 지킨다.
    if (spec.stickyKey) {
      const keep = spec.stickyKey
      target = { ...target, cells: { ...target.cells } }
      for (const k of Object.keys(target.cells)) if (keep(k) && !(k in cur.cells)) delete target.cells[k]
      for (const [k, c] of Object.entries(cur.cells)) if (keep(k)) target.cells[k] = c
    }
    setAll(target)
    persist(cur, target)
    recordNext.current = true
  }
  const undo = () => {
    const e = undoStack[undoStack.length - 1]
    if (!e) return
    if (e.run) void e.run.undo().catch((err: unknown) => setError(err))
    else restore(e.before)
    setUndoStack(undoStack.slice(0, -1))
    setRedoStack([...redoStack, e])
    setNotice(`실행 취소: ${e.label}`)
  }
  const redo = () => {
    const e = redoStack[redoStack.length - 1]
    if (!e) return
    if (e.run) void e.run.redo().catch((err: unknown) => setError(err))
    else restore(e.after)
    setRedoStack(redoStack.slice(0, -1))
    setUndoStack([...undoStack, e])
    setNotice(`다시 실행: ${e.label}`)
  }

  /* --- 칸 배치 --- */
  const values = useMemo(() => {
    const out: Record<string, string> = {}
    for (const [k, c] of Object.entries(st.cells)) if (c.v !== undefined && c.v !== '') out[k] = c.v
    return out
  }, [st.cells])
  const model = useMemo(
    () =>
      spec.build({
        incl,
        mayEdit,
        colOrder: st.colOrder,
        extraRows: st.extraRows,
        hiddenRows: st.hidden,
        values,
      }),
    [spec, incl, mayEdit, st.colOrder, st.extraRows, st.hidden, values],
  )
  const fullCols = st.colOrder
  const hideSet = new Set(st.hideCols)
  const sheetCols = hideSet.size > 0 ? fullCols.filter((c) => !hideSet.has(c)) : fullCols
  const rowById = useMemo(() => new Map(model.map((r) => [r.id, r])), [model])
  const rowNo = useMemo(() => new Map(model.map((r, i) => [r.id, r.no ?? i + 1])), [model])
  const colLetterOf = (c: string) => {
    const i = fullCols.indexOf(c)
    return i >= 0 ? colIndexToLetter(i) : c
  }

  // 셀 수정 기록 — 동작·실행취소·재실행으로 값이 바뀐 칸만 (db/037 imc_dash_history).
  useEffect(() => {
    const map = new Map<string, { v: string; addr: string }>()
    model.forEach((row, i) => {
      for (const c of fullCols) {
        const cell = row.cells[c]
        if (!cell?.editable || cell.api) continue
        map.set(dashKey(row, c), { v: cell.raw ?? cell.text, addr: `${colIndexToLetter(fullCols.indexOf(c))}${String(row.no ?? i + 1)}` })
      }
    })
    const prev = lastCells.current
    lastCells.current = map
    const want = recordNext.current
    recordNext.current = false
    if (!want || !prev || !mayEdit) return
    const out: { key: string; addr: string; old: string; new: string }[] = []
    for (const [k, now] of map) {
      const was = prev.get(k)?.v ?? ''
      if (was !== now.v) out.push({ key: k, addr: now.addr, old: was, new: now.v })
    }
    if (out.length === 0 || out.length > 500) return
    void postImcDashHistory(team, out, spec.apiBase).catch(() => undefined)
  }, [model, fullCols, mayEdit, team, spec.apiBase])

  const styleAt = (row: DashRowModel, col: string): PmStyle => {
    const m = row.cells[col]
    const own = (st.cells[dashKey(row, col)]?.s ?? {}) as PmStyle
    const out: PmStyle = { ...(m?.base ?? {}), ...clean(own) }
    if (m?.bad && !own.fg) out.fg = '#C00000'
    return out
  }

  /* --- 고른 칸 --- */
  const [focus, setFocus] = useState<{ rowId: string; col: string } | null>(null)
  const [ranges, setRanges] = useState<{ rowIds: string[]; cols: string[] }[]>([])
  const [fxDraft, setFxDraft] = useState<{ key: string; text: string } | null>(null)
  const ownerCol = (row: DashRowModel, col: string): string => {
    let owner = col
    let span = 0
    for (const c of fullCols) {
      const m = row.cells[c]
      if (span > 0) {
        span--
        if (c === col) return owner
        continue
      }
      owner = c
      span = (m?.colspan ?? 1) - 1
      if (c === col) return c
    }
    return col
  }
  const onFocusLocationChanged = (loc: CellLocation) => {
    const rowId = String(loc.rowId)
    const col = String(loc.columnId)
    setFxDraft(null)
    if (col === RH || rowId === LETTERS || !rowById.has(rowId) || col.startsWith(FILL)) {
      setFocus(null)
      return
    }
    setFocus({ rowId, col: ownerCol(rowById.get(rowId)!, col) })
  }
  const onSelectionChanged = (rs: Range[]) => {
    setRanges(
      rs.map((r) => ({
        rowIds: r.rows.map((x) => String(x.rowId)).filter((id) => rowById.has(id)),
        cols: r.columns.some((c) => String(c.columnId) === RH) ? [...sheetCols] : r.columns.map((c) => String(c.columnId)).filter((c) => c !== RH && !c.startsWith(FILL)),
      })),
    )
  }
  const targets = () => {
    const out: { row: DashRowModel; col: string; t: boolean; b: boolean; l: boolean; r: boolean }[] = []
    const seen = new Set<string>()
    const list = ranges.length > 0 ? ranges : focus ? [{ rowIds: [focus.rowId], cols: [focus.col] }] : []
    for (const rg of list) {
      rg.rowIds.forEach((rid, ri) => {
        const row = rowById.get(rid)
        if (!row) return
        rg.cols.forEach((raw, ci) => {
          const col = ownerCol(row, raw)
          const k = dashKey(row, col)
          if (seen.has(k)) return
          seen.add(k)
          out.push({ row, col, t: ri === 0, b: ri === rg.rowIds.length - 1, l: ci === 0, r: ci === rg.cols.length - 1 })
        })
      })
    }
    return out
  }
  const focusRow = focus ? rowById.get(focus.rowId) : undefined
  const focusStyle: PmStyle = focusRow && focus ? styleAt(focusRow, focus.col) : {}

  /* --- 칸 값 --- */
  const setKeyValue = (d: Draft, k: string, v: string) => {
    const old = d.cells[k] ?? {}
    const next = { ...(old.s ? { s: old.s } : {}), ...(old.n ? { n: old.n } : {}), ...(v !== '' ? { v } : {}) }
    if (Object.keys(next).length === 0) delete d.cells[k]
    else d.cells[k] = next
  }
  if (apiRef)
    apiRef.current = {
      writeKeys: (label, vals, opts) => act(label, (d) => { for (const [k, v] of Object.entries(vals)) setKeyValue(d, k, v) }, opts),
      readValues: () => Object.fromEntries(Object.entries(stRef.current.cells).flatMap(([k, c]) => (c.v ? [[k, c.v]] : []))),
    }
  const writeCells = (label: string, rawEdits: { rowId: string; col: string; text: string }[]) => {
    const fixed = spec.fixEdits ? spec.fixEdits(rawEdits, values) : { edits: rawEdits }
    const apiOf = (e: { rowId: string; col: string }) => rowById.get(e.rowId)?.cells[e.col]?.api
    // 여러 칸을 한꺼번에 비우는 것(Delete·잘라내기)은 프로젝트·작업 값을 지우지 않는다 — 한 칸씩 지울 때만.
    const external = fixed.edits.filter((e) => apiOf(e) && !(fixed.edits.length > 1 && e.text === ''))
    const edits = fixed.edits.filter((e) => !apiOf(e))
    if (external.length > 0 && onApiEdit && mayEdit) {
      setError(null)
      void onApiEdit(external.map((e) => ({ rowId: e.rowId, field: apiOf(e)!, text: e.text })))
        .then((run) => {
          if (!run) return
          const same = stRef.current
          setUndoStack((u) => [...u.slice(-99), { label, before: same, after: same, run }])
          setRedoStack([])
        })
        .catch((err: unknown) => setError(err))
    }
    // 고칠 수 있는 문서 칸이 하나도 없으면 빈 실행취소를 쌓지 않는다.
    if (fixed.edits.some((e) => apiOf(e)) && !edits.some((e) => rowById.get(e.rowId)?.cells[e.col]?.free)) return
    act(label, (d) => {
      for (const [k, v] of Object.entries(fixed.keys ?? {})) setKeyValue(d, k, v)
      for (const e of edits) {
        const row = rowById.get(e.rowId)
        const cell = row?.cells[e.col]
        if (!row || !cell?.editable || !cell.free) continue
        const k = dashKey(row, e.col)
        const old = d.cells[k] ?? {}
        // 수식 주소는 행 ID 로 저장 — 프로젝트가 늘거나 줄이 끼어도 주소가 따라간다 (팀장님 2026-12-14).
        const v = e.text.trimStart().startsWith('=') ? encodeRowRefs(e.text, (n) => model.find((r, i) => (r.no ?? i + 1) === n)?.id) : e.text
        const next = { ...(old.s ? { s: old.s } : {}), ...(old.n ? { n: old.n } : {}), ...(v !== '' ? { v } : {}) }
        if (Object.keys(next).length === 0) delete d.cells[k]
        else d.cells[k] = next
      }
    })
  }
  const onCellsChanged = (changes: CellChange<SheetCell>[]) => {
    const edits = changes.filter((c) => String(c.columnId) !== RH && !String(c.columnId).startsWith(FILL) && !String(c.rowId).startsWith(FILL)).map((c) => ({ rowId: String(c.rowId), col: String(c.columnId), text: c.newCell.text ?? '' }))
    if (edits.length > 0) writeCells(edits.length > 1 ? `칸 ${String(edits.length)}개 고치기` : '칸 고치기', edits)
    // 한 칸을 직접 쳐서 고친 것만 (붙여넣기·여러 칸·끌어 복사·실행취소 제외).
    const only = edits.length === 1 && changes.length === 1 ? edits[0] : undefined
    if (only && onTypedEdit && !pasteJustNow()) onTypedEdit({ ...only, before: values[`${only.rowId}:${only.col}`] ?? '' }, values)
  }

  /* --- 꾸밈 --- */
  const applyStyle = (patch: PmStyle | ((t: ReturnType<typeof targets>[number], own: PmStyle) => PmStyle), label: string) => {
    const ts = targets()
    if (ts.length === 0) return
    act(label, (d) => {
      for (const t of ts) {
        const k = dashKey(t.row, t.col)
        const old = d.cells[k] ?? {}
        const own = (old.s ?? {}) as PmStyle
        const s = clean({ ...own, ...(typeof patch === 'function' ? patch(t, own) : patch) })
        const next = {
          ...(Object.keys(s).length > 0 ? { s: s as Record<string, string | number | boolean | null> } : {}),
          ...(old.n ? { n: old.n } : {}),
          ...(old.v !== undefined ? { v: old.v } : {}),
        }
        if (Object.keys(next).length === 0) delete d.cells[k]
        else d.cells[k] = next
      }
    })
  }
  const toggle = (k: 'bold' | 'italic' | 'underline' | 'strike', label: string) => applyStyle({ [k]: !focusStyle[k] }, label)
  const [borderColor, setBorderColor] = useState('#000000')
  const [borderWeight, setBorderWeight] = useState<'thin' | 'thick'>('thin')
  const applyBorder = (kind: BorderKind) => {
    if (kind === 'clear') {
      applyStyle({ border: null, borderSides: null, borderColor: null }, '테두리 지우기')
      return
    }
    const label = { all: '모든 테두리', inner: '안쪽 테두리', hInner: '가로 안쪽 테두리', vInner: '세로 안쪽 테두리', outer: '바깥 테두리', left: '왼쪽 테두리', top: '위쪽 테두리', right: '오른쪽 테두리', bottom: '아래쪽 테두리' }[kind]
    applyStyle((p, own) => {
      const pick = (sides: [boolean, string][]) => sides.filter(([on]) => on).map(([, s]) => s).join('')
      let sides: string
      if (kind === 'all') sides = 'tblr'
      else if (kind === 'inner') sides = pick([[!p.t, 't'], [!p.b, 'b'], [!p.l, 'l'], [!p.r, 'r']])
      else if (kind === 'hInner') sides = pick([[!p.t, 't'], [!p.b, 'b']])
      else if (kind === 'vInner') sides = pick([[!p.l, 'l'], [!p.r, 'r']])
      else if (kind === 'outer') sides = pick([[p.t, 't'], [p.b, 'b'], [p.l, 'l'], [p.r, 'r']])
      else {
        const edge = { left: p.l, top: p.t, right: p.r, bottom: p.b }[kind]
        if (!edge) return {}
        const side = { left: 'l', top: 't', right: 'r', bottom: 'b' }[kind]
        return { border: borderWeight, borderColor, borderSides: [...new Set(((own.borderSides ?? '') + side).split(''))].join('') }
      }
      return sides ? { border: borderWeight, borderColor, borderSides: sides } : { border: null, borderColor: null, borderSides: null }
    }, label)
  }
  const clearFormat = () => {
    const ts = targets()
    act('서식 지우기', (d) => {
      for (const t of ts) {
        const k = dashKey(t.row, t.col)
        const old = d.cells[k]
        const next = { ...(old?.n ? { n: old.n } : {}), ...(old?.v !== undefined ? { v: old.v } : {}) }
        if (Object.keys(next).length > 0) d.cells[k] = next
        else delete d.cells[k]
      }
    })
  }
  /** 칸 서식의 한 값만 바꾼다 (메모·링크) — 값·다른 꾸밈은 그대로. */
  const patchCell = (d: Draft, k: string, patch: { n?: string; link?: string | null; linkText?: string; v?: string }) => {
    const cur = d.cells[k] ?? {}
    const s: Record<string, string | number | boolean | null> = { ...(cur.s ?? {}) }
    if (patch.link !== undefined) {
      if (patch.link === null) delete s.link
      else s.link = patch.link
      if (patch.linkText === undefined) delete s.linkText
      else s.linkText = patch.linkText
    }
    const n = patch.n !== undefined ? patch.n : cur.n
    const v = patch.v !== undefined ? patch.v : cur.v
    const next = { ...(Object.keys(s).length > 0 ? { s } : {}), ...(n ? { n } : {}), ...(v !== undefined && v !== '' ? { v } : {}) }
    if (Object.keys(next).length === 0) delete d.cells[k]
    else d.cells[k] = next
  }
  useEffect(() => closeSheetPopups, [])
  const editNote = (at: { rowId: string; col: string } | null = focus, fromMenu = false) => {
    const row = at ? rowById.get(at.rowId) : undefined
    if (!mayEdit || !at || !row) return
    // 대상 칸은 상자를 열 때 묶어 둔다 — 바깥을 눌러 저장할 때 고른 칸이 이미 달라져 있다.
    const k = dashKey(row, at.col)
    openNoteEditor(st.cells[k]?.n ?? '', focusedCellAnchor(fromMenu), (text) => act(text ? '메모' : '메모 지우기', (d) => patchCell(d, k, { n: text })))
  }
  const removeNote = (rowId: string, col: string) => {
    const row = rowById.get(rowId)
    if (row) act('메모 지우기', (d) => patchCell(d, dashKey(row, col), { n: '' }))
  }
  const linkOfKey = (k: string) => {
    const v = st.cells[k]?.s?.link
    return typeof v === 'string' ? v : null
  }
  const linkTextOfKey = (k: string) => {
    const v = st.cells[k]?.s?.linkText
    return typeof v === 'string' ? v : null
  }
  const editLink = (at: { rowId: string; col: string } | null = focus, fromMenu = false) => {
    const row = at ? rowById.get(at.rowId) : undefined
    const cell = at ? row?.cells[at.col] : undefined
    if (!mayEdit || !at || !row || !cell) return
    const k = dashKey(row, at.col)
    const textEditable = !!cell.editable && !!cell.free
    openLinkDialog({
      anchor: focusedCellAnchor(fromMenu),
      text: cell.text,
      url: cellLink(cell.text, linkOfKey(k), false, linkTextOfKey(k))?.url ?? '',
      textEditable,
      onSave: (text, url) => {
        // 직접 적는 칸은 글과 링크를 한 번에, 업무 데이터에 이어진 칸은 글을 먼저 저장한다.
        const changed = textEditable && text !== cell.text
        act('링크 넣기', (d) => patchCell(d, k, { link: url, linkText: boundLinkText(changed ? text : cell.text), ...(changed ? { v: text } : {}) }))
      },
    })
  }
  const removeLink = (rowId: string, col: string, url: string) => {
    const row = rowById.get(rowId)
    if (!row) return
    const k = dashKey(row, col)
    // 사람이 넣은 링크는 지우면 끝, 자동 링크는 '지운 주소' 로 기억한다.
    const auto = findUrl(row.cells[col]?.text ?? '')
    act('링크 지우기', (d) => patchCell(d, k, { link: auto && auto.url === url ? `!${url}` : null }))
  }
  const clearValues = (): boolean => {
    const ts = targets().filter((t) => t.row.cells[t.col]?.editable)
    if (ts.length === 0) return false
    writeCells('지우기', ts.map((t) => ({ rowId: t.row.id, col: t.col, text: '' })))
    return true
  }
  const insertToday = () => {
    if (!focus || !focusRow?.cells[focus.col]?.editable) return
    writeCells('오늘 날짜', [{ rowId: focus.rowId, col: focus.col, text: todayKst() }])
  }

  /* --- 행·열 --- */
  const [menu, setMenu] = useState<{ rowId: string; x: number; y: number; col?: string; inSel?: boolean } | null>(null)
  const [colMenu, setColMenu] = useState<{ colId: string; x: number; y: number } | null>(null)
  /** 목록 칸(구분 등) — 한 번 누르면 바로 뜨는 목록 (팀장님 2026-12-14, 말풍선 추천창 금지). */
  const calAnchor = useRef<HTMLElement | null>(null)
  const [cal, setCal] = useState<{ rowId: string; col: string } | null>(null)
  const [choicePick, setChoicePick] = useState<{ rowId: string; col: string; x: number; y: number } | null>(null)
  const popRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!menu && !colMenu && !choicePick) return
    const onDown = (e: PointerEvent) => {
      if (popRef.current && popRef.current.contains(e.target as Node)) return
      setMenu(null)
      setColMenu(null)
      setChoicePick(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenu(null)
        setColMenu(null)
        setChoicePick(null)
      }
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu, colMenu, choicePick])
  const insertCol = (colId: string, where: 'left' | 'right') => {
    setColMenu(null)
    act(where === 'left' ? '왼쪽에 열 추가' : '오른쪽에 열 추가', (d) => {
      const idx = d.colOrder.indexOf(colId)
      if (idx >= 0) d.colOrder.splice(where === 'left' ? idx : idx + 1, 0, nextColId(d.colOrder))
    })
  }
  const deleteCol = (colId: string) => {
    setColMenu(null)
    if (spec.isBaseCol(colId)) return
    act('열 지우기', (d) => {
      d.colOrder = d.colOrder.filter((c) => c !== colId)
      delete d.cols[colId]
      for (const k of Object.keys(d.cells)) if (k.endsWith(`:${colId}`)) delete d.cells[k]
    })
  }
  const menuCols = (colId: string): string[] => {
    const picked = [...new Set(ranges.flatMap((r) => (r.rowIds.length >= model.length ? r.cols : [])))]
    return picked.includes(colId) ? fullCols.filter((c) => picked.includes(c)) : [colId]
  }
  const hideCols = (colId: string) => {
    setColMenu(null)
    const cs = menuCols(colId)
    if (sheetCols.length - cs.length < 1) {
      setNotice('열을 모두 숨길 수는 없습니다.')
      return
    }
    // 숨긴 열은 사람별 보기 — 고칠 수 없는 사람도 숨길 수 있게 act 를 거치지 않고 따로 기억한다.
    const before = stRef.current
    const after = { ...copyDraft(before), hideCols: [...new Set([...before.hideCols, ...cs])] }
    setAll(after)
    persist(before, after)
    setUndoStack((u) => [...u.slice(-99), { label: cs.length > 1 ? `열 ${String(cs.length)}개 숨기기` : `${colLetterOf(colId)}열 숨기기`, before, after }])
    setRedoStack([])
  }
  const showAllCols = () => {
    setColMenu(null)
    const before = stRef.current
    const after = { ...copyDraft(before), hideCols: [] }
    setAll(after)
    persist(before, after)
    setUndoStack((u) => [...u.slice(-99), { label: '숨긴 열 모두 보이기', before, after }])
    setRedoStack([])
  }
  const reorderCols = (targetColumnId: Id, columnIds: Id[], dropPosition: string) => {
    const moving = columnIds.map(String).filter((c) => c !== RH)
    if (moving.length === 0) return
    act(moving.length > 1 ? `열 ${String(moving.length)}개 옮기기` : '열 옮기기', (d) => {
      const before = [...d.colOrder]
      const ordered = before.filter((c) => moving.includes(c))
      const rest = before.filter((c) => !moving.includes(c))
      const t = String(targetColumnId)
      const ti = rest.indexOf(t)
      const at = t === RH ? 0 : ti < 0 ? rest.length : dropPosition === 'before' ? ti : ti + 1
      const after = [...rest.slice(0, at), ...ordered, ...rest.slice(at)]
      if (after.join() === before.join()) return
      d.colOrder = after
      const map: Record<string, string> = {}
      before.forEach((c, i) => {
        const j = after.indexOf(c)
        if (j !== i) map[colIndexToLetter(i)] = colIndexToLetter(j)
      })
      for (const [k, cell] of Object.entries(d.cells)) {
        if (!cell.v || !cell.v.trimStart().startsWith('=')) continue
        const v = remapFormulaColumns(cell.v, map)
        if (v !== cell.v) d.cells[k] = { ...cell, v }
      }
    })
  }
  // 줄 메뉴가 화면 아래로 잘리지 않게 실제 높이로 올린다 (항목 수가 시트마다 다르다).
  useLayoutEffect(() => {
    const el = popRef.current
    if (!menu || !el) return
    el.style.top = `${String(Math.max(8, Math.min(menu.y, window.innerHeight - el.offsetHeight - 8)))}px`
  })
  const menuRows = (rowId: string): DashRowModel[] => {
    const clicked = rowById.get(rowId)
    if (!clicked) return []
    const picked = new Set(ranges.flatMap((r) => r.rowIds))
    const list = picked.has(rowId) ? model.filter((r) => picked.has(r.id)) : [clicked]
    return list.length > 0 ? list : [clicked]
  }
  const insertRows = (rowId: string, where: 'above' | 'below') => {
    const rows = menuRows(rowId)
    const first = rows[0]
    const last = rows[rows.length - 1]
    if (!first || !last) return
    setMenu(null)
    const firstIdx = model.findIndex((r) => r.id === first.id)
    const anchor = where === 'above' ? (firstIdx > 0 ? model[firstIdx - 1]!.id : null) : last.id
    if (!anchor) return
    act(`행 ${String(rows.length)}개 넣기`, (d) => {
      let prev = anchor
      const created: ImcExtraRow[] = []
      for (let i = 0; i < rows.length; i++) {
        const id = nextExtraRowId([...d.extraRows, ...created])
        created.push({ id, after: prev })
        prev = id
      }
      for (const ex of d.extraRows) if (ex.after === anchor) ex.after = prev
      d.extraRows.push(...created)
    })
  }
  const deleteRows = (rowId: string) => {
    const rows = menuRows(rowId)
    setMenu(null)
    const blanks = rows.filter((r) => BLANK_KINDS.has(r.kind))
    const extras = rows.filter((r) => r.kind === 'extra')
    if (blanks.length + extras.length === 0) return
    act(`행 ${String(blanks.length + extras.length)}개 지우기`, (d) => {
      d.hidden = [...new Set([...d.hidden, ...blanks.map((r) => r.id)])]
      // 적는 줄(데일리리스트)은 값도 지운다 — 숨은 열쇠('<줄>:_cid' 등) 포함.
      for (const r of blanks) if (r.kind === 'line') for (const k of Object.keys(d.cells)) if (k.startsWith(`${r.id}:`)) delete d.cells[k]
      for (const ex of extras) {
        const found = d.extraRows.find((x) => x.id === ex.id)
        if (!found) continue
        for (const other of d.extraRows) if (other.after === ex.id) other.after = found.after
        d.extraRows = d.extraRows.filter((x) => x.id !== ex.id)
        for (const k of Object.keys(d.cells)) if (k.startsWith(`${ex.id}:`)) delete d.cells[k]
      }
    })
  }

  /* --- 칸 우클릭: 잘라내기·복사·붙여넣기 --- */
  const gridBox = useRef<HTMLDivElement | null>(null)
  /*
   * 보이는 화면 전체가 시트 (팀장님 2026-12-10) — 시트 창을 화면 아래 끝까지 늘리고, 내용이 모자라는 만큼
   * 오른쪽·아래에 빈 칸(고칠 수 없는 채움 칸, 저장 안 함)을 채운다. 창 크기·위쪽 내용이 바뀌면 다시 잰다.
   */
  const [box, setBox] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    const fit = () => {
      const el = gridBox.current
      if (!el) return
      const h = Math.max(320, Math.floor(window.innerHeight - el.getBoundingClientRect().top - 12))
      const w = el.clientWidth
      setBox((old) => (old && old.w === w && old.h === h ? old : { w, h }))
    }
    fit()
    window.addEventListener('resize', fit)
    const ro = new ResizeObserver(fit)
    if (gridBox.current) ro.observe(gridBox.current)
    if (gridBox.current?.parentElement) ro.observe(gridBox.current.parentElement)
    return () => {
      window.removeEventListener('resize', fit)
      ro.disconnect()
    }
  }, [])
  const menuCopy = (isCut: boolean) => {
    const m = menu
    setMenu(null)
    if (!m?.col) return
    if (m.inSel) {
      const hidden = gridBox.current?.querySelector<HTMLElement>('.rg-hidden-element')
      if (hidden) {
        hidden.focus()
        if (document.execCommand(isCut ? 'cut' : 'copy')) return
      }
    }
    const row = rowById.get(m.rowId)
    const cell = row?.cells[m.col]
    void navigator.clipboard.writeText(cell ? (cell.raw ?? cell.text) : '').then(
      () => {
        if (isCut && row && cell?.editable) writeCells('잘라내기', [{ rowId: row.id, col: m.col!, text: '' }])
        else setNotice('복사했습니다.')
      },
      () => setNotice('복사하지 못했습니다. 칸을 고르고 Ctrl+C 를 눌러 주세요.'),
    )
  }
  const menuPaste = () => {
    const m = menu
    setMenu(null)
    if (!m?.col || !mayEdit) return
    navigator.clipboard.readText().then(
      (raw) => {
        const lines = raw.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')
        const r0 = model.findIndex((r) => r.id === m.rowId)
        const c0 = sheetCols.indexOf(m.col!)
        if (r0 < 0 || c0 < 0) return
        const edits: { rowId: string; col: string; text: string }[] = []
        lines.forEach((line, i) => {
          const row = model[r0 + i]
          if (!row) return
          line.split('\t').forEach((text, j) => {
            const col = sheetCols[c0 + j]
            if (col) edits.push({ rowId: row.id, col, text })
          })
        })
        if (edits.length > 0) writeCells(edits.length > 1 ? `칸 ${String(edits.length)}개 붙여넣기` : '붙여넣기', edits)
      },
      () => setNotice('브라우저가 클립보드 읽기를 막았습니다. 칸을 고르고 Ctrl+V 를 눌러 주세요.'),
    )
  }
  const openCellMenu = (rowId: string, col: string, x: number, y: number) => {
    const row = rowById.get(rowId)
    if (!row) return
    const own = ownerCol(row, col)
    const inSel = ranges.some((r) => r.rowIds.includes(rowId) && r.cols.includes(col)) || (focus?.rowId === rowId && focus.col === own)
    if (!inSel) {
      setFocus({ rowId, col: own })
      setRanges([])
    }
    setMenu({ rowId, x, y, col: own, inSel })
  }

  /* --- 수식 중 칸 누르기 = 주소 넣기 --- */

  /* --- 한글 바로 치기 · 단축키 --- */
  const imeActive = useImeTyping(gridBox, {
    canStart: () => {
      if (!mayEdit || !focus) return false
      return !!rowById.get(focus.rowId)?.cells[focus.col]?.editable
    },
    commit: (text) => {
      if (focus) writeCells('칸 고치기', [{ rowId: focus.rowId, col: focus.col, text }])
    },
  })
  const runShortcut = (e: KeyboardEvent, stop: () => void) => {
    const combo = comboOf(e)
    if (!combo) return
    const action = combo === 'Ctrl+Shift+Z' ? 'redo' : Object.keys(DEFAULT_SHORTCUTS).find((k) => DEFAULT_SHORTCUTS[k] === combo)
    const fn: Record<string, () => void> = {
      undo,
      redo,
      bold: () => toggle('bold', '굵게'),
      italic: () => toggle('italic', '기울임'),
      underline: () => toggle('underline', '밑줄'),
      strike: () => toggle('strike', '취소선'),
      note: () => editNote(),
      link: () => editLink(),
      today: insertToday,
      alignLeft: () => applyStyle({ align: 'left' }, '왼쪽 정렬'),
      alignCenter: () => applyStyle({ align: 'center' }, '가운데 정렬'),
      alignRight: () => applyStyle({ align: 'right' }, '오른쪽 정렬'),
      clearFormat,
    }
    const f = action ? fn[action] : undefined
    if (!f) return
    e.preventDefault()
    stop()
    f()
  }
  const onKeyDownCapture = (e: React.KeyboardEvent) => {
    if (imeActive.current) return
    const t = e.target as HTMLElement
    const hidden = t.classList.contains('rg-hidden-element')
    if ((t.tagName === 'INPUT' && !hidden) || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.altKey && hidden && mayEdit) {
      if (clearValues()) {
        e.preventDefault()
        e.stopPropagation()
      }
      return
    }
    runShortcut(e.nativeEvent, () => e.stopPropagation())
  }
  const keyRunner = useRef<((e: KeyboardEvent) => void) | null>(null)
  useEffect(() => {
    keyRunner.current = (e) => {
      if (!imeActive.current) runShortcut(e, () => e.stopPropagation())
    }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.activeElement && document.activeElement !== document.body) return
      if (document.querySelector('[role="dialog"]')) return
      keyRunner.current?.(e)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /* --- 조건부 서식 --- */
  const cfColumns = useMemo((): SheetColumn[] => {
    const names: Record<string, string> = { A: '순번', B: '운영 PM', C: '최종 확인일자', D: '기관명', E: '수익률', F: '시작일', G: '종료일', H: '수주 금액', I: '원가', J: '이익', K: '프로젝트 코드' }
    const used = new Set<string>()
    return fullCols.map((c, i) => {
      // 카카오·MICE·데일리리스트는 그 시트의 머리글 — 같은 이름이 둘이면 열 문자를 붙여 [이름] 이 겹치지 않게.
      let label = (spec.colNames ? spec.colNames[c] : names[c])?.replace(/\s+/g, ' ').trim() || `${colIndexToLetter(i)}열`
      if (used.has(label)) label = `${label} (${colIndexToLetter(i)})`
      used.add(label)
      return { key: c, label, width: 100, style: {}, spec: { key: c, label, width: 100, kind: 'text', source: 'custom' } } as SheetColumn
    })
  }, [fullCols, spec])
  const cfLabels = useMemo(() => new Map(cfColumns.map((c) => [c.label, c.key])), [cfColumns])
  const [cfOpen, setCfOpen] = useState(false)
  const [hist, setHist] = useState<{ key: string; title: string } | null>(null)

  /* --- ReactGrid --- */
  const widthOf = (c: string) => st.cols[c] ?? spec.width[c] ?? EXTRA_COL_WIDTH
  const columns: Column[] = [{ columnId: RH, width: Math.round(44 * z) }, ...sheetCols.map((c) => ({ columnId: c, width: Math.round(widthOf(c) * z), resizable: true }))]
  const headCell = (text: string, extra: Partial<SheetHeaderCell> = {}): SheetHeaderCell => ({
    type: 'sheetHeader',
    text,
    inner: { justifyContent: 'center', textAlign: 'center', color: '#5F6368' },
    style: { background: '#F1F3F4' },
    ...extra,
  })
  const lettersRow: Row<SheetCell | SheetHeaderCell> = {
    rowId: LETTERS,
    height: Math.round(22 * z),
    cells: [headCell('', { style: { background: '#E8EAED' } }), ...sheetCols.map((colId) => headCell(colLetterOf(colId), { onMenu: (x, y) => setColMenu({ colId, x, y }) }))],
  }
  /**
   * 행 높이 (팀장님 2026-12-22) — 칸 안 줄바꿈(\n)·자동 줄바꿈 줄 수만큼 키워 모든 줄이 보이게 하고,
   * 끌어서 정한 높이(rowH)는 그 아래로 못 내려간다(자동 높이 우선). 제목 줄은 그대로.
   */
  const rowBaseOf = (row: DashRowModel) => Math.round((row.kind === 'title' ? 34 : row.lines && row.lines > 1 ? 6 + 18 * row.lines : 24) * z)
  const autoLinesOf = (row: DashRowModel): number => {
    let n = 1
    for (let ci = 0; ci < fullCols.length; ci++) {
      const col = fullCols[ci]!
      const m = row.cells[col]
      if (!m || !m.text || (m.down && m.down > 1) || m.across) continue
      const span = Math.max(1, m.colspan ?? 1)
      const w = fullCols.slice(ci, ci + span).reduce((a, c) => a + widthOf(c), 0) - 12
      const s = styleAt(row, col)
      n = Math.max(n, visualLines(m.text, w, s.wrap === 'wrap', s.size ?? 11))
    }
    return n
  }
  const rowHeightOf = (row: DashRowModel) => (row.kind === 'title' ? rowBaseOf(row) : finalRowHeight(rowBaseOf(row), autoLinesOf(row), st.rowH[row.id], z))
  // 칸마다 전체를 훑으면 줄이 많은 시트(카카오 2,800줄)가 멈춘다 — 한 번만 본다.
  const hasFold = model.some((r) => Object.values(r.cells).some((c) => c.fold))
  /** 칸 만들기 — `hs` 숨긴 열 (엑셀 다운로드는 빈 집합으로 모든 열을, 2026-12-09). */
  const buildRows = (hideSet: Set<string>): Row<SheetCell | SheetHeaderCell>[] => model.map((row) => {
    const n = rowNo.get(row.id) ?? 0
    const cells: (SheetCell | SheetHeaderCell)[] = [headCell(String(n), { onMenu: (x, y) => setMenu({ rowId: row.id, x, y }) })]
    let skip = 0
    /** 첫 열이 숨겨진 합친 칸 — 다음 보이는 열이 이어받는다. */
    let carry: DashCellModel | null = null
    for (let ci = 0; ci < fullCols.length; ci++) {
      const col = fullCols[ci]!
      const shown = !hideSet.has(col)
      const m: DashCellModel = carry ?? row.cells[col] ?? { text: '', editable: mayEdit, free: true, base: {} }
      carry = null
      if (skip > 0) {
        skip--
        if (shown) cells.push({ type: 'sheet', text: '', nonEditable: true })
        continue
      }
      if (!shown) {
        if (m.fold && m.colspan && m.colspan > 1) carry = { ...m, colspan: m.colspan - 1 }
        else if (m.colspan && m.colspan > 1) skip = m.colspan - 1
        continue
      }
      if (m.colspan && m.colspan > 1) skip = m.colspan - 1
      const span = m.colspan && m.colspan > 1 && hideSet.size > 0 ? fullCols.slice(ci, ci + m.colspan).filter((c) => !hideSet.has(c)).length : m.colspan
      let s = styleAt(row, col)
      if (st.cf && st.cf.rules.length > 0 && CF_KINDS.has(row.kind)) {
        const hit = conditionalStyle({
          rules: st.cf.rules,
          colKey: col,
          read: (k) => {
            const c = row.cells[k]
            const shownText = c?.text ?? ''
            const raw = c?.raw ?? shownText
            return { raw: /^-?[\d,]+(\.\d+)?%?$/.test(raw.trim()) ? raw.replace(/[,%]/g, '') : raw, shown: shownText }
          },
          defaultKind: null,
          defaultState: null,
          defaults: false,
          labels: cfLabels,
        })
        const kept = keepDropdownColor(hit, m.choiceColors?.[m.text])
        if (kept) s = { ...s, ...clean(kept) }
      }
      const f = st.cells[dashKey(row, col)]
      const cell: SheetCell = {
        type: 'sheet',
        text: m.text,
        raw: m.raw,
        nonEditable: !m.editable,
        style: toCellStyle(s),
        inner: innerStyle(s),
        wrap: s.wrap === 'wrap' || s.wrap === 'clip' ? s.wrap : null,
        note: f?.n,
        addr: `${colLetterOf(col)}${String(n)}`,
        pos: `${row.id}|${col}`,
        addrList: hasFold,
        linkStored: linkOfKey(dashKey(row, col)),
        linkText: linkTextOfKey(dashKey(row, col)),
        ...(m.looseLink ? { looseLink: true } : {}),
        ...(mayEdit ? { onLinkEdit: () => editLink({ rowId: row.id, col }), onLinkRemove: (url: string) => removeLink(row.id, col, url) } : {}),
        tooltip: m.formulaError ?? m.tip,
        colspan: span,
        // 세로로 합친 칸 (메모 A~H × 메모 줄, 팀장님 2026-12-14) — ReactGrid 가 진짜로 합친다, 엑셀 받기도 합친 칸.
        ...(m.down && m.down > 1 ? { rowspan: m.down } : {}),
        onMenu: (x, y) => openCellMenu(row.id, col, x, y),
      }
      if (m.choices && m.editable) {
        // 한 번 누르면 목록, 더블클릭하면 직접 입력 (팀장님 2026-12-14).
        const open = (x: number, y: number) => setChoicePick({ rowId: row.id, col, x, y })
        cell.onQuickPick = open
        cell.onCaret = open
        if (m.caretEdge) cell.caretEdge = true
      }
      if (m.tag) cell.badge = { text: m.tag.text, title: m.tag.title, tone: 'tag' } // 보이기만 하는 꼬리표 (데일리리스트 ⓟ ⓙ)
      if (m.complete && m.editable) {
        cell.complete = m.complete
        cell.completeMulti = m.multi
        if (m.api) {
          // 한 번 누르면 목록 (직접 치면 회색 자동완성).
          const open = (x: number, y: number) => setChoicePick({ rowId: row.id, col, x, y })
          cell.onQuickPick = open
          cell.onCaret = open
        }
      }
      if (m.date && m.editable && m.api)
        cell.onCalendar = (el) => {
          calAnchor.current = el
          setCal({ rowId: row.id, col })
        }
      if (m.quick && m.editable && onCellAction) {
        const action = m.quick
        cell.onQuickPick = (x, y) => onCellAction({ rowId: row.id, col, action, x, y, values })
      }
      if (m.buttons && m.buttons.length > 0 && mayEdit && onCellAction) {
        const [first, ...rest] = m.buttons
        cell.onOpen = () => onCellAction({ rowId: row.id, col, action: first!.action, x: 0, y: 0, values })
        cell.openLabel = first!.label
        cell.openTone = first!.tone
        cell.buttonOnly = true
        cell.moreButtons = rest.map((b) => ({ label: b.label, tone: b.tone, onClick: () => onCellAction({ rowId: row.id, col, action: b.action, x: 0, y: 0, values }) }))
      }
      if (m.fold && onCellAction) {
        const { open, action, indent } = m.fold
        cell.fold = { open, indent, onToggle: () => onCellAction({ rowId: row.id, col, action, x: 0, y: 0, values }) }
      }
      if (m.button && mayEdit && onCellAction) {
        const action = m.button.action
        cell.onOpen = () => onCellAction({ rowId: row.id, col, action, x: 0, y: 0, values })
        cell.openLabel = m.button.label
        if (m.button.only) cell.buttonOnly = true // 글 자리 없이 단추만 — 칸 맞춤대로 놓인다
      }
      if (m.copy) {
        const text = m.copy
        cell.onCopyText = () =>
          void navigator.clipboard.writeText(text).then(
            () => setNotice('경로를 복사했습니다.'),
            (err: unknown) => setError(err),
          )
      }
      if (m.href) {
        cell.href = m.href
        cell.internal = m.href.startsWith('/') // 바깥 주소는 새 탭
        cell.onNavigate = (href) => void navigate(href)
      }
      cells.push(cell)
    }
    return { rowId: row.id, height: rowHeightOf(row), ...(row.kind === 'title' ? {} : { resizable: true }), cells }
  })
  /**
   * 고정 열 경계를 넘는 합친 칸은 경계에서 둘로 나눈다 (팀장님 2026-12-14) — ReactGrid 는 고정 칸과 움직이는 칸에
   * 걸친 합친 칸을 제대로 못 그린다(가로로 넘기면 글자가 잘리고 옆 칸이 겹침). 오른쪽 조각은 같은 글·꾸밈의 보기 전용 칸.
   */
  const splitAtFreeze = (rows: Row<SheetCell | SheetHeaderCell>[], fc: number) => {
    if (fc <= 0) return rows
    return rows.map((r) => {
      let cells = r.cells
      for (let i = 1; i <= fc && i < cells.length; i++) {
        const c = cells[i]!
        if (c.type !== 'sheet' || !c.colspan || c.colspan <= 1) continue
        const end = i + c.colspan - 1
        if (end <= fc) continue
        if (cells === r.cells) cells = [...r.cells]
        cells[i] = { ...c, colspan: fc - i + 1 }
        cells[fc + 1] = { ...c, colspan: end - fc, nonEditable: true, onQuickPick: undefined, onCaret: undefined, ...(c.fold ? { text: '', fold: undefined } : {}) }
      }
      return cells === r.cells ? r : { ...r, cells }
    })
  }
  /* 행 숨기기 (팀장님 2026-12-16) — 이 컴퓨터에만. 행 번호·수식은 숨긴 줄까지 센 그대로. */
  const hiddenRowsKey = `neotms.${spec.id}Dash.hiddenRowIds.${team}`
  const [hiddenState, setHiddenState] = useState(() => ({ key: hiddenRowsKey, ids: readHiddenRowIds(hiddenRowsKey) }))
  if (hiddenState.key !== hiddenRowsKey) setHiddenState({ key: hiddenRowsKey, ids: readHiddenRowIds(hiddenRowsKey) })
  const hiddenIds = new Set(hiddenState.ids)
  const saveHiddenIds = (ids: string[]) => {
    setHiddenState({ key: hiddenRowsKey, ids })
    window.localStorage.setItem(hiddenRowsKey, JSON.stringify(ids))
  }
  const showRows = (ids: readonly string[]) => saveHiddenIds(hiddenState.ids.filter((x) => !ids.includes(x)))
  /* 셀 합치기 (팀장님 2026-12-16) — 왼쪽 위 칸 꾸밈의 merge 글자. 정렬·필터 중에는 풀어서 보인다. */
  const mergeOff = false
  const mergeAt = (rowId: string, col: string) => {
    const row = mergeOff ? undefined : model.find((r) => r.id === rowId)
    return row ? readMerge((st.cells[dashKey(row, col)]?.s as Record<string, unknown> | undefined)?.merge) : null
  }
  /** `clear` 칸에서 시작하던 합치기를 지우고 `set` 을 적는다. */
  const writeMerge = (label: string, clear: { rows: readonly string[]; cols: readonly string[] }, set: { row: string; col: string; value: string } | null) =>
    act(label, (d) => {
      const edit = (rowId: string, col: string, value: string | null) => {
        const row = model.find((r) => r.id === rowId)
        if (!row) return
        const k = dashKey(row, col)
        const old = d.cells[k] ?? {}
        const s: Record<string, string | number | boolean | null> = { ...(old.s ?? {}) }
        if (value === null) {
          if (s.merge === undefined) return
          delete s.merge
        } else s.merge = value
        const next = { ...(Object.keys(s).length > 0 ? { s } : {}), ...(old.n ? { n: old.n } : {}), ...(old.v !== undefined ? { v: old.v } : {}) }
        if (Object.keys(next).length === 0) delete d.cells[k]
        else d.cells[k] = next
      }
      for (const r of clear.rows) for (const c of clear.cols) edit(r, c, null)
      if (set) edit(set.row, set.col, set.value)
    })
  const gridRows = applyRowHide(applyMerges(splitAtFreeze(buildRows(hideSet), view.freezeCols ?? 0), ['', ...sheetCols], mergeAt, { rows: view.freezeRows ?? 0, cols: view.freezeCols ?? 0 }), hiddenIds, showRows)
  /* 숨긴 열 화살표 */
  const colGaps = hiddenGaps(fullCols, (c) => hideSet.has(c))
  const showHiddenCols = (ids: readonly string[]) => act('숨긴 열 보이기', (d) => (d.hideCols = d.hideCols.filter((c) => !ids.includes(c))))
  const letterGaps = lettersRow.cells.map((cell, i) => {
    const col = i === 0 ? undefined : sheetCols[i - 1]
    const left = col ? colGaps.before.get(col) : undefined
    const right = col ? colGaps.after.get(col) : undefined
    return left || right ? { ...(cell as SheetHeaderCell), gapLeft: left ? () => showHiddenCols(left) : undefined, gapRight: right ? () => showHiddenCols(right) : undefined } : cell
  })

  /* 채움 칸 — 보이는 화면을 다 채울 만큼의 빈 열·빈 줄 (팀장님 2026-12-10). 엑셀 다운로드에는 넣지 않는다. */
  const fillRowH = Math.round(24 * z)
  const usedW = columns.reduce((a, c) => a + (c.width ?? 0), 0)
  const usedH = lettersRow.height! + gridRows.reduce((a, r) => a + (r.height ?? fillRowH), 0)
  const fillColW = Math.round(EXTRA_COL_WIDTH * z)
  const fillCols = box ? Math.max(0, Math.ceil((box.w - usedW) / fillColW)) : 0
  const fillRows = box ? Math.max(0, Math.ceil((box.h - usedH) / fillRowH) + 1) : 0
  const fillCells = (): SheetCell[] => Array.from({ length: fillCols }, () => ({ type: 'sheet', text: '', nonEditable: true }))
  const shownColumns: Column[] = [...columns, ...Array.from({ length: fillCols }, (_, i) => ({ columnId: `${FILL}c${String(i)}`, width: fillColW }))]
  const shownRows: Row<SheetCell | SheetHeaderCell>[] = [
    { ...lettersRow, cells: [...letterGaps, ...Array.from({ length: fillCols }, (_, i) => headCell(colIndexToLetter(fullCols.length + i)))] },
    ...gridRows.map((r) => ({ ...r, cells: [...r.cells, ...fillCells()] })),
    ...Array.from({ length: fillRows }, (_, i) => ({
      rowId: `${FILL}r${String(i)}`,
      height: fillRowH,
      cells: [headCell(String(model.length + i + 1)), ...sheetCols.map((): SheetCell => ({ type: 'sheet', text: '', nonEditable: true })), ...fillCells()],
    })),
  ]

  /** 엑셀 다운로드 (팀장님 2026-12-09) — 모든 열(숨긴 열은 숨긴 채로)·서식·열 폭·틀 고정 그대로, 조건부 서식은 결과 색. */
  const downloadXlsx = async () => {
    const { downloadSheetXlsx } = await import('@/shared/sheetXlsx')
    const rows = applyMerges(buildRows(new Set()), ['', ...fullCols], mergeAt)
    await downloadSheetXlsx(xlsxFileName([spec.xlsxTitle, spec.teamLabel ?? team, `${String(data.year)}년`]), {
      name: spec.xlsxSheetName ?? `${spec.teamLabel ?? team} 현황`,
      zoom: z,
      origin: window.location.origin,
      columns: fullCols.map((c) => ({ width: Math.round(widthOf(c) * z), hidden: hideSet.has(c) })),
      rows: rows.map((r) => ({ height: r.height, hidden: hiddenIds.has(String(r.rowId)), cells: r.cells.slice(1) as XCellIn[] })),
      freezeRows: Math.min(view.freezeRows ?? 0, model.length),
      freezeCols: view.freezeCols ?? 0,
    })
  }

  const fxCell = focusRow && focus ? focusRow.cells[focus.col] : undefined
  const fxKey = focus ? `${focus.rowId}:${focus.col}` : ''

  return (
    <div className={css.sheetWrap} onKeyDownCapture={onKeyDownCapture} style={{ minHeight: 0 }}>
      {/* 알림은 공용 떠 있는 알림 (팀장님 2026-12-10) — 누르거나 시간이 지나면 닫힌다. */}
      {notice ? <SuccessNotice onDone={() => setNotice(null)}>{notice}</SuccessNotice> : null}
      {error ? <ErrorNotice error={error} onDone={() => setError(null)} /> : null}

      <div className={pm.toolbar}>
        <span className={pm.group}>
          <button type="button" className={pm.tool} disabled={undoStack.length === 0} title={`실행취소 (Ctrl+Z)${undoStack.length ? ` — ${undoStack[undoStack.length - 1]!.label}` : ''}`} onClick={undo}>
            ↶
          </button>
          <button type="button" className={pm.tool} disabled={redoStack.length === 0} title={`재실행 (Ctrl+Y)${redoStack.length ? ` — ${redoStack[redoStack.length - 1]!.label}` : ''}`} onClick={redo}>
            ↷
          </button>
        </span>
        {mayEdit ? (
          <>
            <span className={pm.group}>
              <Stepper title="글자 크기" value={focusStyle.size ?? 11} min={6} max={40} step={1} onChange={(v) => applyStyle({ size: v }, '글자 크기')} />
              <button type="button" className={`${pm.tool} ${focusStyle.bold ? pm.toolOn : ''}`} title="굵게 (Ctrl+B)" onClick={() => toggle('bold', '굵게')}>
                <b>B</b>
              </button>
              <button type="button" className={`${pm.tool} ${focusStyle.italic ? pm.toolOn : ''}`} title="기울임 (Ctrl+I)" onClick={() => toggle('italic', '기울임')}>
                <i>I</i>
              </button>
              <button type="button" className={`${pm.tool} ${focusStyle.underline ? pm.toolOn : ''}`} title="밑줄 (Ctrl+U)" onClick={() => toggle('underline', '밑줄')}>
                <u>U</u>
              </button>
              <button type="button" className={`${pm.tool} ${focusStyle.strike ? pm.toolOn : ''}`} title="취소선 (Alt+Shift+5)" onClick={() => toggle('strike', '취소선')}>
                <s>S</s>
              </button>
            </span>
            <span className={pm.group}>
              <ColorPalette
                title="글자색"
                value={focusStyle.fg}
                noneLabel="자동 (색 지우기)"
                button={
                  <span className={pm.inkBar}>
                    <b>가</b>
                    <i style={{ background: focusStyle.fg ?? '#000000' }} />
                  </span>
                }
                onPick={(c) => applyStyle({ fg: c }, c ? '글자색' : '글자색 지우기')}
              />
              <ColorPalette
                title="칸 색"
                value={focusStyle.bg}
                noneLabel="채우기 없음"
                button={
                  <span className={pm.inkBar}>
                    <span aria-hidden="true">🪣</span>
                    <i style={{ background: focusStyle.bg ?? '#FFFFFF', border: '1px solid #d0d0d0' }} />
                  </span>
                }
                onPick={(c) => applyStyle({ bg: c }, c ? '칸 색' : '칸 색 지우기')}
              />
            </span>
            <span className={pm.group}>
              <BorderMenu color={borderColor} weight={borderWeight} onColor={setBorderColor} onWeight={setBorderWeight} onPick={applyBorder} />
              <IconMenu title="가로 정렬 (Ctrl+Shift+J·E·R)" icons={ALIGN_ICONS} value={focusStyle.align ?? 'left'} onPick={(k) => applyStyle({ align: k }, '가로 정렬')} />
              <IconMenu title="세로 정렬" icons={VALIGN_ICONS} value={focusStyle.valign ?? 'middle'} onPick={(k) => applyStyle({ valign: k }, '세로 정렬')} />
              <IconMenu title="텍스트 줄바꿈" icons={WRAP_ICONS} value={focusStyle.wrap ?? 'overflow'} onPick={(k) => applyStyle({ wrap: k === 'overflow' ? null : k }, '텍스트 줄바꿈')} />
              <button type="button" className={pm.iconTool} title="메모 (Shift+F2)" onClick={() => editNote()}>
                {TOOL_ICONS.note}메모
              </button>
              <button type="button" className={pm.iconTool} title="서식 지우기 (Ctrl+\)" onClick={clearFormat}>
                {TOOL_ICONS.clearFormat}서식 지우기
              </button>
              <button type="button" className={pm.iconTool} title="조건부 서식 — 값에 따라 칸 색·글자를 자동으로" onClick={() => setCfOpen(true)}>
                {TOOL_ICONS.cf}조건부 서식
              </button>
            </span>
          </>
        ) : null}
        <span className={pm.group}>
          <FreezeMenu
            icon={TOOL_ICONS.freeze}
            cols={view.freezeCols ?? 0}
            rows={view.freezeRows ?? 0}
            onCols={(v) => saveView({ ...view, freezeCols: v })}
            onRows={(v) => saveView({ ...view, freezeRows: v })}
          />
        </span>
        <span className={pm.group}>
          <button type="button" className={pm.iconTool} title="같은 팀 사람들이 최근에 바꾼 칸 (최대 100개)" onClick={() => setHist({ key: '', title: '최근 수정' })}>
            🕘 최근 수정
          </button>
        </span>
        <span className={pm.group}>
          <XlsxDownloadButton make={downloadXlsx} onError={setNotice} />
        </span>
        <span className={pm.group} title="시트 배율 (5% 단위, 이 컴퓨터에 저장)">
          {TOOL_ICONS.zoom}
          <Stepper title="시트 배율" value={zoom} min={50} max={200} step={5} suffix="%" wide onChange={(v) => saveView({ ...view, zoom: v })} />
        </span>
        {data.updatedAt ? (
          <span className={pm.group} style={{ color: '#80868b', fontSize: 12 }} title="팀 문서를 마지막으로 고친 사람·때 — 30초마다 새로 읽습니다">
            마지막 수정 {data.updatedByName ?? ''} {data.updatedAt.slice(5, 16)}
          </span>
        ) : null}
        {!mayEdit ? (
          <span className={pm.group} style={{ color: '#80868b', fontSize: 12 }}>
            보기 전용 — 이 팀 사람과 시스템관리자만 고칠 수 있습니다
          </span>
        ) : null}
      </div>

      <FormulaBar
        address={focus ? `${colLetterOf(focus.col)}${String(rowNo.get(focus.rowId) ?? '')}` : ''}
        value={fxCell ? (fxCell.raw ?? fxCell.text) : ''}
        editable={!!fxCell?.editable && mayEdit}
        draft={fxDraft && fxDraft.key === fxKey ? fxDraft.text : null}
        onDraft={(text) => setFxDraft({ key: fxKey, text })}
        onCancel={() => setFxDraft(null)}
        onCommit={(text) => {
          setFxDraft(null)
          if (focus) writeCells('칸 고치기', [{ rowId: focus.rowId, col: focus.col, text }])
        }}
      />

      <div
        ref={gridBox}
        className={`${pm.gridWrap} ${pm.edgeBtns}`}
        onContextMenuCapture={forwardHeaderContextMenu}
        style={{ ['--pm-zoom' as string]: String(z), flex: 'none', height: box?.h ?? 520, maxHeight: 'none' } as CSSProperties}
      >
        <ReactGrid
          rows={shownRows}
          columns={shownColumns}
          minRowHeight={4}
          customCellTemplates={{ sheet: new SheetCellTemplate(), sheetHeader: new SheetHeaderTemplate() }}
          onCellsChanged={onCellsChanged as unknown as (changes: CellChange[]) => void}
          onFocusLocationChanged={onFocusLocationChanged}
          onSelectionChanged={onSelectionChanged}
          canReorderColumns={(target) => mayEdit && String(target) !== RH && !String(target).startsWith(FILL)}
          onColumnsReordered={reorderCols}
          onColumnResized={(id: Id, width: number, selected: Id[]) => {
            // 여러 열을 골라 놓고 끌면 고른 열이 모두 같은 폭으로 (팀장님 2026-12-22).
            const ids = resizeColTargets(String(id), selected.map(String), (c) => c !== RH && !c.startsWith(FILL))
            if (ids.length === 0) return
            const w = Math.max(12, Math.round(width / z))
            act('열 폭', (d) => ids.forEach((c) => (d.cols[c] = w)))
          }}
          onRowResized={(id: Id, height: number, selected: Id[]) => {
            // 여러 행을 골라 놓고 끌면 고른 행이 모두 같은 높이로. 글이 더 길면 화면이 자동으로 더 키운다.
            const canResize = new Set(model.filter((r) => r.kind !== 'title').map((r) => r.id))
            const ids = resizeTargets(String(id), selected.map(String), (r) => canResize.has(r))
            if (ids.length === 0) return
            const h = Math.max(MIN_ROW_PX, Math.round(height / z))
            act('행 높이', (d) => ids.forEach((r) => (d.rowH[r] = h)))
          }}
          stickyTopRows={1 + Math.min(view.freezeRows ?? 0, model.length)}
          stickyLeftColumns={1 + (view.freezeCols ?? 0)}
          enableRangeSelection
          enableRowSelection
          enableColumnSelection
          enableFillHandle
          enableColumnResizeOnAllHeaders
        />
        <CopyMarquee />
        <SheetPresence sheet={`dash:${spec.id}:${team}`} />
      </div>

      {cal ? (
        <CalendarPopup
          key={`${cal.rowId}:${cal.col}`}
          anchor={calAnchor}
          value={rowById.get(cal.rowId)?.cells[cal.col]?.raw ?? ''}
          onPick={(next) => {
            setCal(null)
            writeCells('날짜 고치기', [{ rowId: cal.rowId, col: cal.col, text: next }])
          }}
          onClose={() => setCal(null)}
        />
      ) : null}
      {choicePick
        ? (() => {
            const cur = rowById.get(choicePick.rowId)?.cells[choicePick.col]
            const list = cur?.choices ?? cur?.complete ?? []
            const now = cur?.text ?? ''
            const chosen = now.split(',').map((x) => x.trim()).filter(Boolean)
            const pickIt = (picked: string) => {
              setChoicePick(null)
              // 여러 명 칸 — 고르면 넣고, 다시 고르면 뺀다.
              const text = cur?.multi && picked ? (chosen.includes(picked) ? chosen.filter((x) => x !== picked) : [...chosen, picked]).join(', ') : picked
              if (text !== now) writeCells('칸 고치기', [{ rowId: choicePick.rowId, col: choicePick.col, text }])
            }
            return createPortal(
              <div ref={popRef} className={css.ctxMenu} style={{ left: Math.min(choicePick.x, window.innerWidth - 220), top: Math.max(8, Math.min(choicePick.y, window.innerHeight - (list.length + 1) * 32 - 16)), maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }} role="listbox">
                <button type="button" role="option" aria-selected={now === ''} style={{ color: '#6b7280' }} onClick={() => pickIt('')}>
                  (비우기)
                </button>
                {list.map((c) => {
                  // 색이 정해진 목록은 내 업무의 진행 상태 목록처럼 색 알약으로.
                  const paint = cur?.choiceColors?.[c]
                  return paint ? (
                    <button key={c} type="button" role="option" aria-selected={c === now} className={`${pm.stateItem} ${c === now ? pm.stateItemOn : ''}`} style={{ background: paint.bg ?? undefined, color: paint.fg ?? undefined }} onClick={() => pickIt(c)}>
                      {c}
                    </button>
                  ) : (
                    <button key={c} type="button" role="option" aria-selected={cur?.multi ? chosen.includes(c) : c === now} style={(cur?.multi ? chosen.includes(c) : c === now) ? { fontWeight: 700 } : undefined} onClick={() => pickIt(c)}>
                      {cur?.multi && chosen.includes(c) ? '✓ ' : ''}
                      {c}
                    </button>
                  )
                })}
              </div>,
              document.body,
            )
          })()
        : null}

      {menu
        ? createPortal(
            <div ref={popRef} className={css.ctxMenu} style={{ left: Math.min(menu.x, window.innerWidth - 230), top: Math.min(menu.y, window.innerHeight - (menu.col ? 380 : 160)) }} role="menu">
              {menu.col && mayEdit && !mergeOff
                ? (() => {
                    const col = menu.col
                    const range = ranges.find((r) => r.rowIds.includes(menu.rowId) && r.cols.includes(col))
                    const m = range ? mergeOfSelection(model.map((r) => r.id), sheetCols, range.rowIds, range.cols) : null
                    const has = !!mergeAt(menu.rowId, col)
                    return (
                      <>
                        {m ? (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenu(null)
                              writeMerge('셀 합치기', m, { row: m.row, col: m.col, value: m.value })
                            }}
                          >
                            ⧉ 셀 합치기
                          </button>
                        ) : null}
                        {has ? (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenu(null)
                              writeMerge('셀 합치기 해제', { rows: [menu.rowId], cols: [col] }, null)
                            }}
                          >
                            ⧈ 셀 합치기 해제
                          </button>
                        ) : null}
                        {m || has ? <div className={css.ctxSep} /> : null}
                      </>
                    )
                  })()
                : null}
              {menu.col
                ? null
                : (() => {
                    // 행 숨기기 (팀장님 2026-12-16) — 고른 행들, 고른 곳 밖에서 누르면 그 줄만. 내 컴퓨터에만.
                    const ids = menuRows(menu.rowId).map((r) => r.id)
                    const list = ids.length > 0 ? ids : [menu.rowId]
                    return (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMenu(null)
                            if (model.every((r) => hiddenIds.has(r.id) || list.includes(r.id))) return
                            saveHiddenIds([...new Set([...hiddenState.ids, ...list])])
                          }}
                        >
                          👁 {list.length > 1 ? `행 ${String(list.length)}개` : '행'} 숨기기
                        </button>
                        {hiddenState.ids.length > 0 ? (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenu(null)
                              saveHiddenIds([])
                            }}
                          >
                            👁 숨긴 행 모두 보이기
                          </button>
                        ) : null}
                      </>
                    )
                  })()}
              {menu.col
                ? (() => {
                    const row = rowById.get(menu.rowId)
                    const cell = row?.cells[menu.col]
                    const editable = mayEdit && !!cell?.editable
                    const hasNote = !!(row && st.cells[dashKey(row, menu.col)]?.n)
                    const linkNow = row ? cellLink(row.cells[menu.col]?.text ?? '', linkOfKey(dashKey(row, menu.col)), false, linkTextOfKey(dashKey(row, menu.col))) : null
                    return (
                      <>
                        <button type="button" role="menuitem" disabled={!editable} onClick={() => menuCopy(true)}>
                          <MenuGlyph kind="move">✂</MenuGlyph> 잘라내기 <span className={css.ctxKey}>Ctrl+X</span>
                        </button>
                        <button type="button" role="menuitem" onClick={() => menuCopy(false)}>
                          <MenuGlyph kind="reset">⧉</MenuGlyph> 복사 <span className={css.ctxKey}>Ctrl+C</span>
                        </button>
                        <button type="button" role="menuitem" disabled={!mayEdit} onClick={menuPaste}>
                          <MenuGlyph kind="reset">📋</MenuGlyph> 붙여넣기 <span className={css.ctxKey}>Ctrl+V</span>
                        </button>
                        {row && cell?.editable ? (
                          <button
                            type="button"
                            role="menuitem"
                            title="이 칸의 값이 언제·누가·어떻게 바뀌었는지"
                            onClick={() => {
                              setMenu(null)
                              setHist({ key: dashKey(row, menu.col!), title: `${colLetterOf(menu.col!)}${String(rowNo.get(row.id) ?? '')} 칸` })
                            }}
                          >
                            <MenuGlyph kind="settings">🕘</MenuGlyph> 수정 기록 보기
                          </button>
                        ) : null}
                        {mayEdit ? (
                          <>
                            <div className={css.ctxSep} />
                                                        <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenu(null)
                              editLink({ rowId: menu.rowId, col: menu.col! }, true)
                            }}
                            >
                            <MenuGlyph kind="settings">🔗</MenuGlyph> {linkNow ? '링크 수정' : '링크 넣기'} <span className={css.ctxKey}>Ctrl+K</span>
                            </button>
                            {linkNow ? (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setMenu(null)
                                  removeLink(menu.rowId, menu.col!, linkNow.url)
                                }}
                              >
                                <MenuGlyph kind="remove">✖</MenuGlyph> 링크 제거
                              </button>
                            ) : null}
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setMenu(null)
                                editNote({ rowId: menu.rowId, col: menu.col! }, true)
                              }}
                            >
                              <MenuGlyph kind="settings">✎</MenuGlyph> {hasNote ? '메모 고치기' : '메모 달기'} <span className={css.ctxKey}>Shift+F2</span>
                            </button>
                            {hasNote ? (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setMenu(null)
                                  removeNote(menu.rowId, menu.col!)
                                }}
                              >
                                <MenuGlyph kind="remove">✖</MenuGlyph> 메모 삭제
                              </button>
                            ) : null}
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setMenu(null)
                                clearFormat()
                              }}
                            >
                              <MenuGlyph kind="reset">⌫</MenuGlyph> 서식 지우기 <span className={css.ctxKey}>Ctrl+\</span>
                            </button>
                            <div className={css.ctxSep} />
                          </>
                        ) : null}
                      </>
                    )
                  })()
                : null}
              {mayEdit
                ? (() => {
                    const rows = menuRows(menu.rowId)
                    const first = rows[0]
                    if (!first) return null
                    const firstIdx = model.findIndex((r) => r.id === first.id)
                    const deletable = rows.some((r) => r.kind === 'extra' || BLANK_KINDS.has(r.kind))
                    return (
                      <>
                        {(rowMenuItems?.(menu.rowId, values, menu.col ?? '', rows.map((r) => r.id)) ?? []).map((it) => (
                          <button
                            key={it.action}
                            type="button"
                            role="menuitem"
                            disabled={it.disabled}
                            onClick={() => {
                              const m = menu
                              setMenu(null)
                              // 고른 칸들 — 범위가 있으면 범위 안 모든 칸, 없으면 우클릭한 칸 (카카오 '내 업무 인계').
                              const picked = (ranges.length > 0 ? ranges : [{ rowIds: [m.rowId], cols: [m.col ?? ''] }]).flatMap((r) => r.rowIds.flatMap((rowId) => r.cols.map((col) => ({ rowId, col }))))
                              onCellAction?.({ rowId: m.rowId, col: m.col ?? '', action: it.action, x: m.x, y: m.y, values, cells: picked })
                            }}
                          >
                            {rowGlyph(ROW_ACTION_ICON[it.action], it.disabled)}
                            {it.label}
                          </button>
                        ))}
                        {firstIdx > 0 ? (
                          <button type="button" role="menuitem" onClick={() => insertRows(menu.rowId, 'above')}>
                            {rowGlyph('rowAbove')}
                            위에 행 {rows.length}개 넣기
                          </button>
                        ) : null}
                        <button type="button" role="menuitem" onClick={() => insertRows(menu.rowId, 'below')}>
                          {rowGlyph('rowBelow')}
                          아래에 행 {rows.length}개 넣기
                        </button>
                        {deletable ? (
                          <button type="button" role="menuitem" className={css.ctxDanger} onClick={() => deleteRows(menu.rowId)}>
                            {rowGlyph('rowDelete')}
                            {rows.length === 1 ? `${String(rowNo.get(first.id) ?? '')}행` : `${String(rows.length)}개 행`} 지우기
                          </button>
                        ) : null}
                      </>
                    )
                  })()
                : null}
            </div>,
            document.body,
          )
        : null}

      {colMenu
        ? createPortal(
            <div ref={popRef} className={css.ctxMenu} style={{ left: Math.min(colMenu.x, window.innerWidth - 220), top: Math.min(colMenu.y, window.innerHeight - 220) }} role="menu">
              {mayEdit ? (
                <>
                  <button type="button" role="menuitem" onClick={() => insertCol(colMenu.colId, 'left')}>
                    왼쪽에 열 추가
                  </button>
                  <button type="button" role="menuitem" onClick={() => insertCol(colMenu.colId, 'right')}>
                    오른쪽에 열 추가
                  </button>
                  {!spec.isBaseCol(colMenu.colId) ? (
                    <button
                      type="button"
                      role="menuitem"
                      className={css.ctxDanger}
                      onClick={() => {
                        const col = colMenu.colId
                        setColMenu(null)
                        void askConfirm({ title: '열 지우기', message: `${colLetterOf(col)}열을 지울까요?`, detail: '그 열에 적은 값도 지워집니다. Ctrl+Z 로 되돌릴 수 있습니다.', confirmLabel: '지우기', tone: 'danger' }).then((yes) => {
                          if (yes) deleteCol(col)
                        })
                      }}
                    >
                      {colLetterOf(colMenu.colId)}열 지우기
                    </button>
                  ) : null}
                  <div className={css.ctxSep} />
                </>
              ) : null}
              <button type="button" role="menuitem" onClick={() => hideCols(colMenu.colId)}>
                👁 {menuCols(colMenu.colId).length > 1 ? `열 ${String(menuCols(colMenu.colId).length)}개 숨기기` : `${colLetterOf(colMenu.colId)}열 숨기기`}
              </button>
              {st.hideCols.length > 0 ? (
                <button type="button" role="menuitem" onClick={showAllCols}>
                  숨긴 열 모두 보이기 ({String(st.hideCols.length)}개)
                </button>
              ) : null}
            </div>,
            document.body,
          )
        : null}

      {hist ? <ImcDashHistoryModal team={team} teamLabel={spec.teamLabel} apiBase={spec.apiBase} cellKey={hist.key} title={hist.title} onClose={() => setHist(null)} /> : null}
      {cfOpen ? (
        <CondFormatModal
          other
          columns={cfColumns}
          rules={st.cf?.rules ?? []}
          defaults={false}
          onClose={() => setCfOpen(false)}
          onSave={(rules) => {
            setCfOpen(false)
            act('조건부 서식', (d) => (d.cf = rules.length > 0 ? { rules, defaults: false } : null))
            setNotice('조건부 서식을 저장했습니다.')
          }}
        />
      ) : null}
    </div>
  )
}
