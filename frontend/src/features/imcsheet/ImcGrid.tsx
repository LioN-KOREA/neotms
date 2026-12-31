/**
 * IMC 업무 워크시트 — 프로젝트 시트 한 장을 엑셀처럼 (팀장님 2026-12-08). PM·영업 시트와 같은 ReactGrid 칸·도구모음.
 *
 *   * 칸 배치는 imcGridModel.ts (팀장님 엑셀과 같은 A~I 열).
 *   * 위쪽 '프로젝트 수익 관리 현황' 은 시트에서 바로 고치고, 그 작업의 세부작업으로 저장된다.
 *   * 아래쪽 '예산 사용내역' 의 PO 없는 줄은 고치면 바로 저장. PO 줄은 [PO 생성됨] 으로 PO 창에서 고친다.
 *   * 꾸밈(글꼴·색·테두리·정렬·줄바꿈·메모)과 열 폭은 시트에 저장(db/034) — 모두가 같은 모양을 본다.
 *     배율·틀 고정은 이 컴퓨터에만 (localStorage).
 *   * 실행 취소: 모든 동작은 '바꾸기 전 상태 → 바꾼 뒤 상태' 로 기록되고, 되돌릴 때는 그 차이만큼 서버에 다시 쓴다.
 *     PO 삭제만은 되돌릴 수 없다 (지울 때 안내창에 적는다).
 *
 * MICE 업무 워크시트 (팀장님 2026-12-10) — 프로젝트 분야가 MICE 면 같은 화면에 MICE 모양(miceGridModel.ts):
 *   시트 탭 [산출내역서] [지출상세내역]. 열은 엑셀과 같게 고정(열 추가·옮기기·숨기기·조건부 서식 없음).
 *   산출내역서 세부작업 줄 = 그 작업의 MICE 세부작업(job_subtasks) — 고치면 finalizeMiceRows 로 정리해 작업에 저장.
 *   지출상세내역 = MICE PO + 시트 줄. 대항목·업체명·결제방식·지출자명은 PO 칸, 시트 줄은 서식 칸 '<줄>:ext'(JSON),
 *   품의 진행은 PO 줄도 서식 칸. [등록] = 그 줄 값을 채운 MICE PO 등록창.
 */
import { useFitInView } from '@/shared/ui/fitInView'
import { CopyMarquee } from '../pmsheet/CopyMarquee'
import { SheetPresence } from '../pmsheet/SheetPresence'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { ReactGrid, type CellChange, type CellLocation, type CellStyle, type Column, type Id, type Range, type Row } from '@silevis/reactgrid'
import '@silevis/reactgrid/styles.css'
import { useAssignableStaff, useProfile, usePurchaseOrder, useProject } from '@/apis/queries/neotms.query'
import { ASSIGNABLE_ATTRIBUTES } from '@/apis/neotms.types'
import { teamLeadOf } from '@/features/projects/miceForm'
import { SelectionStatSlot } from '@/shared/ui/SelectionStat'
import { useSelectionStatValues } from '@/shared/ui/useSelectionStat'
import { useDeletePurchaseOrder, useUpdateJob, useUpdateProject, useUpdatePurchaseOrder } from '@/apis/queries/neotms.mutation'
import { fetchPurchaseOrder } from '@/apis/neotms.api'
import { imcPoInput } from '@/features/imc/imcPoInput'
import { codeOptions, IMC_PROJECT_STATES, PROJECT_STATE_IMC_DONE, PROJECT_STATE_IMC_ENDED } from '@/apis/neotms.codes'
import type { JobSubtask } from '@/apis/neotms.types'
import { MicePoModal } from '@/features/mice/MicePoModal'
import { MICE_PAY_METHODS, micePoInput, payFromText, type MiceLine } from '@/features/mice/micePo'
import { blankMiceRow, cleanMiceRows, isBlankMiceRow, readMiceNumber, setMiceCells } from '@/features/mice/miceSubtasks'
import { finalizeMiceRows } from '@/features/mice/miceCalc'
import type { PmStyle } from '@/apis/pmsheet.types'
import {
  patchImcSheetFormat,
  postImcCellHistory,
  useImcSheet,
  useImcSheetLineWrites,
  type ImcEstimate,
  type ImcExtraRow,
  type ImcSheetFormat,
  type ImcSheetLineInput,
  type ImcSheetSubtask,
} from '@/apis/imcSheet.api'
import type { ImcSheetJob } from '@/apis/imcSheet.types'
import { askConfirm, showAlert } from '@/shared/ui/dialogs'
import { CalendarPopup } from '@/shared/ui/DateField'
import { ErrorNotice, SuccessNotice } from '@/shared/ui/Feedback'
import { formatMoney } from '@/shared/utils/money'
import { todayKst } from '@/shared/utils/format'
import { normalizeAmount, normalizeDay } from '@/features/payment/settlePaste'
import { centsToText, DEDUCT_KINDS, deductChoices, deductFromText, MICE_DEDUCT_KINDS, isBlankSubtask, toCents, type DeductKind } from '@/features/imc/imc'
import { ImcPoModal } from '@/features/imc/ImcPoModal'
import { dayLabel, lineIso, withDay, type Line } from '@/features/imc/poGrid'
import { cellLink, findUrl, boundLinkText } from '@/shared/sheetLink'
import { closeSheetPopups, focusedCellAnchor, openLinkDialog, openNoteEditor } from '@/features/pmsheet/sheetPopups'
import { SheetCellTemplate, SheetHeaderTemplate, type SheetCell, type SheetHeaderCell } from '@/features/pmsheet/sheetCells'
import { FilterPopover, FormulaBar, Stepper } from '@/features/pmsheet/PmSheet'
import { ColorPalette } from '@/features/pmsheet/ColorPalette'
import { BorderMenu, type BorderKind } from '@/features/pmsheet/BorderMenu'
import { FreezeMenu, IconMenu } from '@/features/pmsheet/IconMenus'
import { ALIGN_ICONS, MenuGlyph, TOOL_ICONS, VALIGN_ICONS, WRAP_ICONS } from '@/features/pmsheet/menuIcons'
import { DEFAULT_SHORTCUTS, comboOf } from '@/features/pmsheet/shortcuts'
import { CondFormatModal } from '@/features/pmsheet/PmSheetModals'
import { conditionalStyle } from '@/features/pmsheet/conditional'
import type { SheetColumn } from '@/features/pmsheet/sheetColumns'
import pm from '@/features/pmsheet/PmSheet.module.css'
import { editLine, estNum, generateEstimate } from './estimateModel'
import { EST_DEFAULT_WIDTH, EST_PREFIX, ROUND_UNITS, buildEstimateGrid, estimateCols, readRoundUnit } from './estimateGridModel'
import { useImeTyping } from '@/features/pmsheet/imeTyping'
import { ImcCellHistoryModal } from './ImcCellHistoryModal'
import { PoApprovalModal } from '@/features/purchaseorders/PoApprovalModal'
import { approvalPick, buildSpendRows, EMPTY_EXT, isBlankExt, isBlankSpend, poLocked, readExt, type SpendExt, type SpendRow } from './imcSheetCalc'
import { colIndexToLetter, isFormula, remapFormulaColumns } from './imcFormula'
import { DEFAULT_WIDTH, EXTRA_COL_WIDTH, buildGrid, fmtKey, isBaseCol, money, normalizeColOrder, spendFmtRow, type ColId, type EstField, type GridRowModel } from './imcGridModel'
import {
  APPROVAL_CHOICES,
  MICE_EST_COLS,
  MICE_EST_WIDTH,
  MICE_FX_COLS,
  MICE_SPEND_COLS,
  MICE_SPEND_FIELD,
  MICE_SPEND_WIDTH,
  MICE_TOP_FIELD,
  buildMiceEstGrid,
  buildMiceSpendGrid,
  readMiceSubtasks,
} from './miceGridModel'
import {
  COST_GROUP_PREFIX,
  MICE_COST_COLS,
  MICE_COST_WIDTH,
  buildMiceCostGrid,
  contentOptions,
  costGroupCell,
  dropCostContent,
  mergeCost,
  readCostGroups,
  unmergeCost,
  type CostGroup,
  type CostPick,
} from './costGridModel'
import css from './ImcSheetView.module.css'
import { XlsxDownloadButton } from '@/features/pmsheet/XlsxDownloadButton'
import { xlsxFileName, type XCellIn } from '@/shared/sheetXlsxModel'
import { hiddenGaps } from '@/shared/sheetHide'
import { readHiddenRowIds } from '@/shared/hiddenRowStore'
import { applyRowHide } from '@/shared/sheetHideRows'
import { applyMerges, mergeOfSelection, readMerge } from '@/shared/sheetMerge'
import { forwardHeaderContextMenu } from '@/shared/sheetHeaderMenu'
import { finalRowHeight, MIN_ROW_PX, resizeColTargets, resizeTargets, visualLines } from '@/shared/sheetRowHeight'

const RH = 'RH'
const LETTERS = 'letters'
const BLANK_TAIL = 3
/** 작업별 라벨링이 켜졌을 때 작업마다 두는 빈 줄 수. */
const BLANK_TAIL_JOB = 2
const VIEW_KEY = 'neotms.imcSheet.view'
/** 우클릭 '행 지우기' 로 숨길 수 있는 빈 줄 (표 사이 빈 줄, 작업 없음 안내 줄). */
const BLANK_KINDS = new Set<string>(['gap', 'topEmpty'])
let seq = 0
const newKey = () => `new:${String(++seq)}`
const blankRow = (jobId: string): SpendRow => ({ key: newKey(), jobId, subtask: '', day: '', memo: '', amount: '', kind: 'vat' })
const blankSub = (incl: boolean): ImcSheetSubtask => ({ major: '', minor: '', face: null, faceVatIncl: incl, real: null, realVatIncl: incl })

const NO_ROWS: GridRowModel[] = []
const MICE_EST_COL_LIST: string[] = [...MICE_EST_COLS]
const MICE_SPEND_COL_LIST: string[] = [...MICE_SPEND_COLS]
const MICE_COST_COL_LIST: string[] = [...MICE_COST_COLS]
/** 원가보고서 결재란 기본값 — 이사·대표 (팀장님 2026-12-10, 구 TMS 이관 뒤 사용자 목록에 생길 예정). */
const COST_DIRECTOR = '김준희'
const COST_CEO = '이경민'
const PM_ATTRIBUTE = ASSIGNABLE_ATTRIBUTES[1]
let gidSeq = 0
const newGroupId = () => `${Date.now().toString(36)}${(++gidSeq).toString(36)}`
/**
 * IMC 시트의 '산출내역서'(F1 생성 단추·아래 시트 탭·탭 우클릭 삭제) 를 사이트에서 숨긴다 (팀장님 2026-12-17).
 * 코드·저장 데이터(imc_sheet_format.data.estimate)는 그대로 — 다시 보이려면 true 로 바꾼다.
 * MICE 업무 워크시트의 산출내역서 탭은 따로라 이 값과 상관없다.
 */
const IMC_ESTIMATE_VISIBLE = false

/** MICE 산출내역서 — 작업마다 맞춤·설정 줄 앞에 두는 빈 입력 줄 수 (팀장님 2026-12-14: 빈 줄 없앰 — 행 추가는 우클릭). */
const MICE_TAIL = 0
/** 세부작업 금액이 모두 부가세 포함 기준인가 (새 줄도 그 기준으로). */
const miceVatIncl = (list: readonly JobSubtask[]) => {
  const body = list.filter((r) => !r.kind && !isBlankMiceRow(r))
  return body.length > 0 && body.every((r) => !!r.amountVatIncl)
}
/** 맞춤·설정 줄 앞의 빈 줄을 MICE_TAIL 개로 (시트에서 바로 적게). 저장할 때 cleanMiceRows 가 빈 줄을 뺀다. */
function withMiceTail(list: readonly JobSubtask[]): JobSubtask[] {
  const special = list.findIndex((r) => !!r.kind)
  const at = special < 0 ? list.length : special
  let n = 0
  for (let i = at - 1; i >= 0 && !list[i]!.kind && isBlankMiceRow(list[i]!); i--) n++
  if (n >= MICE_TAIL) return [...list]
  const incl = miceVatIncl(list)
  return [...list.slice(0, at), ...Array.from({ length: MICE_TAIL - n }, () => blankMiceRow(incl)), ...list.slice(at)]
}
const miceSubsKey = (list: readonly JobSubtask[] | undefined) => JSON.stringify(cleanMiceRows(list ?? []))
/** 지출상세내역 덧붙은 칸의 서식 열쇠. */
const extKeyOf = (r: SpendRow) => `${spendFmtRow(r)}:ext`
/** 서식 칸에 둔 덧붙은 칸을 줄에 — PO 줄은 PO 칸 값에 품의 진행만. */
function withExt(r: SpendRow, cells: ImcSheetFormat['cells'] | undefined): SpendRow {
  const saved = readExt(cells?.[extKeyOf(r)]?.v)
  return { ...r, ext: r.po ? { ...(r.ext ?? EMPTY_EXT), approval: saved.approval } : saved }
}

/** 시트 상태 한 벌 — 실행 취소는 이것을 통째로 기억한다. */
interface Draft {
  rows: SpendRow[]
  subs: Record<string, ImcSheetSubtask[]>
  cells: ImcSheetFormat['cells']
  cols: ImcSheetFormat['cols']
  /** 끌어서 정한 행 높이(행 id → px, 100% 기준). */
  rowH: Record<string, number>
  colOrder: string[]
  extraRows: ImcExtraRow[]
  state: string | null
  /** 산출내역서 시트 (없으면 null). */
  est: ImcEstimate | null
  /** 지운 빈 줄 (표 사이 빈 줄 등 행 id). */
  hidden: string[]
  /** 예산 사용내역 끝 빈 입력 줄 수 (null = 기본). 빈 줄을 지우면 줄어 다시 생기지 않는다. */
  tail: number | null
  /** 숨긴 열 (프로젝트 시트) — PM 시트처럼 사람별 보기라 이 컴퓨터에 저장(hiddenColsKey), 실행취소 됨. */
  hideCols: string[]
  /** 조건부 서식 (프로젝트 시트, 시트에 저장 — 모두가 같은 모양). */
  cf: ImcSheetFormat['cf'] | null
  /** MICE 산출내역서 — 작업 id → MICE 세부작업 줄 (빈 입력 줄 포함). IMC 시트는 빈 객체. */
  msubs: Record<string, JobSubtask[]>
}
/** 조건부 서식을 칠하는 줄 — 세부작업·예산 사용내역·직접 넣은 줄. */
const CF_KINDS = new Set<string>(['top', 'spend', 'extra'])
const hiddenColsKey = (projectId: string) => `neotms.imcSheet.hiddenCols.${projectId}`
function readHiddenCols(projectId: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(hiddenColsKey(projectId)) ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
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
interface UndoEntry {
  label: string
  before: Draft
  after: Draft
}
interface ViewPref {
  /** 작업별 라벨링 (팀장님 2026-12-09) — 없으면 작업이 둘 이상일 때 켠 것으로. */
  jobLabels?: boolean
  zoom?: number
  freezeRows?: number
  freezeCols?: number
  /** 산출내역서 시트의 틀 고정. */
  estFreezeRows?: number
  estFreezeCols?: number
  /** MICE 산출내역서·원가보고서 틀 고정 (팀장님 2026-12-14: 산출내역서는 13행까지가 기본). */
  mestFreezeRows?: number
  mestFreezeCols?: number
  mcostFreezeRows?: number
  /** MICE 지출상세내역 틀 고정 (기본 9행, 팀장님 2026-12-14) — IMC 프로젝트 시트 값과 따로. */
  mspendFreezeRows?: number
  mspendFreezeCols?: number
  mcostFreezeCols?: number
}

const clean = (s: PmStyle): PmStyle => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== null && v !== undefined && v !== false)) as PmStyle
/** 덧붙은 칸 중 PO·줄 값 (품의 진행은 서식 칸에만 저장되므로 뺀다). */
const extKey = (e: SpendExt | undefined) => (e ? [e.major, e.vendor, e.pay, e.spender].join('\u0001') : '')
const sameSpend = (a: SpendRow, b: SpendRow) =>
  a.jobId === b.jobId &&
  a.subtask === b.subtask &&
  a.day === b.day &&
  a.memo === b.memo &&
  a.amount === b.amount &&
  a.kind === b.kind &&
  extKey(a.ext) === extKey(b.ext)
const subsKey = (list: readonly ImcSheetSubtask[] | undefined) => JSON.stringify((list ?? []).filter((s) => !isBlankSubtask(s)))

function toCellStyle(st: PmStyle, edges?: { top?: boolean; bottom?: boolean }): CellStyle {
  const out: Record<string, unknown> = {}
  if (st.bg) out.background = st.bg
  if (st.fg) out.color = st.fg
  const border: Record<string, unknown> = {}
  if (st.border && st.border !== 'none' && st.borderSides) {
    const b = { color: st.borderColor ?? '#000000', width: st.border === 'thick' ? '2px' : '1px', style: 'solid' }
    if (st.borderSides.includes('t')) border.top = b
    if (st.borderSides.includes('b')) border.bottom = b
    if (st.borderSides.includes('l')) border.left = b
    if (st.borderSides.includes('r')) border.right = b
  }
  // 같은 대분류 묶음 — 안쪽 가로선을 칸 색으로 덮어 합친 것처럼 보인다.
  const hide = { color: st.bg ?? '#FFFFFF', width: '1px', style: 'solid' }
  if (edges?.top && !border.top) border.top = hide
  if (edges?.bottom && !border.bottom) border.bottom = hide
  if (Object.keys(border).length > 0) out.border = border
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

/** 시트를 다 받은 뒤에 본문을 그린다 — 본문의 한글 입력 연결(useImeTyping)은 처음 그릴 때 시트 칸에 붙는다. */
export function ImcProjectSheet({ projectId }: { projectId: string }) {
  const sheet = useImcSheet(projectId)
  if (sheet.isLoading) return <p className={css.empty}>시트를 불러오는 중…</p>
  if (!sheet.data) return <ErrorNotice error={sheet.error} sticky />
  return <ImcSheetBody projectId={projectId} />
}

function ImcSheetBody({ projectId }: { projectId: string }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const sheet = useImcSheet(projectId)
  const writes = useImcSheetLineWrites(projectId)
  const updateJob = useUpdateJob()
  const updateProject = useUpdateProject()
  const deletePo = useDeletePurchaseOrder()
  const updatePo = useUpdatePurchaseOrder()
  const data = sheet.data
  const jobs = useMemo(() => data?.jobs ?? [], [data])
  const fallbackJob = jobs[0]?.id ?? ''
  const mayEdit = data?.mayEdit === true
  /** MICE 업무 워크시트 (2026-12-10). */
  const isMice = data?.kind === 'MICE'
  const projectRow = useProject(projectId)

  const thisYear = Number(todayKst().slice(0, 4))
  const readDay = (t: string) => normalizeDay(t, thisYear)

  const [viewIncl, setViewIncl] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [notice, setNotice] = useState<string | null>(null)
  /*
   * 시트 탭 (팀장님 2026-12-09) — 아래 [프로젝트 시트] [산출내역서]. 산출내역서는 [산출내역서 생성] 뒤에 생기고,
   * imc_sheet_format.data.estimate 에 저장한다. 산출내역서도 같은 ReactGrid·도구모음·서식·실행취소·수식을 쓴다
   * (팀장님 2026-12-09 '시트를 만들어 달라면 시트를' — estimateGridModel.ts). 실행취소는 두 시트가 한 줄로(엑셀 통합 문서처럼).
   */
  // MICE: 'mest' = 산출내역서, 'project' = 지출상세내역, 'mcost' = 원가보고서.
  const [tab, setTab] = useState<'project' | 'estimate' | 'mest' | 'mcost'>('project')
  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(null), 3000)
    return () => window.clearTimeout(t)
  }, [notice])
  const [st, setSt] = useState<Draft | null>(null)
  const stRef = useRef<Draft | null>(null)
  const [syncedAt, setSyncedAt] = useState(0)
  const idByKey = useRef(new Map<string, string>())
  const chains = useRef(new Map<string, Promise<void>>())
  const jobChains = useRef(new Map<string, Promise<void>>())
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([])
  const [redoStack, setRedoStack] = useState<UndoEntry[]>([])
  /** 다음에 그린 칸과 앞 칸을 견주어 바뀐 값을 수정 기록(db/036)에 남길지 — 동작·실행취소·재실행 때만. */
  const recordNext = useRef(false)
  const lastCells = useRef<{ sheet: 'project' | 'estimate'; map: Map<string, { v: string; addr: string }> } | null>(null)

  const [view, setView] = useState<ViewPref>(() => {
    try {
      return JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}') as ViewPref
    } catch {
      return {}
    }
  })
  const saveView = (v: ViewPref) => {
    setView(v)
    localStorage.setItem(VIEW_KEY, JSON.stringify(v))
  }
  const labelsOn = view.jobLabels ?? jobs.length > 1

  /**
   * 끝의 빈 입력 줄을 맞춘다. 작업별 라벨링이 켜져 있으면 작업마다 그 작업의 빈 줄을 둔다 —
   * 작업 묶음 안에서 바로 적을 수 있게 (팀장님 2026-12-09).
   */
  const withTail = (rows: SpendRow[], labels = labelsOn, tail: number | null = st?.tail ?? null): SpendRow[] => {
    if (!mayEdit) return rows
    const perJob = tail ?? BLANK_TAIL_JOB
    const whole = tail ?? BLANK_TAIL
    const trailing = (list: SpendRow[]) => {
      let n = 0
      for (let i = list.length - 1; i >= 0 && !list[i]!.po && isBlankSpend(list[i]!); i--) n++
      return n
    }
    if (labels && jobs.length > 0) {
      const add: SpendRow[] = []
      for (const j of jobs) {
        const n = trailing(rows.filter((r) => r.jobId === j.id))
        if (n < perJob) add.push(...Array.from({ length: perJob - n }, () => blankRow(j.id)))
      }
      return add.length > 0 ? [...rows, ...add] : rows
    }
    const have = trailing(rows)
    return have >= whole ? rows : [...rows, ...Array.from({ length: whole - have }, () => blankRow(fallbackJob))]
  }
  const setAll = (next: Draft) => {
    stRef.current = next
    setSt(next)
  }
  // 다시 짠 상태를 동작들이 읽는 곳에도 (setAll 은 둘을 함께 바꾼다).
  useEffect(() => {
    stRef.current = st
  }, [st])

  // 서버에서 새로 읽으면(처음·PO 저장 뒤) 줄을 다시 짠다 — 아직 저장 안 된 줄은 끝에 남기고, 꾸밈은 처음 한 번만 받는다.
  if (data && sheet.dataUpdatedAt !== syncedAt) {
    setSyncedAt(sheet.dataUpdatedAt)
    const miceData = data.kind === 'MICE'
    const cellsNow = st?.cells ?? data.format.cells ?? {}
    const built0 = buildSpendRows(data.lines, data.pos, fallbackJob)
    // IMC 는 PO 줄의 품의 완료 표시만 서식 칸에서 읽는다 (팀장님 2026-12-14 — I열 품의).
    const built = built0.map((r) => (miceData || r.po ? withExt(r, cellsNow) : r))
    const local = (st?.rows ?? []).filter((r) => !r.po && !r.lineId && !isBlankSpend(r))
    const rows = [...built, ...local]
    const tailNow = st ? st.tail : (data.format.blankTail ?? null)
    const tailed = data.mayEdit ? withTail(rows, labelsOn, tailNow) : rows
    const next: Draft = {
      rows: tailed,
      subs: Object.fromEntries(data.jobs.map((j) => [j.id, j.subtasks.map((s) => ({ ...s }))])),
      cells: st?.cells ?? { ...(data.format.cells ?? {}) },
      cols: st?.cols ?? { ...(data.format.cols ?? {}) },
      rowH: st?.rowH ?? { ...(data.format.rowH ?? {}) },
      colOrder: st?.colOrder ?? normalizeColOrder(data.format.colOrder),
      extraRows: st?.extraRows ?? [...(data.format.extraRows ?? [])],
      state: data.project.prjState,
      est: st ? st.est : (data.format.estimate ?? null),
      hidden: st ? st.hidden : [...(data.format.hiddenRows ?? [])],
      tail: tailNow,
      hideCols: st ? st.hideCols : readHiddenCols(projectId),
      cf: st ? st.cf : (data.format.cf ?? null),
      msubs: miceData ? Object.fromEntries(data.jobs.map((j) => [j.id, withMiceTail(readMiceSubtasks(j.miceSubtasks))])) : {},
    }
    setSt(next)
  }

  /* ----------------------------------------------------------------------- */
  /* 저장                                                                     */
  /* ----------------------------------------------------------------------- */

  const payloadOf = (r: SpendRow): ImcSheetLineInput | null => {
    const iso = r.day.trim() ? lineIso(r as Line, readDay) : null
    if (r.day.trim() && !iso) return null
    const amount = r.amount.trim() ? normalizeAmount(r.amount) : null
    if (r.amount.trim() && amount === null) return null
    return { jobId: r.jobId || null, subtask: r.subtask.trim() || null, day: iso, memo: r.memo.trim() || null, amount, kind: r.kind }
  }
  const lineIdOf = (r: SpendRow) => idByKey.current.get(r.key) ?? r.lineId
  const ident = (r: SpendRow) => {
    if (r.po) return `po:${r.po.id}`
    const id = lineIdOf(r)
    return id ? `line:${id}` : r.key
  }

  /** PO 줄 저장 — 시트에서 고친 값으로 그 PO 를 수정한다. 같은 PO 는 차례로. */
  const savePo = (key: string) => {
    const prev = chains.current.get(key) ?? Promise.resolve()
    const next = prev
      .then(async () => {
        const r = stRef.current?.rows.find((x) => x.key === key)
        if (!r?.po || poLocked(r.po)) return
        const day = r.day.trim() ? lineIso(r as Line, readDay) : null
        const amount = toCents(normalizeAmount(r.amount) ?? '')
        if (!day || amount === null || amount <= 0n) {
          setError(new Error(`${r.po.poCode}: 지출일자와 지출금액을 알맞게 넣어야 PO 에 저장됩니다.`))
          return
        }
        const orig = await fetchPurchaseOrder(r.po.id)
        const ctx = { orig, moneyState: orig.poMoneyState, content: orig.poContent }
        const e = r.ext ?? EMPTY_EXT
        const miceLine: MiceLine = {
          poId: r.po.id,
          major: e.major,
          minor: r.subtask,
          day: r.day,
          iso: day,
          vendor: e.vendor,
          memo: r.memo,
          amount: r.amount,
          kind: r.kind as DeductKind,
          pay: e.pay,
          payCustom: false,
          spender: e.spender,
        }
        const input = orig.poType === 'MICE' ? micePoInput(miceLine, day, amount, ctx) : imcPoInput({ memo: r.memo, subtask: r.subtask, kind: r.kind, day, amount }, ctx)
        await updatePo.mutateAsync({ id: r.po.id, input })
        setNotice(`${r.po.poCode} PO를 수정했습니다.`)
        await writes.refresh()
      })
      .catch((err: unknown) => setError(err))
    chains.current.set(key, next)
  }

  /** 줄 저장 — 같은 줄의 저장은 차례로(두 번 만들지 않게). 새로 만든 줄은 꾸밈 열쇠를 줄 id 로 옮긴다. */
  const save = (key: string): Promise<void> => {
    const prev = chains.current.get(key) ?? Promise.resolve()
    const next = prev
      .then(async () => {
        const r = stRef.current?.rows.find((x) => x.key === key)
        if (!r || r.po) return
        const input = payloadOf(r)
        if (!input) return
        const id = lineIdOf(r)
        if (id && isBlankSpend(r)) {
          // 다 비운 줄(지우기·실행 취소로 빈 줄이 됨)은 서버에서 지운다 — 빈 줄이 쌓이지 않게.
          idByKey.current.delete(key)
          await writes.remove.mutateAsync(id)
          const cur = stRef.current
          if (cur) setAll({ ...cur, rows: cur.rows.map((x) => (x.key === key ? { ...x, lineId: undefined } : x)) })
          return
        }
        if (id) {
          await writes.update.mutateAsync({ id, input })
          return
        }
        if (isBlankSpend(r)) return
        const made = await writes.create.mutateAsync(input)
        idByKey.current.set(key, made.id)
        const cur = stRef.current
        if (!cur) return
        const moved: ImcSheetFormat['cells'] = {}
        const gone: Record<string, null> = {}
        for (const [k, v] of Object.entries(cur.cells)) {
          if (!k.startsWith(`${key}:`)) continue
          moved[`line:${made.id}:${k.slice(key.length + 1)}`] = v
          gone[k] = null
        }
        const cells = { ...cur.cells }
        for (const k of Object.keys(gone)) delete cells[k]
        setAll({ ...cur, rows: cur.rows.map((x) => (x.key === key ? { ...x, lineId: made.id } : x)), cells: { ...cells, ...moved } })
        if (Object.keys(moved).length > 0) await patchImcSheetFormat(projectId, { cells: { ...gone, ...moved } })
      })
      .catch((err: unknown) => setError(err))
    chains.current.set(key, next)
    return next
  }

  const saveSubs = (jobId: string) => {
    const prev = jobChains.current.get(jobId) ?? Promise.resolve()
    const next = prev
      .then(async () => {
        const list = stRef.current?.subs[jobId] ?? []
        await updateJob.mutateAsync({ id: jobId, input: { jobSubtasks: list.filter((s) => !isBlankSubtask(s)) } })
      })
      .catch((err: unknown) => setError(err))
    jobChains.current.set(jobId, next)
  }

  /** MICE 세부작업 저장 — 작업 창의 MICE 세부작업 시트와 같은 정리(맞춤 줄 금액 포함). */
  const saveMiceSubs = (jobId: string) => {
    const prev = jobChains.current.get(jobId) ?? Promise.resolve()
    const next = prev
      .then(async () => {
        const list = stRef.current?.msubs[jobId] ?? []
        const sales = toCents(jobs.find((j) => j.id === jobId)?.salesIncl ?? null)
        const rows = finalizeMiceRows(cleanMiceRows(list), sales !== null && sales > 0n ? sales : null, centsToText)
        await updateJob.mutateAsync({ id: jobId, input: { jobSubtasks: rows } })
      })
      .catch((err: unknown) => setError(err))
    jobChains.current.set(jobId, next)
  }

  /** 두 상태의 차이만큼 서버에 쓴다 — 동작·실행 취소·재실행이 모두 이 길로 간다. */
  const persist = (from: Draft, to: Draft) => {
    const fromBy = new Map(from.rows.filter((r) => !r.po).map((r) => [ident(r), r]))
    const toIdents = new Set(to.rows.filter((r) => !r.po).map(ident))
    for (const r of to.rows) {
      if (r.po) continue
      const f = fromBy.get(ident(r))
      if (!f || !sameSpend(f, r)) void save(r.key)
    }
    for (const f of from.rows) {
      if (f.po || toIdents.has(ident(f))) continue
      const prev = chains.current.get(f.key) ?? Promise.resolve()
      chains.current.set(
        f.key,
        prev
          .then(async () => {
            const id = lineIdOf(f)
            if (!id) return
            idByKey.current.delete(f.key)
            await writes.remove.mutateAsync(id)
          })
          .catch((err: unknown) => setError(err)),
      )
    }
    // PO 와 연결된 줄 — 바뀌었으면 그 PO 를 고친다 (팀장님 2026-12-08).
    const fromPo = new Map(from.rows.filter((r) => r.po).map((r) => [r.po!.id, r]))
    for (const r of to.rows) {
      if (!r.po) continue
      const f = fromPo.get(r.po.id)
      if (f && !sameSpend(f, r)) savePo(r.key)
    }
    for (const jobId of new Set([...Object.keys(from.subs), ...Object.keys(to.subs)])) {
      if (isMice) continue // MICE 작업의 세부작업은 아래 msubs 로만 쓴다
      if (subsKey(from.subs[jobId]) !== subsKey(to.subs[jobId])) saveSubs(jobId)
    }
    for (const jobId of new Set([...Object.keys(from.msubs), ...Object.keys(to.msubs)])) {
      if (miceSubsKey(from.msubs[jobId]) !== miceSubsKey(to.msubs[jobId])) saveMiceSubs(jobId)
    }
    const cells: Record<string, { s?: Record<string, string | number | boolean | null>; n?: string; v?: string } | null> = {}
    for (const k of new Set([...Object.keys(from.cells), ...Object.keys(to.cells)])) {
      if (JSON.stringify(from.cells[k] ?? null) !== JSON.stringify(to.cells[k] ?? null)) cells[k] = to.cells[k] ?? null
    }
    const cols: Record<string, number | null> = {}
    for (const k of new Set([...Object.keys(from.cols), ...Object.keys(to.cols)])) {
      if (from.cols[k] !== to.cols[k]) cols[k] = to.cols[k] ?? null
    }
    const rowH: Record<string, number | null> = {}
    for (const k of new Set([...Object.keys(from.rowH), ...Object.keys(to.rowH)])) {
      if (from.rowH[k] !== to.rowH[k]) rowH[k] = to.rowH[k] ?? null
    }
    const orderChanged = JSON.stringify(from.colOrder) !== JSON.stringify(to.colOrder)
    const extraChanged = JSON.stringify(from.extraRows) !== JSON.stringify(to.extraRows)
    const estChanged = JSON.stringify(from.est) !== JSON.stringify(to.est)
    const hiddenChanged = JSON.stringify(from.hidden) !== JSON.stringify(to.hidden)
    const tailChanged = from.tail !== to.tail
    const cfChanged = JSON.stringify(from.cf) !== JSON.stringify(to.cf)
    if (Object.keys(cells).length > 0 || Object.keys(cols).length > 0 || Object.keys(rowH).length > 0 || orderChanged || extraChanged || estChanged || hiddenChanged || tailChanged || cfChanged) {
      patchImcSheetFormat(projectId, {
        ...(cfChanged ? { cf: to.cf ?? null } : {}),
        ...(hiddenChanged ? { hiddenRows: to.hidden } : {}),
        ...(tailChanged ? { blankTail: to.tail } : {}),
        ...(estChanged ? { estimate: to.est } : {}),
        ...(Object.keys(cells).length > 0 ? { cells } : {}),
        ...(Object.keys(cols).length > 0 ? { cols } : {}),
        ...(Object.keys(rowH).length > 0 ? { rowH } : {}),
        ...(orderChanged ? { colOrder: to.colOrder } : {}),
        ...(extraChanged ? { extraRows: to.extraRows } : {}),
      }).catch((err: unknown) => setError(err))
    }
    if (JSON.stringify(from.hideCols) !== JSON.stringify(to.hideCols)) localStorage.setItem(hiddenColsKey(projectId), JSON.stringify(to.hideCols))
    if ((from.state ?? '') !== (to.state ?? '') && to.state) {
      updateProject
        .mutateAsync({ id: projectId, input: { prjState: to.state } })
        .then(() => qc.invalidateQueries({ queryKey: ['imc-sheet', 'projects'] }))
        .catch((err: unknown) => setError(err))
    }
  }

  /** 수식 계산에 쓰는 머리 정보 — 아래에서 정해지므로 effect 로 넣어 둔다. */
  const miceFxCtx = useRef<{ metaInfo: Parameters<typeof buildMiceEstGrid>[0]['meta']; jobs: ImcSheetJob[]; labelsOn: boolean } | null>(null)
  /**
   * MICE 산출내역서 칸 수식 (팀장님 2026-12-14 '=I15/E15') — 수식을 계산한 값을 세부작업에 넣는다.
   * 수식이 다른 수식 칸을 보면 값이 바뀔 수 있어 몇 번 되풀이한다.
   */
  const syncMiceFormulas = (d: Draft) => {
    const ctx = miceFxCtx.current
    if (!data || !ctx) return
    const { metaInfo, jobs, labelsOn } = ctx
    const has = Object.entries(d.cells).some(([k, c]) => k.startsWith('mt:') && !!c.v && isFormula(c.v))
    if (!has) return
    const free: Record<string, string> = {}
    for (const [k, c] of Object.entries(d.cells)) if (c.v !== undefined && c.v !== '') free[k] = c.v
    for (let pass = 0; pass < 4; pass++) {
      let changed = false
      const grid = buildMiceEstGrid({
        projectName: data.project.prjName || data.project.prjCode || '',
        meta: metaInfo,
        info: data.mice,
        sday: data.project.sday,
        eday: data.project.eday,
        today: todayKst(),
        jobs,
        subs: d.msubs,
        jobLabels: labelsOn,
        mayEdit: true,
        freeValues: free,
        extraRows: d.extraRows,
        hiddenRows: d.hidden,
      })
      for (const row of grid.rows) {
        if (row.kind !== 'mtop' || !row.jobId || row.index === undefined) continue
        for (const col of MICE_FX_COLS) {
          const f = free[fmtKey(row, col)]
          const cell = row.cells[col]
          const key = MICE_TOP_FIELD[col]
          if (!f || !isFormula(f) || !cell?.fx || cell.bad || !key) continue
          const list = d.msubs[row.jobId] ?? []
          const cur = String(list[row.index]?.[key] ?? '')
          const numeric = key === 'unitPrice' || key === 'qty1' || key === 'qty2' || key === 'amount'
          let text = cell.text
          if (numeric) {
            const n = Number(text.replace(/[,\s]/g, ''))
            if (!Number.isFinite(n)) continue
            text = String(Math.round(n * 100) / 100)
            if (readMiceNumber(cur) === text) continue
          } else if (cur === text) continue
          d.msubs[row.jobId] = setMiceCells(list, [{ r: row.index, key, text }], true, miceVatIncl(list))
          changed = true
        }
      }
      if (!changed) break
    }
  }

  /** 한 동작 — 지금 상태를 복사해 고치고, 화면에 보이고, 서버에 쓰고, 실행 취소에 남긴다. */
  const act = (label: string, change: (d: Draft) => void) => {
    const before = stRef.current
    if (!before) return
    const d: Draft = {
      rows: before.rows.map((r) => ({ ...r })),
      subs: Object.fromEntries(Object.entries(before.subs).map(([k, v]) => [k, v.map((s) => ({ ...s }))])),
      cells: { ...before.cells },
      cols: { ...before.cols },
      rowH: { ...before.rowH },
      colOrder: [...before.colOrder],
      extraRows: before.extraRows.map((x) => ({ ...x })),
      state: before.state,
      est: before.est ? { ...before.est, lines: before.est.lines.map((l) => ({ ...l })) } : null,
      hidden: [...before.hidden],
      tail: before.tail,
      hideCols: [...before.hideCols],
      cf: before.cf,
      msubs: Object.fromEntries(Object.entries(before.msubs).map(([k, v]) => [k, v.map((s) => ({ ...s }))])),
    }
    change(d)
    d.rows = withTail(d.rows, labelsOn, d.tail)
    if (isMice) {
      for (const k of Object.keys(d.msubs)) d.msubs[k] = withMiceTail(d.msubs[k]!)
      syncMiceFormulas(d)
      // 지출상세내역 덧붙은 칸 → 서식 칸 (PO 줄은 품의 진행만)
      for (const r of d.rows) {
        const k = extKeyOf(r)
        const want = r.po ? (r.ext?.approval ? JSON.stringify({ approval: r.ext.approval }) : '') : isBlankExt(r.ext) ? '' : JSON.stringify(r.ext)
        const cur = d.cells[k]
        if ((cur?.v ?? '') === want) continue
        if (want) d.cells[k] = { ...(cur ?? {}), v: want }
        else if (cur) {
          const rest = { ...(cur.s ? { s: cur.s } : {}), ...(cur.n ? { n: cur.n } : {}) }
          if (Object.keys(rest).length > 0) d.cells[k] = rest
          else delete d.cells[k]
        }
      }
    }
    setAll(d)
    persist(before, d)
    recordNext.current = true
    setUndoStack((u) => [...u.slice(-99), { label, before, after: d }])
    setRedoStack([])
    setError(null)
  }

  /** 기억해 둔 상태로 — 지금 줄과 같은 줄은 지금 열쇠를 쓰고, 지워진 줄은 새 줄로 다시 만든다. PO 줄은 지금 것 그대로. */
  const restore = (target: Draft) => {
    const cur = stRef.current
    if (!cur) return
    const byIdent = new Map(cur.rows.map((r) => [ident(r), r]))
    const used = new Set<string>()
    const rows: SpendRow[] = []
    for (const t of target.rows) {
      const id = ident(t)
      const c = byIdent.get(id)
      if (t.po) {
        if (c?.po) {
          // 실행 취소 — 그때 값으로 되돌린다 (PO 도 다시 고쳐진다). PO 정보(승인 등)는 지금 것.
          rows.push(poLocked(c.po) ? c : { ...t, key: c.key, po: c.po, lineId: c.lineId })
          used.add(id)
        }
        continue
      }
      if (c && !c.po) {
        rows.push({ ...t, key: c.key, lineId: lineIdOf(c) })
        used.add(id)
      } else rows.push({ ...t, key: newKey(), lineId: undefined })
    }
    for (const c of cur.rows) if (c.po && !used.has(ident(c))) rows.push(c)
    const next: Draft = { ...target, rows: withTail(rows, labelsOn, target.tail) }
    setAll(next)
    persist(cur, next)
    recordNext.current = true
  }
  const undo = () => {
    const e = undoStack[undoStack.length - 1]
    if (!e) return
    restore(e.before)
    setUndoStack(undoStack.slice(0, -1))
    setRedoStack([...redoStack, e])
    setNotice(`실행 취소: ${e.label}`)
  }
  const redo = () => {
    const e = redoStack[redoStack.length - 1]
    if (!e) return
    restore(e.after)
    setRedoStack(redoStack.slice(0, -1))
    setUndoStack([...undoStack, e])
    setNotice(`다시 실행: ${e.label}`)
  }

  /* ----------------------------------------------------------------------- */
  /* 보기 (배율 · 틀 고정 · 필터 · 정렬)                                         */
  /* ----------------------------------------------------------------------- */

  const zoom = view.zoom ?? 100
  const z = zoom / 100
  const [filters, setFilters] = useState<Partial<Record<ColId, string[]>>>({})
  const [sort, setSort] = useState<{ col: ColId; dir: 'asc' | 'desc' } | null>(null)
  const [filterPop, setFilterPop] = useState<{ col: ColId; x: number; y: number } | null>(null)

  /* ----------------------------------------------------------------------- */
  /* 칸 그리기                                                                */
  /* ----------------------------------------------------------------------- */

  const allRows = useMemo(() => st?.rows ?? [], [st])
  const jobsView = useMemo(() => jobs.map((j) => ({ ...j, subtasks: st?.subs[j.id] ?? j.subtasks })), [jobs, st])
  const spendShown = useMemo(() => {
    const active = Object.entries(filters).filter(([, v]) => v && v.length > 0) as [ColId, string[]][]
    if (active.length === 0 && !sort) return allRows
    const probe = buildGrid({ title: '', jobs: [], spend: allRows, viewIncl, mayEdit: false, readAmount: normalizeAmount, readDay: (t) => normalizeDay(t, thisYear) })
    const textOf = new Map(probe.filter((r) => r.spend).map((r) => [r.spend!.key, r]))
    let list = allRows.filter((r) => {
      const m = textOf.get(r.key)
      if (!m) return true
      if (active.length > 0 && !r.po && isBlankSpend(r)) return false
      return active.every(([c, vals]) => vals.includes(m.cells[c].text))
    })
    if (sort) {
      const num = sort.col === 'E' || sort.col === 'G' || sort.col === 'A'
      const keyOf = (r: SpendRow) => {
        const m = textOf.get(r.key)
        if (sort.col === 'C') return r.iso ?? r.day
        if (num) return m ? Number(m.cells[sort.col].text.replace(/,/g, '')) || 0 : 0
        return m ? m.cells[sort.col].text : ''
      }
      const blank = list.filter((r) => !r.po && isBlankSpend(r))
      const body = list.filter((r) => r.po || !isBlankSpend(r))
      body.sort((a, b) => {
        const x = keyOf(a)
        const y = keyOf(b)
        const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'ko')
        return sort.dir === 'asc' ? c : -c
      })
      list = [...body, ...blank]
    }
    return list
  }, [allRows, filters, sort, viewIncl, thisYear])

  const colOrder = useMemo(() => normalizeColOrder(st?.colOrder), [st?.colOrder])
  const extraRows = useMemo(() => st?.extraRows ?? [], [st?.extraRows])
  const hiddenRows = useMemo(() => st?.hidden ?? [], [st?.hidden])
  const stCells = st?.cells
  const freeValues = useMemo(() => {
    const out: Record<string, string> = {}
    if (!stCells) return out
    for (const [k, cell] of Object.entries(stCells)) {
      if (cell.v !== undefined && cell.v !== '') out[k] = cell.v
    }
    return out
  }, [stCells])
  const colLetterOf = (colId: ColId) => {
    const list: readonly string[] = isMice ? (tab === 'mest' ? MICE_EST_COLS : tab === 'mcost' ? MICE_COST_COLS : MICE_SPEND_COLS) : tab === 'estimate' && st?.est ? estimateCols(st.est) : colOrder
    const i = list.indexOf(colId)
    return i >= 0 ? colIndexToLetter(i) : colId
  }

  /** 조건부 서식 창의 열 — 기본 열은 예산 사용내역 머리 이름, 추가한 열은 'X열'. */
  const cfColumns = useMemo((): SheetColumn[] => {
    const names: Record<string, string> = { A: '순번', B: '소분류', C: '지출일자', D: '지출내역', E: '지출금액', F: '공제 분류', G: '공제 후 금액', H: 'TMS 등록', I: '상태' }
    const used = new Set<string>()
    return colOrder.map((c, i) => {
      let label = names[c] ?? `${colIndexToLetter(i)}열`
      if (used.has(label)) label = `${label}(${colIndexToLetter(i)})`
      used.add(label)
      return { key: c, label, width: 100, style: {}, spec: { key: c, label, width: 100, kind: 'text', source: 'custom' } } as SheetColumn
    })
  }, [colOrder])
  const cfLabels = useMemo(() => new Map(cfColumns.map((c) => [c.label, c.key])), [cfColumns])
  const [cfOpen, setCfOpen] = useState(false)

  const stateNow = st?.state ?? ''
  const archiveActive = mayEdit && (stateNow === PROJECT_STATE_IMC_DONE || stateNow === PROJECT_STATE_IMC_ENDED)

  const metaInfo = useMemo(
    () =>
      data
        ? {
            code: data.project.prjCode,
            rest: [
              [data.project.sday, data.project.eday].filter(Boolean).join(' ~ '),
              data.project.pmNames.length > 0 ? `총괄PM ${data.project.pmNames.join(', ')}` : '',
              mayEdit ? '' : '보기 전용 — 그 프로젝트의 PM 이나 팀장 이상만 고칠 수 있습니다',
            ]
              .filter(Boolean)
              .join('    '),
            state: stateNow || '-',
            archiveActive,
          }
        : undefined,
    [data, mayEdit, stateNow, archiveActive],
  )
  const projectModel = useMemo(
    () =>
      buildGrid({
        title: data?.project.prjName || data?.project.prjCode || '',
        meta: metaInfo,
        salesText: data?.salesIncl ? formatMoney(data.salesIncl) : '0',
        jobLabels: labelsOn,
        jobs: jobsView,
        spend: spendShown,
        allSpend: allRows,
        viewIncl,
        mayEdit,
        readAmount: normalizeAmount,
        readDay: (t: string) => normalizeDay(t, thisYear),
        colOrder,
        extraRows,
        freeValues,
        hiddenRows: hiddenRows,
      }),
    [data, metaInfo, labelsOn, jobsView, spendShown, allRows, viewIncl, mayEdit, thisYear, colOrder, extraRows, freeValues, hiddenRows],
  )
  /* MICE 시트 (2026-12-10) — 산출내역서 · 지출상세내역 */
  const msubsNow = st?.msubs
  const miceEst = useMemo(
    () =>
      isMice && data
        ? buildMiceEstGrid({
            projectName: data.project.prjName || data.project.prjCode || '',
            meta: metaInfo,
            info: data.mice,
            sday: data.project.sday,
            eday: data.project.eday,
            today: todayKst(),
            jobs,
            subs: msubsNow ?? {},
            jobLabels: labelsOn,
            mayEdit,
            freeValues,
            extraRows,
            hiddenRows,
          })
        : null,
    [isMice, data, metaInfo, jobs, msubsNow, labelsOn, mayEdit, freeValues, extraRows, hiddenRows],
  )
  useEffect(() => {
    miceFxCtx.current = { metaInfo, jobs, labelsOn }
  })
  const miceBudget = miceEst?.finalSum ?? 0n
  const miceBudgetSupply = miceEst?.supplySum ?? 0n
  const miceSpend = useMemo(
    () =>
      isMice && data
        ? buildMiceSpendGrid({
            projectName: data.project.prjName || data.project.prjCode || '',
            meta: metaInfo,
            info: data.mice,
            sday: data.project.sday,
            eday: data.project.eday,
            jobs,
            spend: spendShown,
            allSpend: allRows,
            budgetIncl: miceBudget,
            budgetSupply: miceBudgetSupply,
            viewIncl,
            jobLabels: labelsOn,
            mayEdit,
            readAmount: normalizeAmount,
            readDay: (t: string) => normalizeDay(t, thisYear),
            freeValues,
            extraRows,
            hiddenRows,
          })
        : null,
    [isMice, data, metaInfo, jobs, spendShown, allRows, miceBudget, miceBudgetSupply, viewIncl, labelsOn, mayEdit, thisYear, freeValues, extraRows, hiddenRows],
  )
  /* MICE 원가보고서 (팀장님 2026-12-14) — 결재란 기본값: 담당 = 나(내가 팀장이면 '-'), 팀장 = 내 팀장(내가 팀장이면 나). */
  const profile = useProfile(isMice)
  const pmStaff = useAssignableStaff(PM_ATTRIBUTE)
  const signers = useMemo(() => {
    const me = profile.data?.name ?? ''
    const iLead = (profile.data?.position ?? '').trim() === '팀장'
    return {
      staff: iLead ? '-' : me,
      lead: iLead ? me : (teamLeadOf(pmStaff.data?.items, profile.data?.team)?.title ?? ''),
      director: COST_DIRECTOR,
      ceo: COST_CEO,
    }
  }, [profile.data, pmStaff.data])
  const miceCost = useMemo(
    () =>
      isMice && data
        ? buildMiceCostGrid({
            projectName: data.project.prjName || data.project.prjCode || '',
            meta: metaInfo,
            info: data.mice,
            sday: data.project.sday,
            eday: data.project.eday,
            today: todayKst(),
            jobs,
            subs: msubsNow ?? {},
            spend: allRows,
            groups: readCostGroups(stCells),
            signers,
            jobLabels: labelsOn,
            mayEdit,
            freeValues,
          })
        : null,
    [isMice, data, metaInfo, jobs, msubsNow, allRows, stCells, signers, labelsOn, mayEdit, freeValues],
  )
  const stEst = st?.est ?? null
  const customerName = projectRow.data?.cusCodeName ?? ''
  const estGrid = useMemo(
    () =>
      stEst
        ? buildEstimateGrid({
            est: stEst,
            title: data?.project.prjName || data?.project.prjCode || '',
            customer: customerName,
            salesText: data?.salesIncl ? formatMoney(data.salesIncl) : '0',
            mayEdit,
            freeValues,
          })
        : null,
    [stEst, data, customerName, mayEdit, freeValues],
  )
  /** 지금 보이는 시트 — 산출내역서 탭이면 산출내역서 칸 배치. */
  const onEst = !isMice && tab === 'estimate' && !!estGrid
  /** MICE 산출내역서 탭. */
  const onMest = isMice && tab === 'mest' && !!miceEst
  /** MICE 원가보고서 탭. */
  const onMcost = isMice && tab === 'mcost' && !!miceCost
  /** 산출내역서처럼 다루는 탭 (틀 고정 따로 · 수정 기록 'estimate'). */
  const estLike = onEst || onMest || onMcost
  /** 열이 고정된 시트 — 열 추가·옮기기·숨기기·조건부 서식 없음. */
  const fixedCols = onEst || isMice
  const model = useMemo(
    () => (onMest && miceEst ? miceEst.rows : onMcost && miceCost ? miceCost.rows : isMice ? (miceSpend ?? NO_ROWS) : onEst && estGrid ? estGrid.rows : projectModel),
    [onMest, miceEst, onMcost, miceCost, isMice, miceSpend, onEst, estGrid, projectModel],
  )
  /** 이 시트의 모든 열 (숨긴 열 포함 — 열 글자·수식 주소는 이것으로). */
  const fullCols: string[] = useMemo(
    () => (isMice ? (onMest ? MICE_EST_COL_LIST : onMcost ? MICE_COST_COL_LIST : MICE_SPEND_COL_LIST) : onEst && estGrid ? estGrid.cols : colOrder),
    [isMice, onMest, onMcost, onEst, estGrid, colOrder],
  )
  const hideSet = new Set(fixedCols ? [] : (st?.hideCols ?? []))
  /** 화면에 그리는 열. */
  const sheetCols: string[] = hideSet.size > 0 ? fullCols.filter((c) => !hideSet.has(c)) : fullCols
  const rowById = useMemo(() => new Map(model.map((r) => [r.id, r])), [model])
  const rowNo = useMemo(() => new Map(model.map((r, i) => [r.id, i + 1])), [model])

  /*
   * 셀 수정 기록 (팀장님 2026-12-09, db/036) — 동작·실행취소·재실행으로 고칠 수 있는 칸의 값이 바뀌면 남긴다.
   * 보기만 바뀐 것(필터·정렬·공급가/부·포)은 동작이 아니라 남지 않는다. 새로 만든 줄은 저장이 끝난 뒤 줄 id 열쇠로 바꿔 보낸다.
   */
  useEffect(() => {
    const sheetName = estLike ? 'estimate' : 'project'
    const map = new Map<string, { v: string; addr: string }>()
    model.forEach((row, i) => {
      for (const c of fullCols) {
        const cell = row.cells[c]
        if (!cell?.editable) continue
        map.set(fmtKey(row, c), { v: cell.raw ?? cell.text, addr: `${colIndexToLetter(fullCols.indexOf(c))}${String(i + 1)}` })
      }
    })
    const prev = lastCells.current
    lastCells.current = { sheet: sheetName, map }
    const want = recordNext.current
    recordNext.current = false
    if (!want || !prev || prev.sheet !== sheetName || !mayEdit) return
    const out: { sheet: 'project' | 'estimate'; key: string; addr: string; old: string; new: string }[] = []
    for (const [k, now] of map) {
      const was = prev.map.get(k)?.v ?? ''
      if (was !== now.v) out.push({ sheet: sheetName, key: k, addr: now.addr, old: was, new: now.v })
    }
    if (out.length === 0 || out.length > 500) return
    void (async () => {
      await Promise.all([...chains.current.values()])
      const fixed = out.map((it) => {
        const m = /^(new:\d+):(.+)$/.exec(it.key)
        const id = m ? idByKey.current.get(m[1]!) : undefined
        return id ? { ...it, key: `line:${id}:${m![2]!}` } : it
      })
      await postImcCellHistory(projectId, fixed)
    })().catch(() => undefined)
  }, [model, fullCols, estLike, mayEdit, projectId])
  const [histCell, setHistCell] = useState<{ sheet: 'project' | 'estimate'; key: string; title: string } | null>(null)

  const styleAt = (row: GridRowModel, col: ColId): PmStyle => {
    const m = row.cells[col]
    const own = (st?.cells[fmtKey(row, col)]?.s ?? {}) as PmStyle
    const out: PmStyle = { ...(m?.base ?? {}), ...clean(own) }
    if (m?.bad && !own.fg) out.fg = '#C00000'
    return out
  }

  /* --- 소분류 목록 · 달력 · 우클릭 메뉴 --- */
  /** 소분류를 고르는 목록의 줄 — MICE 는 MICE 세부작업에서 (같은 작업 안 같은 소분류는 한 번). */
  const subSource = useMemo(
    () =>
      isMice
        ? jobs.map((j) => ({ j, list: (msubsNow?.[j.id] ?? []).filter((s) => !s.kind).map((s) => ({ major: s.major, minor: s.minor })) }))
        : jobsView.map((j) => ({ j, list: j.subtasks.map((s) => ({ major: s.major, minor: s.minor })) })),
    [isMice, jobs, msubsNow, jobsView],
  )
  const subOptions = useMemo(
    () =>
      subSource.flatMap(({ j, list }) =>
        [...new Set(list.map((s) => s.minor.trim()).filter(Boolean))].map((minor) => ({
          jobId: j.id,
          minor,
          label: subSource.length > 1 ? `${minor} (${j.jobName || j.jobCode || ''})` : minor,
        })),
      ),
    [subSource],
  )
  const minorNames = useMemo(() => [...new Set(subOptions.map((o) => o.minor))], [subOptions])
  const majorNames = useMemo(() => [...new Set(subSource.flatMap(({ list }) => list.map((s) => s.major.trim()).filter(Boolean)))], [subSource])
  const [subPick, setSubPick] = useState<{ key: string; x: number; y: number } | null>(null)
  // 한 번 눌러 여는 목록 (팀장님 2026-12-24 — 더블클릭해야 열리던 칸, 지출상세내역 대·소항목).
  const [listPick, setListPick] = useState<{ rowId: string; col: ColId; x: number; y: number; list: readonly string[] } | null>(null)
  /** 작업에서 정한 소항목 — 대항목을 골랐으면 그 대항목의 것만 (목록에 없는 대항목이면 전부). */
  const minorsOf = (major: string): string[] => {
    const all = subSource.flatMap(({ list }) => list.map((s) => ({ major: s.major.trim(), minor: s.minor.trim() }))).filter((s) => s.minor)
    const hit = major.trim() ? all.filter((s) => s.major === major.trim()) : []
    return [...new Set((hit.length > 0 ? hit : all).map((s) => s.minor))]
  }
  const calAnchor = useRef<HTMLElement | null>(null)
  const [calKey, setCalKey] = useState<string | null>(null)
  /** 우클릭 메뉴 — col 이 있으면 칸 우클릭(잘라내기·복사·붙여넣기·메모·서식 + 행), 없으면 행 번호 우클릭. */
  const [menu, setMenu] = useState<{ rowId: string; x: number; y: number; col?: ColId; inSel?: boolean } | null>(null)
  const [colMenu, setColMenu] = useState<{ colId: ColId; x: number; y: number } | null>(null)
  const [statePick, setStatePick] = useState<{ x: number; y: number } | null>(null)
  const popRef = useRef<HTMLDivElement | null>(null)
  useFitInView(popRef)
  useEffect(() => {
    if (!menu && !colMenu && !subPick && !statePick && !listPick) return
    // 메뉴 바깥을 누르면 닫는다 (팀장님 2026-12-08 — [닫기] 없음).
    const onDown = (e: PointerEvent) => {
      if (popRef.current && popRef.current.contains(e.target as Node)) return
      setMenu(null)
      setColMenu(null)
      setSubPick(null)
        setListPick(null)
      setStatePick(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenu(null)
        setColMenu(null)
        setSubPick(null)
        setListPick(null)
        setStatePick(null)
      }
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu, colMenu, subPick, statePick, listPick])

  /* --- [등록] / [PO 생성됨] --- */
  const [reg, setReg] = useState<{ key: string; line: Line; memo: string } | null>(null)
  /** MICE [등록] — 그 줄 값을 채운 MICE PO 등록창. */
  const [miceReg, setMiceReg] = useState<{ key: string; jobId: string; line: MiceLine } | null>(null)
  const [editPoId, setEditPoId] = useState<string | null>(null)
  /** 품의 기안 (팀장님 2026-12-14) — 지출상세내역 M열 [품의 기안]·우클릭. 고른 PO 줄의 PO id. */
  const [approvalIds, setApprovalIds] = useState<string[] | null>(null)
  /** 품의를 올리면 서버가 품의 진행 칸에 '완료' 를 적는다 — 화면도 같은 값으로 (실행 취소 대상 아님: 결재를 올린 사실). */
  const approvalMarked = (ids: readonly string[]) => {
    const cur = stRef.current
    if (!cur || ids.length === 0) return
    const set = new Set(ids)
    const done = JSON.stringify({ approval: '완료' })
    const cells = { ...cur.cells }
    for (const id of set) cells[`po:${id}:ext`] = { ...(cells[`po:${id}:ext`] ?? {}), v: done }
    setAll({
      ...cur,
      cells,
      rows: cur.rows.map((r) => (r.po && set.has(r.po.id) ? { ...r, ext: { ...(r.ext ?? EMPTY_EXT), approval: '완료' } } : r)),
    })
  }
  const editPo = usePurchaseOrder(editPoId)
  const openRegister = async (r: SpendRow) => {
    await save(r.key)
    const cur = stRef.current?.rows.find((x) => x.key === r.key) ?? r
    if (isMice) {
      const e = cur.ext ?? EMPTY_EXT
      const pay = payFromText(e.pay)
      const iso = cur.day.trim() ? lineIso(cur as Line, readDay) : null
      setMiceReg({
        key: r.key,
        jobId: cur.jobId || fallbackJob,
        line: {
          major: e.major,
          minor: cur.subtask,
          ...(iso ? { day: `${iso.slice(0, 4)}.${iso.slice(5, 7)}.${iso.slice(8, 10)}`, iso } : { day: cur.day }),
          vendor: e.vendor,
          memo: cur.memo,
          amount: cur.amount,
          kind: cur.kind as DeductKind,
          ...pay,
          spender: e.spender,
        },
      })
      return
    }
    setReg({
      key: r.key,
      // 지출내역은 PO 표의 지출내역 칸으로 (팀장님 2026-12-08) — 비고는 비워 둔다.
      line: { jobId: cur.jobId || fallbackJob, subtask: cur.subtask, day: cur.day, iso: cur.iso, memo: cur.memo, amount: cur.amount, kind: cur.kind },
      memo: '',
    })
  }
  const afterPoSaved = async (message: string, saved?: { id: string; poCode: string }) => {
    setNotice(message)
    const regKey = reg?.key ?? miceReg?.key
    if (regKey && saved) {
      const r = stRef.current?.rows.find((x) => x.key === regKey)
      const id = r ? lineIdOf(r) : idByKey.current.get(regKey)
      try {
        if (id) await writes.update.mutateAsync({ id, input: { poId: saved.id } })
      } catch (err) {
        setError(err)
      }
    }
    await writes.refresh()
  }

  /* --- 칸 값 고치기 --- */
  const applySpend = (r: SpendRow, col: ColId, raw: string): SpendRow => {
    const t = raw.trim()
    if (col === 'B') {
      const hit = subOptions.find((o) => o.minor === t && o.jobId === r.jobId) ?? subOptions.find((o) => o.minor === t)
      // PO 줄은 작업을 바꾸지 않는다 (PO 의 작업은 PO 창에서).
      return { ...r, subtask: t, jobId: r.po ? r.jobId : (hit?.jobId ?? r.jobId) }
    }
    if (col === 'C') return { ...r, ...withDay(r as Line, t, readDay) }
    if (col === 'D') return { ...r, memo: raw }
    if (col === 'E') {
      const n = t ? normalizeAmount(t) : ''
      return { ...r, amount: n === null ? t : n.replace(/,/g, '') }
    }
    if (col === 'F') {
      if (!t) return r
      const hit = deductFromText(t) ?? DEDUCT_KINDS.find((d) => d.label === t || t.replace(/\s/g, '').includes(d.label.replace(/\s/g, '').replace('공제', '')))?.value
      return hit ? { ...r, kind: hit } : r
    }
    return r
  }
  /** MICE 지출상세내역 칸 — 덧붙은 칸은 ext, 나머지는 IMC 와 같은 칸 규칙(소분류·지출일자·지출내역·금액·공제). */
  const applyMiceSpend = (r: SpendRow, col: ColId, raw: string): SpendRow => {
    const f = MICE_SPEND_FIELD[col]
    const t = raw.trim()
    const e = { ...(r.ext ?? EMPTY_EXT) }
    if (f === 'major') return { ...r, ext: { ...e, major: t } }
    if (f === 'vendor') return { ...r, ext: { ...e, vendor: t } }
    if (f === 'pay') return { ...r, ext: { ...e, pay: payFromText(t).pay } }
    if (f === 'spender') return { ...r, ext: { ...e, spender: t } }
    if (f === 'kind') {
      const hit = deductFromText(t)
      return hit ? { ...r, kind: hit } : r
    }
    if (f === 'approval') return { ...r, ext: { ...e, approval: APPROVAL_CHOICES.find((c) => c === t.replace(/\s/g, '')) ?? t } }
    const imcCol = { subtask: 'B', day: 'C', memo: 'D', amount: 'E' }[f as string]
    return imcCol ? applySpend(r, imcCol, raw) : r
  }
  /** MICE 산출내역서 세부작업 칸 — 숫자 칸은 숫자만, 단가·수량이면 금액 다시 계산 (miceSubtasks.setMiceCells). */
  const applyMiceTop = (d: Draft, row: GridRowModel, col: ColId, raw: string): string | null => {
    const jobId = row.jobId
    const key = MICE_TOP_FIELD[col]
    if (!jobId || row.index === undefined || !key) return null
    const list = d.msubs[jobId] ?? []
    const numeric = key === 'unitPrice' || key === 'qty1' || key === 'qty2' || key === 'amount'
    const text = numeric ? raw.replace(/[,\s원₩]/g, '') : key === 'note' || key === 'content' ? raw : raw.trim()
    if (numeric && readMiceNumber(text) === null) return `'${raw.trim()}' 은(는) 숫자로 읽을 수 없습니다.`
    d.msubs[jobId] = setMiceCells(list, [{ r: row.index, key, text }], true, miceVatIncl(list))
    return null
  }
  const applyTop = (d: Draft, row: GridRowModel, col: ColId, raw: string): string | null => {
    const jobId = row.jobId
    if (!jobId || row.index === undefined) return null
    const list = d.subs[jobId] ?? []
    if (row.index >= list.length) {
      if (!raw.trim()) return null
      list.push(blankSub(viewIncl))
    }
    const s = list[row.index]!
    const t = raw.trim()
    if (col === 'A') s.major = t
    else if (col === 'B') s.minor = t
    else if (col === 'C' || col === 'D') {
      const v = t ? normalizeAmount(t) : null
      if (t && v === null) return `'${t}' 은(는) 금액으로 읽을 수 없습니다.`
      const amount = v === null ? null : v.replace(/,/g, '')
      if (col === 'C') {
        s.face = amount
        s.faceVatIncl = viewIncl
      } else {
        s.real = amount
        s.realVatIncl = viewIncl
      }
    }
    d.subs[jobId] = list
    return null
  }
  /** 산출내역서 칸 고치기 — 단가·수량은 금액에 맞춰 서로 계산 (estimateModel.editLine). */
  const applyEst = (d: Draft, row: GridRowModel, field: EstField, raw: string): string | null => {
    const est = d.est
    if (!est) return null
    const t = raw.trim()
    const num = (x: string) => x.replace(/[,\s원₩%]/g, '')
    const badNum = (x: string) => num(x) !== '' && estNum(num(x)) === null
    if (field === 'issued') {
      if (!t) return null
      const iso = readDay(t)
      if (!iso) return `'${t}' 은(는) 날짜로 읽을 수 없습니다.`
      est.issued = iso
      return null
    }
    if (field === 'adminRate' || field === 'profitRate' || field === 'budget') {
      if (badNum(t)) return `'${t}' 은(는) 숫자로 읽을 수 없습니다.`
      est[field] = num(t) || (field === 'budget' ? '' : '0')
      return null
    }
    if (field === 'roundUnit') {
      const v = readRoundUnit(t)
      if (!v) return `절사 단위는 ${ROUND_UNITS.map(([, l]) => l).join(' · ')} 중에서 고르세요.`
      est.roundUnit = v
      return null
    }
    const i = row.estIndex
    if (i === undefined || !est.lines[i]) return null
    const line = est.lines[i]
    if (field === 'price' || field === 'qty' || field === 'qty2') {
      if (badNum(t)) return `'${t}' 은(는) 숫자로 읽을 수 없습니다.`
      est.lines[i] = editLine(line, field, num(t), est.showQty2)
      return null
    }
    est.lines[i] = { ...line, [field]: field === 'note' ? raw : t }
    return null
  }
  const writeCells = (label: string, edits: { rowId: string; col: ColId; text: string }[]) => {
    const problems: string[] = []
    act(label, (d) => {
      for (const e of edits) {
        const row = rowById.get(e.rowId)
        const cell = row?.cells[e.col]
        if (!row || !cell || !cell.editable) continue
        if (cell.free) {
          const k = fmtKey(row, e.col)
          const old = d.cells[k] ?? {}
          const next = {
            ...(old.s ? { s: old.s } : {}),
            ...(old.n ? { n: old.n } : {}),
            ...(e.text !== '' ? { v: e.text } : {}),
          }
          if (Object.keys(next).length === 0) delete d.cells[k]
          else d.cells[k] = next
        } else if (row.spend) {
          const i = d.rows.findIndex((x) => x.key === row.spend!.key)
          if (i >= 0) d.rows[i] = isMice ? applyMiceSpend(d.rows[i]!, e.col, e.text) : applySpend(d.rows[i]!, e.col, e.text)
        } else if (row.kind === 'mtop') {
          // '=' 수식 (팀장님 2026-12-14) — 수식은 서식 칸에, 값은 아래 syncMiceFormulas 가 세부작업에 넣는다.
          const k = fmtKey(row, e.col)
          const old = d.cells[k]
          if (cell.fx && isFormula(e.text)) {
            d.cells[k] = { ...(old ?? {}), v: e.text.trim() }
            continue
          }
          if (old?.v !== undefined) {
            const rest = { ...(old.s ? { s: old.s } : {}), ...(old.n ? { n: old.n } : {}) }
            if (Object.keys(rest).length > 0) d.cells[k] = rest
            else delete d.cells[k]
          }
          const p = applyMiceTop(d, row, e.col, e.text)
          if (p) problems.push(p)
        } else if (row.kind === 'top') {
          const p = applyTop(d, row, e.col, e.text)
          if (p) problems.push(p)
        } else if (row.kind === 'est' && cell.est) {
          const p = applyEst(d, row, cell.est, e.text)
          if (p) problems.push(p)
        }
      }
    })
    if (problems.length > 0) setNotice(problems[0]!)
  }
  const onCellsChanged = (changes: CellChange<SheetCell>[]) => {
    const edits = changes
      .filter((c) => String(c.columnId) !== RH)
      .map((c) => ({ rowId: String(c.rowId), col: String(c.columnId) as ColId, text: c.newCell.text ?? '' }))
    if (edits.length === 0) return
    const label = edits.length > 1 ? `칸 ${String(edits.length)}개 고치기` : '칸 고치기'
    /*
     * 끌어 채우기·붙여넣기로 DB 와 이어진 줄(예산 사용내역 지출 줄·PO 줄·세부작업 줄)이 여러 개 한꺼번에 바뀌면 먼저 묻는다
     * (PM 시트와 같은 규칙 — 시트 만들기 기본 원칙 1장, 2026-12-09). 자유 칸·산출내역서는 묻지 않는다.
     */
    const linked = new Set<string>()
    for (const e of edits) {
      const row = rowById.get(e.rowId)
      const cell = row?.cells[e.col]
      if (!row || !cell?.editable || cell.free) continue
      if (row.spend) linked.add(row.spend.po ? `po:${row.spend.po.id}` : row.spend.key)
      else if ((row.kind === 'top' || row.kind === 'mtop') && row.jobId) linked.add(`${row.jobId}:${String(row.index)}`)
    }
    if (linked.size <= 1) {
      writeCells(label, edits)
      return
    }
    void askConfirm({
      title: '여러 행 바꾸기',
      message: `${String(linked.size)}개 행이 한꺼번에 바뀝니다. 바꿀까요?`,
      detail: '세부작업·예산 사용내역(PO 포함)에 바로 저장됩니다. 바꾼 뒤 Ctrl+Z 로 되돌릴 수 있습니다.',
      confirmLabel: '바꾸기',
      tone: 'warn',
    }).then((ok) => {
      if (ok) writeCells(label, edits)
    })
  }

  /* --- 고른 칸 --- */
  const [focus, setFocus] = useState<{ rowId: string; col: ColId } | null>(null)
  const [ranges, setRanges] = useState<{ rowIds: string[]; cols: ColId[] }[]>([])
  const [fxDraft, setFxDraft] = useState<{ key: string; text: string } | null>(null)
  /** 합친 칸 안의 열 → 그 합친 칸의 첫 열 (제목·띠 칸을 눌러도 꾸밈이 보이는 칸에 간다). */
  const ownerCol = (row: GridRowModel, col: ColId): ColId => {
    let owner: ColId = col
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
    if (col === RH || rowId === LETTERS || !rowById.has(rowId)) {
      setFocus(null)
      return
    }
    setFocus({ rowId, col: ownerCol(rowById.get(rowId)!, col) })
  }
  const onSelectionChanged = (rs: Range[]) => {
    setRanges(
      rs.map((r) => ({
        rowIds: r.rows.map((x) => String(x.rowId)).filter((id) => rowById.has(id)),
        cols: (r.columns.some((c) => String(c.columnId) === RH) ? [...sheetCols] : r.columns.map((c) => String(c.columnId)).filter((c) => c !== RH)) as ColId[],
      })),
    )
  }
  const targets = (): { row: GridRowModel; col: ColId; t: boolean; b: boolean; l: boolean; r: boolean }[] => {
    const out: { row: GridRowModel; col: ColId; t: boolean; b: boolean; l: boolean; r: boolean }[] = []
    const seen = new Set<string>()
    const list = ranges.length > 0 ? ranges : focus ? [{ rowIds: [focus.rowId], cols: [focus.col] }] : []
    for (const rg of list) {
      rg.rowIds.forEach((rid, ri) => {
        const row = rowById.get(rid)
        if (!row) return
        rg.cols.forEach((raw, ci) => {
          const col = ownerCol(row, raw)
          const k = fmtKey(row, col)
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

  /* --- 꾸밈 --- */
  const applyStyle = (patch: PmStyle | ((t: ReturnType<typeof targets>[number], own: PmStyle) => PmStyle), label: string) => {
    if (!mayEdit) return
    const ts = targets()
    if (ts.length === 0) return
    act(label, (d) => {
      for (const t of ts) {
        const k = fmtKey(t.row, t.col)
        const old = d.cells[k] ?? {}
        const own = (old.s ?? {}) as PmStyle
        const p = typeof patch === 'function' ? patch(t, own) : patch
        const s = clean({ ...own, ...p })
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
    if (!mayEdit) return
    const ts = targets()
    act('서식 지우기', (d) => {
      for (const t of ts) {
        const k = fmtKey(t.row, t.col)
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
    const k = fmtKey(row, at.col)
    openNoteEditor(st?.cells[k]?.n ?? '', focusedCellAnchor(fromMenu), (text) => act(text ? '메모' : '메모 지우기', (d) => patchCell(d, k, { n: text })))
  }
  const linkOfKey = (k: string) => {
    const v = st?.cells[k]?.s?.link
    return typeof v === 'string' ? v : null
  }
  const linkTextOfKey = (k: string) => {
    const v = st?.cells[k]?.s?.linkText
    return typeof v === 'string' ? v : null
  }
  const editLink = (at: { rowId: string; col: string } | null = focus, fromMenu = false) => {
    const row = at ? rowById.get(at.rowId) : undefined
    const cell = at ? row?.cells[at.col] : undefined
    if (!mayEdit || !at || !row || !cell) return
    const k = fmtKey(row, at.col)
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
    const k = fmtKey(row, col)
    // 사람이 넣은 링크는 지우면 끝, 자동 링크는 '지운 주소' 로 기억한다.
    const auto = findUrl(row.cells[col]?.text ?? '')
    act('링크 지우기', (d) => patchCell(d, k, { link: auto && auto.url === url ? `!${url}` : null }))
  }
  const clearValues = (): boolean => {
    const ts = targets().filter((t) => t.row.cells[t.col]?.editable && t.row.cells[t.col]?.role !== 'kind')
    if (ts.length === 0) return false
    writeCells('지우기', ts.map((t) => ({ rowId: t.row.id, col: t.col, text: '' })))
    return true
  }

  /* --- 행·열 넣기 · 지우기 --- */
  const insertCol = (colId: ColId, where: 'left' | 'right') => {
    setColMenu(null)
    act(where === 'left' ? '왼쪽에 열 추가' : '오른쪽에 열 추가', (d) => {
      const idx = d.colOrder.indexOf(colId)
      if (idx < 0) return
      const added = nextColId(d.colOrder)
      d.colOrder.splice(where === 'left' ? idx : idx + 1, 0, added)
    })
  }
  const deleteCol = (colId: ColId) => {
    setColMenu(null)
    if (isBaseCol(colId)) return
    act('열 지우기', (d) => {
      d.colOrder = d.colOrder.filter((c) => c !== colId)
      delete d.cols[colId]
      const suffix = `:${colId}`
      for (const k of Object.keys(d.cells)) {
        if (k.endsWith(suffix)) delete d.cells[k]
      }
    })
  }
  /** 열 머리 메뉴가 다룰 열 — 고른 열 안을 눌렀으면 고른 열 모두, 아니면 그 열. */
  const menuCols = (colId: ColId): ColId[] => {
    const picked = [...new Set(ranges.flatMap((r) => (r.rowIds.length >= model.length ? r.cols : [])))]
    return picked.includes(colId) ? fullCols.filter((c) => picked.includes(c)) : [colId]
  }
  /** 열 숨기기 (시트 만들기 기본 원칙 8장, 2026-12-09) — 이 컴퓨터에만, 실행취소 됨. */
  const hideCols = (colId: ColId) => {
    setColMenu(null)
    const cols = menuCols(colId)
    if (sheetCols.length - cols.length < 1) {
      setNotice('열을 모두 숨길 수는 없습니다.')
      return
    }
    act(cols.length > 1 ? `열 ${String(cols.length)}개 숨기기` : `${colLetterOf(colId)}열 숨기기`, (d) => {
      d.hideCols = [...new Set([...d.hideCols, ...cols])]
    })
  }
  const showAllCols = () => {
    setColMenu(null)
    act('숨긴 열 모두 보이기', (d) => (d.hideCols = []))
  }
  /**
   * 열 끌어 옮기기 (팀장님 2026-12-09 '시트 원칙 점검' ④) — 열 머리 글자를 눌러 고른 뒤 끌어 놓는다.
   * 칸 수식의 주소도 엑셀처럼 따라 바뀐다 (C5 를 쓰던 수식은 옮긴 뒤의 그 열 글자로).
   */
  const reorderCols = (targetColumnId: Id, columnIds: Id[], dropPosition: string) => {
    const moving = columnIds.map(String).filter((c) => c !== RH)
    if (moving.length === 0 || fixedCols) return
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
        if (k.startsWith(EST_PREFIX) || !cell.v || !cell.v.trimStart().startsWith('=')) continue
        const v = remapFormulaColumns(cell.v, map)
        if (v !== cell.v) d.cells[k] = { ...cell, v }
      }
    })
  }
  /** 끝 빈 입력 줄 수 — 작업별이면 작업마다 센 것 중 가장 적은 수. */
  const trailingBlanks = (rows: SpendRow[]): number => {
    const count = (list: SpendRow[]) => {
      let n = 0
      for (let i = list.length - 1; i >= 0 && !list[i]!.po && isBlankSpend(list[i]!); i--) n++
      return n
    }
    if (labelsOn && jobs.length > 0) return Math.min(...jobs.map((j) => count(rows.filter((r) => r.jobId === j.id))))
    return count(rows)
  }
  const addSubtaskRow = (jobId: string) => {
    setMenu(null)
    act('세부작업 행 추가', (d) => {
      if (isMice) {
        const list = d.msubs[jobId] ?? []
        const special = list.findIndex((r) => !!r.kind)
        const at = special < 0 ? list.length : special
        list.splice(at, 0, blankMiceRow(miceVatIncl(list)))
        d.msubs[jobId] = list
        return
      }
      const list = d.subs[jobId] ?? []
      list.push(blankSub(viewIncl))
      d.subs[jobId] = list
    })
  }
  /** [산출내역서 생성·새로고침] (팀장님 2026-12-09) — 지금 시트의 세부작업으로, 입력값은 살린다. */
  const makeEstimate = () => {
    const cur = stRef.current
    const withSubs = jobs.map((j) => ({ ...j, subtasks: cur?.subs[j.id] ?? j.subtasks }))
    const had = !!cur?.est
    act(had ? '산출내역서 새로고침' : '산출내역서 생성', (d) => (d.est = generateEstimate(withSubs, d.est, todayKst())))
    setTab('estimate')
    setNotice(had ? '세부작업을 다시 가져와 산출내역서를 고쳤습니다.' : "산출내역서를 만들었습니다 — 아래 '산출내역서' 시트입니다.")
  }
  const deleteEstimate = async () => {
    const ok = await askConfirm({
      title: '산출내역서 시트 삭제',
      message: "'산출내역서' 시트를 지울까요?",
      detail: '넣어 둔 중분류·단가·수량·단위·비고도 함께 지워집니다. 실행취소(Ctrl+Z)로 되돌릴 수 있습니다.',
      confirmLabel: '지우기',
      tone: 'danger',
    })
    if (!ok) return
    setTab('project')
    act('산출내역서 시트 삭제', (d) => (d.est = null))
  }
  /** 산출내역서 열 넣고 빼기 — 2차 수량 열을 빼면 2차 수량은 1 로 보고 수량을 다시 계산한다. */
  const toggleEstCol = (which: 'mid' | 'qty2') => {
    const cur = stRef.current?.est
    if (!cur) return
    if (which === 'mid') {
      act(cur.showMid ? '중분류 열 빼기' : '중분류 열 넣기', (d) => {
        if (d.est) d.est.showMid = !d.est.showMid
      })
      return
    }
    act(cur.showQty2 ? '2차 수량 열 빼기' : '2차 수량 열 넣기', (d) => {
      if (!d.est) return
      const on = !d.est.showQty2
      d.est.showQty2 = on
      d.est.lines = d.est.lines.map((l) => (estNum(l.price) ? editLine(l, 'price', l.price, on) : l))
    })
  }
  const [estCal, setEstCal] = useState(false)
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number } | null>(null)
  /** 작업별 라벨링 — 그 작업 묶음 끝(그 작업의 빈 줄 앞)에 지출 줄 하나. */
  const addSpendRow = (jobId: string) => {
    setMenu(null)
    act('지출 행 추가', (d) => {
      let at = -1
      for (let i = d.rows.length - 1; i >= 0; i--) {
        const r = d.rows[i]!
        if (r.jobId !== jobId) continue
        if (!r.po && isBlankSpend(r)) at = i
        else break
      }
      if (at < 0) d.rows.push(blankRow(jobId))
      else d.rows.splice(at, 0, blankRow(jobId))
    })
  }
  const menuRows = (rowId: string): GridRowModel[] => {
    const clicked = rowById.get(rowId)
    if (!clicked) return []
    const picked = new Set(ranges.flatMap((r) => r.rowIds))
    const same = (r: GridRowModel) =>
      clicked.spend
        ? !!r.spend
        : clicked.kind === 'top' || clicked.kind === 'mtop'
          ? r.kind === clicked.kind && r.jobId === clicked.jobId
          : clicked.kind === 'extra'
            ? r.kind === 'extra'
            : r.id === clicked.id
    const list = picked.has(rowId) ? model.filter((r) => picked.has(r.id) && same(r)) : [clicked]
    return list.length > 0 ? list : [clicked]
  }
  const insertRows = (rowId: string, where: 'above' | 'below') => {
    const rows = menuRows(rowId)
    const first = rows[0]
    const last = rows[rows.length - 1]
    if (!first || !last) return
    const n = rows.length
    setMenu(null)
    if (first.spend) {
      act(`행 ${String(n)}개 넣기`, (d) => {
        const anchorKey = (where === 'above' ? first : last).spend!.key
        const i = d.rows.findIndex((r) => r.key === anchorKey)
        const at = where === 'above' ? i : i + 1
        d.rows.splice(at, 0, ...Array.from({ length: n }, () => blankRow(first.spend!.jobId || fallbackJob)))
      })
    } else if (first.kind === 'mtop' && first.jobId) {
      act(`세부작업 행 ${String(n)}개 넣기`, (d) => {
        const list = d.msubs[first.jobId!] ?? []
        const at = where === 'above' ? first.index! : last.index! + 1
        list.splice(at, 0, ...Array.from({ length: n }, () => blankMiceRow(miceVatIncl(list))))
        d.msubs[first.jobId!] = list
      })
    } else if (first.kind === 'top' && first.jobId) {
      act(`세부작업 행 ${String(n)}개 넣기`, (d) => {
        const list = d.subs[first.jobId!] ?? []
        const at = where === 'above' ? first.index! : last.index! + 1
        list.splice(at, 0, ...Array.from({ length: n }, () => blankSub(viewIncl)))
        d.subs[first.jobId!] = list
      })
    } else {
      // 그 외 위치는 프로젝트 미연동 자유 행으로 넣는다.
      const firstIdx = model.findIndex((r) => r.id === first.id)
      const anchor = where === 'above' ? (firstIdx > 0 ? model[firstIdx - 1]!.id : null) : last.id
      if (!anchor) return
      act(`행 ${String(n)}개 넣기`, (d) => {
        let prev = anchor
        const created: ImcExtraRow[] = []
        for (let i = 0; i < n; i++) {
          const id = nextExtraRowId([...d.extraRows, ...created])
          created.push({ id, after: prev })
          prev = id
        }
        // 기존에 anchor 바로 아래에 붙어 있던 자유 행은 새로 넣은 마지막 행 아래로 이어준다.
        for (const ex of d.extraRows) {
          if (ex.after === anchor) ex.after = prev
        }
        d.extraRows.push(...created)
      })
    }
  }
  const deleteRows = async (rowId: string) => {
    const rows = menuRows(rowId)
    setMenu(null)
    if (rows[0]?.spend) {
      const pos = rows.map((r) => r.spend!).filter((r) => r.po)
      const locked = pos.filter((r) => poLocked(r.po!))
      if (locked.length > 0) {
        await showAlert({ title: 'PO 줄 지우기', message: '승인·지급된 PO는 지울 수 없습니다.', detail: locked.map((r) => r.po!.poCode).join(', '), tone: 'warn' })
        return
      }
      if (pos.length > 0) {
        const ok = await askConfirm({
          title: 'PO 줄 지우기',
          message: `PO ${pos.map((r) => r.po!.poCode).join(', ')} 도 함께 삭제됩니다. 지울까요?`,
          detail: 'PO 삭제는 실행 취소로 되돌릴 수 없습니다.',
          confirmLabel: '지우기',
          tone: 'danger',
        })
        if (!ok) return
      }
      const keys = new Set(rows.map((r) => r.spend!.key))
      const drafts = rows.filter((r) => !r.spend!.po)
      if (drafts.length > 0)
        act(`행 ${String(drafts.length)}개 지우기`, (d) => {
          d.rows = d.rows.filter((r) => r.po || !keys.has(r.key))
          // 끝의 빈 입력 줄을 지웠으면 그 수를 기억한다 — 자동으로 다시 생기지 않게 (팀장님 2026-12-09)
          if (drafts.some((r) => isBlankSpend(r.spend!))) d.tail = trailingBlanks(d.rows)
        })
      if (pos.length > 0) {
        try {
          for (const r of pos) {
            await deletePo.mutateAsync(r.po!.id)
            if (r.lineId) await writes.remove.mutateAsync(r.lineId)
          }
          setNotice(`PO ${String(pos.length)}건을 삭제했습니다.`)
        } catch (err) {
          setError(err)
        }
        await writes.refresh()
      }
      return
    }
    const mtop = rows.filter((r) => r.kind === 'mtop' && r.jobId && r.index !== undefined)
    if (mtop.length > 0) {
      act(`세부작업 행 ${String(mtop.length)}개 지우기`, (d) => {
        const drop = new Set(mtop.map((r) => `${r.jobId!}:${String(r.index)}`))
        for (const jobId of new Set(mtop.map((r) => r.jobId!))) {
          d.msubs[jobId] = (d.msubs[jobId] ?? []).filter((_, i) => !drop.has(`${jobId}:${String(i)}`))
        }
      })
      return
    }
    const top = rows.filter((r) => r.kind === 'top' && r.jobId && r.index !== undefined)
    if (top.length > 0) {
      act(`세부작업 행 ${String(top.length)}개 지우기`, (d) => {
        const drop = new Set(top.map((r) => `${r.jobId!}:${String(r.index)}`))
        for (const jobId of new Set(top.map((r) => r.jobId!))) {
          d.subs[jobId] = (d.subs[jobId] ?? []).filter((_, i) => !drop.has(`${jobId}:${String(i)}`))
        }
      })
      return
    }
    // 표 사이 빈 줄 등 — 숨겨 둔다 (팀장님 2026-12-09 '공백행 지울 수 있게'), 실행취소로 되살림
    const blanks = rows.filter((r) => BLANK_KINDS.has(r.kind))
    if (blanks.length > 0) {
      act(`빈 행 ${String(blanks.length)}개 지우기`, (d) => {
        d.hidden = [...new Set([...d.hidden, ...blanks.map((r) => r.id)])]
      })
      return
    }
    const extras = rows.filter((r) => r.kind === 'extra')
    if (extras.length > 0) {
      act(`행 ${String(extras.length)}개 지우기`, (d) => {
        for (const ex of extras) {
          const found = d.extraRows.find((x) => x.id === ex.id)
          if (!found) continue
          for (const other of d.extraRows) {
            if (other.after === ex.id) other.after = found.after
          }
          d.extraRows = d.extraRows.filter((x) => x.id !== ex.id)
          const prefix = `${ex.id}:`
          for (const k of Object.keys(d.cells)) {
            if (k.startsWith(prefix)) delete d.cells[k]
          }
        }
      })
    }
  }

  /* --- 칸 우클릭: 잘라내기·복사·붙여넣기 (시트 만들기 기본 원칙 7장, 2026-12-09) --- */
  /** 고른 범위 안을 우클릭했으면 ReactGrid 의 복사(점선 네모·엑셀 호환)를 그대로 쓰고, 바깥이면 그 칸 글만 복사한다. */
  const menuCopy = (isCut: boolean) => {
    const m = menu
    setMenu(null)
    if (!m?.col) return
    if (isCut && !mayEdit) return
    if (m.inSel) {
      const hidden = gridBox.current?.querySelector<HTMLElement>('.rg-hidden-element')
      if (hidden) {
        hidden.focus()
        if (document.execCommand(isCut ? 'cut' : 'copy')) return
      }
    }
    const row = rowById.get(m.rowId)
    const cell = row?.cells[m.col]
    const text = cell ? (cell.raw ?? cell.text) : ''
    void navigator.clipboard.writeText(text).then(
      () => {
        if (isCut && row && cell?.editable) writeCells('잘라내기', [{ rowId: row.id, col: m.col!, text: '' }])
        else setNotice('복사했습니다.')
      },
      () => setNotice('복사하지 못했습니다. 칸을 고르고 Ctrl+C 를 눌러 주세요.'),
    )
  }
  /** 붙여넣기 — 클립보드 글(탭·줄바꿈)을 우클릭한 칸부터 펼친다. 브라우저가 읽기를 막으면 Ctrl+V 안내. */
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
        const edits: { rowId: string; col: ColId; text: string }[] = []
        lines.forEach((line, i) => {
          const row = model[r0 + i]
          if (!row) return
          line.split('\t').forEach((text, j) => {
            const col = sheetCols[c0 + j]
            if (col) edits.push({ rowId: row.id, col, text })
          })
        })
        if (edits.length > 0) onCellsChanged(edits.map((e) => ({ rowId: e.rowId, columnId: e.col, newCell: { type: 'sheet', text: e.text } })) as unknown as CellChange<SheetCell>[])
      },
      () => setNotice('브라우저가 클립보드 읽기를 막았습니다. 칸을 고르고 Ctrl+V 를 눌러 주세요.'),
    )
  }
  /** 칸 우클릭 — 고른 범위 밖을 눌렀으면 그 칸을 고른 것으로 (엑셀처럼). */
  const openCellMenu = (rowId: string, col: ColId, x: number, y: number) => {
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

  /**
   * 수식을 쓰는 중에 다른 칸을 누르면 그 칸의 엑셀 주소(예: `C5`)를 커서 자리에 넣는다 (PM 시트와 같은 UX).
   */

  /* --- 칸에서 바로 한글 치기 (PM 시트와 같은 imeTyping) --- */
  const gridBox = useRef<HTMLDivElement | null>(null)
  const imeActive = useImeTyping(gridBox, {
    canStart: () => {
      if (!mayEdit || !focus) return false
      const m = rowById.get(focus.rowId)?.cells[focus.col]
      return !!m && m.editable && m.role !== 'kind'
    },
    commit: (text) => {
      if (focus) writeCells('칸 고치기', [{ rowId: focus.rowId, col: focus.col, text }])
    },
  })

  /* --- 단축키 --- */
  const onKeyDownCapture = (e: React.KeyboardEvent) => {
    if (imeActive.current) return
    const t = e.target as HTMLElement
    const hidden = t.classList.contains('rg-hidden-element')
    const typing = (t.tagName === 'INPUT' && !hidden) || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT'
    if (typing) return
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.altKey && hidden && mayEdit) {
      if (clearValues()) {
        e.preventDefault()
        e.stopPropagation()
      }
      return
    }
    runShortcut(e.nativeEvent, () => e.stopPropagation())
  }
  /** 오늘 날짜 넣기 (Ctrl+;) — 날짜 칸은 그 칸 모양으로 바뀐다. */
  const insertToday = () => {
    if (!mayEdit || !focus || !focusRow) return
    const m = focusRow.cells[focus.col]
    if (!m?.editable || m.role === 'kind') return
    writeCells('오늘 날짜', [{ rowId: focus.rowId, col: focus.col, text: todayKst() }])
  }
  /**
   * 단축키 — PM 시트와 같은 조합(pmsheet/shortcuts.ts 기본값, 2026-12-09 '시트 원칙 점검'). 시트 안 키와,
   * 포커스가 빠졌을 때 window 에서 받은 키가 함께 쓴다.
   */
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
      clearFilters: () => {
        setFilters({})
        setSort(null)
        setNotice('필터·정렬을 모두 풀었습니다.')
      },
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
  /*
   * 우클릭 메뉴(열 추가 등)를 누르면 메뉴가 사라지며 포커스가 body 로 빠져 Ctrl+Z 가 먹지 않았다
   * (2026-12-09 점검). PM 시트처럼 포커스가 아무 데도 없을 때만 window 에서 받아 시트 단축키로 쓴다.
   */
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

  /* 고른 칸 정보 (팀장님 2026-12-14) — 탭 줄 오른쪽 끝: 숫자면 합계, 아니면 개수. */
  const statValues: string[] = []
  {
    const seen = new Set<string>()
    for (const rg of ranges) {
      for (const rid of rg.rowIds) {
        const row = rowById.get(rid)
        if (!row) continue
        for (const c of rg.cols) {
          const oc = ownerCol(row, c)
          const k = `${rid}\u0001${oc}`
          if (seen.has(k)) continue
          seen.add(k)
          statValues.push(row.cells[oc]?.text ?? '')
        }
      }
    }
  }
  useSelectionStatValues(statValues)

  // 숨긴 행 (팀장님 2026-12-16) — 훅은 아래 '불러오는 중' 돌아가기보다 먼저.
  const hiddenRowsKey = `neotms.imcSheet.hiddenRows.${projectId}.${isMice ? tab : onEst ? 'estimate' : 'project'}`
  const [hiddenState, setHiddenState] = useState(() => ({ key: hiddenRowsKey, ids: readHiddenRowIds(hiddenRowsKey) }))
  if (hiddenState.key !== hiddenRowsKey) setHiddenState({ key: hiddenRowsKey, ids: readHiddenRowIds(hiddenRowsKey) })

  if (sheet.isLoading || (data && !st)) return <p className={css.empty}>시트를 불러오는 중…</p>
  if (!data || !st) return <ErrorNotice error={sheet.error} sticky />

  const state = st.state ?? ''
  const ended = state === PROJECT_STATE_IMC_ENDED
  const setState = (next: string, label: string) => act(label, (d) => (d.state = next))

  /* --- ReactGrid 행·열 --- */
  /** 산출내역서 열 폭은 'e:A' 처럼 따로 저장한다. */
  const widthKey = (c: ColId) => (isMice ? `${onMest ? 'me' : onMcost ? 'mr' : 'ms'}:${c}` : onEst ? `${EST_PREFIX}${c}` : c)
  const widthOf = (c: ColId) =>
    st.cols[widthKey(c)] ?? (isMice ? (onMest ? MICE_EST_WIDTH : onMcost ? MICE_COST_WIDTH : MICE_SPEND_WIDTH)[c] : onEst ? EST_DEFAULT_WIDTH[c] : DEFAULT_WIDTH[c]) ?? EXTRA_COL_WIDTH
  /* 틀 고정 — 시트마다 따로. MICE 산출내역서 기본 13행(표 머리까지), 지출상세내역 기본 9행, 원가보고서 기본 표 머리까지 (팀장님 2026-12-14). */
  const costHeadRows = onMcost ? model.findIndex((r) => r.id === 'mr:head') + 1 : 0
  const freezeRowsNow = onMest ? (view.mestFreezeRows ?? 13) : onMcost ? (view.mcostFreezeRows ?? costHeadRows) : estLike ? (view.estFreezeRows ?? 0) : isMice ? (view.mspendFreezeRows ?? 9) : (view.freezeRows ?? 0)
  const freezeColsNow = (onMest ? view.mestFreezeCols : onMcost ? view.mcostFreezeCols : estLike ? view.estFreezeCols : isMice ? view.mspendFreezeCols : view.freezeCols) ?? 0
  const setFreezeRows = (n: number) =>
    saveView(onMest ? { ...view, mestFreezeRows: n } : onMcost ? { ...view, mcostFreezeRows: n } : estLike ? { ...view, estFreezeRows: n } : isMice ? { ...view, mspendFreezeRows: n } : { ...view, freezeRows: n })
  const setFreezeCols = (n: number) =>
    saveView(onMest ? { ...view, mestFreezeCols: n } : onMcost ? { ...view, mcostFreezeCols: n } : estLike ? { ...view, estFreezeCols: n } : isMice ? { ...view, mspendFreezeCols: n } : { ...view, freezeCols: n })

  /* 원가보고서 합치기 (팀장님 2026-12-14) — 고른 줄 · 맞는 산출내역서 내용 · 단추 자리. */
  const costGroupsNow = miceCost?.groups ?? []
  const costPickOf = (rowIds: readonly string[]): CostPick => {
    const pick: CostPick = { spends: [], contents: [], groups: [] }
    for (const id of rowIds) {
      const ci = rowById.get(id)?.costInfo
      if (!ci) continue
      if (ci.kind === 'spend' && ci.spendKey && !pick.spends.includes(ci.spendKey)) pick.spends.push(ci.spendKey)
      if (ci.kind === 'content' && ci.contentKey && !pick.contents.includes(ci.contentKey)) pick.contents.push(ci.contentKey)
      if (ci.kind === 'group' && ci.groupId && !pick.groups.includes(ci.groupId)) pick.groups.push(ci.groupId)
    }
    return pick
  }
  const costSelIds: string[] = onMcost
    ? (() => {
        const picked = new Set(ranges.flatMap((r) => r.rowIds))
        const list = model.filter((r) => picked.has(r.id) && r.costInfo).map((r) => r.id)
        return list.length > 0 ? list : focus && rowById.get(focus.rowId)?.costInfo ? [focus.rowId] : []
      })()
    : []
  const costPick = costPickOf(costSelIds)
  const costOpts = onMcost && miceCost ? contentOptions(miceCost.contents, costSelIds.map((id) => rowById.get(id)!.costInfo!)) : []
  const costOptAt = costSelIds.length > 0 ? model.findIndex((r) => r.id === costSelIds[0]) : -1
  const writeCostGroups = (d: Draft, next: CostGroup[]): boolean => {
    for (const g of next) {
      if (costGroupCell(g).length > 2000) {
        setNotice('한 묶음에 줄이 너무 많습니다 — 나눠서 합쳐 주세요.')
        return false
      }
    }
    for (const k of Object.keys(d.cells)) if (k.startsWith(COST_GROUP_PREFIX)) delete d.cells[k]
    for (const g of next) d.cells[`${COST_GROUP_PREFIX}${g.id}`] = { v: costGroupCell(g) }
    return true
  }
  /** 고른 줄을 내용(add)과 함께 합친다. 이미 이 묶음의 내용을 다시 누르면 그 내용을 뺀다. */
  const costMerge = (pick: CostPick, add: string[]) => {
    setMenu(null)
    const mine = costGroupsNow.filter((g) => pick.groups.includes(g.id))
    if (add.length === 1 && mine.length === 1 && pick.spends.length === 0 && pick.contents.length === 0 && mine[0]!.contents.includes(add[0]!)) {
      act('원가보고서 내용 빼기', (d) => {
        writeCostGroups(d, dropCostContent(costGroupsNow, mine[0]!.id, add[0]!))
      })
      return
    }
    const next = mergeCost(costGroupsNow, pick, add, newGroupId())
    if (!next) {
      setNotice('합칠 산출내역서 내용을 골라 주세요 — 오른쪽 단추나 내용 줄을 함께 고르면 됩니다.')
      return
    }
    act('원가보고서 합치기', (d) => {
      writeCostGroups(d, next)
    })
  }
  const costUnmerge = (pick: CostPick) => {
    setMenu(null)
    if (pick.groups.length === 0) return
    act('원가보고서 합치기 풀기', (d) => {
      writeCostGroups(d, unmergeCost(costGroupsNow, pick.groups))
    })
  }
  const costContentUsedBy = (key: string) => costGroupsNow.find((g) => g.contents.includes(key))
  const costOptLabel = (o: (typeof costOpts)[number]) => `${o.content || '(내용 없음)'} · ${money(o.amount)}`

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
    cells: [
      headCell('', { style: { background: '#E8EAED' } }),
      ...sheetCols.map((colId) =>
        headCell(
          colLetterOf(colId),
          mayEdit && !fixedCols
            ? {
                onMenu: (x, y) => setColMenu({ colId, x, y }),
              }
            : {},
        ),
      ),
    ],
  }
  /** 칸 만들기 — `hideSet` 숨긴 열 (엑셀 다운로드는 빈 집합으로 모든 열을, 2026-12-09). */
  /**
   * 행 높이 (팀장님 2026-12-22) — 칸 안 줄바꿈(\n)·자동 줄바꿈 줄 수만큼 키워 모든 줄이 보이게 하고, 끌어서 정한 높이(rowH)는
   * 그 아래로 못 내려간다(자동 높이 우선). 제목 줄·MICE 틈 줄은 그대로. 세로로 합친 칸(down)·가운데 걸친 칸(across)은 줄 수에서 뺀다.
   */
  const rowFixed = (row: GridRowModel) => row.kind === 'title' || (row.kind === 'gap' && isMice)
  const rowBaseOf = (row: GridRowModel) => Math.round((row.kind === 'title' ? 40 : row.kind === 'gap' && isMice ? 12 : 24 * (row.lines ?? 1)) * z)
  const autoLinesOf = (row: GridRowModel): number => {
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
  const rowHeightOf = (row: GridRowModel) => (rowFixed(row) ? rowBaseOf(row) : finalRowHeight(rowBaseOf(row), autoLinesOf(row), st.rowH[row.id], z))
  const buildRows = (hideSet: Set<string>): Row<SheetCell | SheetHeaderCell>[] => model.map((row, ri) => {
    const n = rowNo.get(row.id) ?? 0
    const rowMenu = (x: number, y: number) => setMenu({ rowId: row.id, x, y })
    const cells: (SheetCell | SheetHeaderCell)[] = [headCell(String(n), { onMenu: rowMenu })]
    let skip = 0
    for (let ci = 0; ci < fullCols.length; ci++) {
      const col = fullCols[ci]!
      const shown = !hideSet.has(col)
      const m = row.cells[col] ?? { text: '', editable: mayEdit, free: true, base: {} }
      if (skip > 0) {
        skip--
        if (shown) cells.push({ type: 'sheet', text: '', nonEditable: true })
        continue
      }
      if (m.colspan && m.colspan > 1) skip = m.colspan - 1
      if (!shown) continue
      // 숨긴 열이 합친 칸 안에 있으면 그만큼 좁힌다.
      const span = m.colspan && m.colspan > 1 && hideSet.size > 0 ? fullCols.slice(ci, ci + m.colspan).filter((c) => !hideSet.has(c)).length : m.colspan
      if (!isMice && row.kind === 'head2' && isBaseCol(col)) {
        const filtered = (filters[col]?.length ?? 0) > 0
        cells.push({
          type: 'sheetHeader',
          text: m.text,
          filtered,
          direction: sort?.col === col ? sort.dir : null,
          onMenu: col === 'A' ? undefined : (x, y) => setFilterPop({ col, x, y }),
          inner: { justifyContent: 'center', textAlign: 'center', color: '#FFFFFF', fontWeight: 700 },
          style: { background: (styleAt(row, col).bg as string | undefined) ?? '#0070C0' },
        })
        continue
      }
      let s = styleAt(row, col)
      if (!fixedCols && st.cf && st.cf.rules.length > 0 && CF_KINDS.has(row.kind)) {
        // 조건부 서식은 손으로 칠한 서식보다 앞선다 (PM 시트와 같음).
        const hit = conditionalStyle({
          rules: st.cf.rules,
          colKey: col,
          read: (k) => {
            const c = row.cells[k]
            const shown = c?.text ?? ''
            if (row.spend && k === 'C') return { raw: row.spend.iso ?? shown, shown }
            const raw = c?.raw ?? shown
            return { raw: /^-?[\d,]+(\.\d+)?$/.test(raw.trim()) ? raw.replace(/,/g, '') : raw, shown }
          },
          defaultKind: null,
          defaultState: null,
          defaults: false,
          labels: cfLabels,
        })
        if (hit) s = { ...s, ...clean(hit) }
      }
      const f = st.cells[fmtKey(row, col)]
      const grouped =
        row.kind === 'top' && col === 'A' ? { top: !row.groupFirst, bottom: !row.groupLast } : m.joinTop || m.joinBottom ? { top: m.joinTop, bottom: m.joinBottom } : undefined
      const cell: SheetCell = {
        type: 'sheet',
        text: m.text,
        raw: m.raw,
        nonEditable: !m.editable,
        style: toCellStyle(s, grouped),
        inner: innerStyle(s),
        wrap: s.wrap === 'wrap' || s.wrap === 'clip' ? s.wrap : null,
        note: f?.n,
        addr: `${colLetterOf(col)}${String(n)}`,
        pos: `${row.id}|${col}`,
        linkStored: linkOfKey(fmtKey(row, col)),
        linkText: linkTextOfKey(fmtKey(row, col)),
        ...(mayEdit ? { onLinkEdit: () => editLink({ rowId: row.id, col }), onLinkRemove: (url: string) => removeLink(row.id, col, url) } : {}),
        tooltip: m.formulaError ?? m.tip ?? m.tag?.title,
        ...(m.tag ? { badge: { text: m.tag.text, title: m.tag.title, tone: 'tag' as const } } : {}),
        colspan: span,
        onMenu: (x, y) => openCellMenu(row.id, col, x, y),
        ...(m.multiline ? { multiline: true } : {}),
      }
      if (m.across && m.across > 1) {
        // 선택 영역의 가운데로 — 칸은 따로 고를 수 있고, 글자·음영 띠만 옆 칸 위로 넘쳐 보인다(누르면 밑의 칸이 눌린다).
        const total = fullCols.slice(ci, ci + m.across).filter((c) => !hideSet.has(c)).reduce((a, c) => a + Math.round(widthOf(c) * z), 0)
        cell.className = pm.acrossCell
        cell.inner = { ...cell.inner, position: 'absolute', left: 0, top: 0, bottom: 0, width: total, justifyContent: 'center', textAlign: 'center', background: s.bg ?? 'transparent', pointerEvents: 'none' }
      }
      if (m.down && m.down > 1) {
        // 세로로 합친 것처럼 (팀장님 2026-12-14 산출내역서 A6:A7·B6:B7) — 칸은 그대로, 글자만 n 줄 높이 가운데.
        // 마지막 줄의 밑 테두리는 덮지 않는다 (팀장님 2026-12-14: 행사명·계약 기간 사이 선이 가려졌었음).
        const h = model.slice(ri, ri + m.down).reduce((a, r) => a + rowHeightOf(r), 0) - 1
        cell.className = pm.acrossCell
        cell.rowspan = m.down
        cell.inner = { ...cell.inner, position: 'absolute', left: 0, top: 0, right: 0, height: h, alignItems: 'center', background: s.bg ?? '#FFFFFF', pointerEvents: 'none' }
      }
      // 원가보고서 내용 단추 (팀장님 2026-12-14) — 고른 줄의 대항목·소항목에 맞는 산출내역서 내용을 고른 첫 줄부터 아래로.
      if (onMcost && col === 'J' && mayEdit && costOptAt >= 0) {
        const k = model.indexOf(row) - costOptAt
        const o = k >= 0 ? costOpts[k] : undefined
        if (o) {
          const used = costContentUsedBy(o.key)
          const mine = !!used && costPick.groups.includes(used.id)
          cell.buttonOnly = true
          cell.onOpen = () => costMerge(costPick, [o.key])
          cell.openLabel = `${mine || used ? '✓ ' : ''}${costOptLabel(o)}`
          cell.openMuted = !!used && !mine
          cell.tooltip = mine
            ? '이 묶음에 들어 있는 내용 — 누르면 뺍니다'
            : used
              ? '다른 줄에 쓴 내용 — 누르면 이쪽으로 옮깁니다'
              : '누르면 고른 줄을 이 내용으로 합칩니다 (최종 견적 금액 = 산출내역서 금액)'
        }
      }
      const r = row.spend
      const openList = (list: readonly string[]) => (x: number, y: number) => setListPick({ rowId: row.id, col, x, y, list })
      if (m.role === 'subtask' && r && m.editable) {
        if (isMice) {
          const list = minorsOf(r.ext?.major ?? '')
          cell.complete = list
          cell.onCaret = cell.onQuickPick = openList(list)
        } else {
          cell.complete = minorNames
          cell.onCaret = cell.onQuickPick = (x, y) => setSubPick({ key: r.key, x, y })
        }
      }
      if (m.role === 'major' && m.editable) {
        cell.complete = majorNames
        if (r) cell.onCaret = cell.onQuickPick = openList(majorNames)
      }
      if (m.role === 'minor' && m.editable) cell.complete = minorNames
      if (m.role === 'day' && r && m.editable) {
        cell.onCalendar = (el) => {
          calAnchor.current = el
          setCalKey(calKey === r.key ? null : r.key)
        }
      }
      if (m.role === 'kind' && m.editable && !isBlankSpend(r!)) cell.choices = deductChoices(isMice ? MICE_DEDUCT_KINDS : DEDUCT_KINDS, r!.iso).map((d) => d.label)
      if (m.role === 'pay' && m.editable) cell.choices = [...MICE_PAY_METHODS]
      if (m.role === 'approval' && r) {
        // 품의 진행 (팀장님 2026-12-24) — 올린 줄은 '완료', 아니면 [품의 진행]. PO 없는 줄은 PO 등록부터.
        const done = (r.ext?.approval ?? '').replace(/\s/g, '') === '완료'
        if (r.po) {
          const poId = r.po.id
          cell.buttonOnly = true
          cell.onOpen = () => setApprovalIds([poId])
          cell.openLabel = done ? '완료' : '품의 진행'
          cell.openMuted = done
          cell.tooltip = done ? '품의를 올린 PO — 누르면 다시 올릴 수 있습니다' : '이 PO 로 하이웍스 품의서(지출/예산)를 올립니다 (미리보기에서 확인 후 제출)'
        } else if (done) {
          cell.text = '완료'
          cell.nonEditable = true
        } else if (mayEdit && !isBlankSpend(r)) {
          cell.text = ''
          cell.buttonOnly = true
          cell.openLabel = '품의 진행'
          cell.tooltip = '품의는 PO 를 먼저 등록해야 합니다 — 누르면 이 줄 내용으로 PO 등록 창이 열립니다'
          cell.onOpen = () => {
            setNotice('품의를 올리려면 PO 를 먼저 등록해 주세요. 등록하면 [품의 진행] 으로 바로 올릴 수 있습니다.')
            void openRegister(r)
          }
        } else {
          cell.nonEditable = true
        }
      }
      if (m.role === 'code') {
        // 프로젝트 코드 → 그 프로젝트 상세 (팀장님 2026-12-08)
        cell.href = `/projects/${projectId}`
        cell.internal = true
        cell.onNavigate = (href) => void navigate(href)
        cell.tooltip = '누르면 프로젝트 상세로'
      }
      if (m.role === 'state') {
        if (mayEdit) {
          // 칸 어디를 눌러도 목록 (팀장님 2026-12-31 — 작은 ▾ 만 눌렸음).
          cell.onCaret = cell.onQuickPick = (x, y) => setStatePick({ x, y })
          cell.caretAlways = true
        }
      }
      if (m.est === 'issued' && m.editable) {
        cell.onCalendar = (el) => {
          calAnchor.current = el
          setEstCal((v) => !v)
        }
      }
      if (m.est === 'roundUnit' && m.editable) cell.choices = ROUND_UNITS.map(([, l]) => l)
      if (m.role === 'estimate' && IMC_ESTIMATE_VISIBLE) {
        cell.buttonOnly = true
        if (mayEdit) {
          cell.onOpen = makeEstimate
          cell.openLabel = st.est ? '산출내역서 새로고침' : '산출내역서 생성'
          cell.tooltip = st.est
            ? "세부작업을 다시 가져와 '산출내역서' 시트를 새로 고칩니다 — 넣어 둔 중분류·단가·수량·단위·비고는 그대로"
            : "세부작업으로 '산출내역서' 시트를 만듭니다 (아래 시트 탭)"
        } else if (st.est) {
          cell.onOpen = () => setTab('estimate')
          cell.openLabel = '산출내역서 보기'
        }
      }
      if (m.role === 'archive' && archiveActive) {
        cell.buttonOnly = true
        if (mayEdit && state === PROJECT_STATE_IMC_DONE) {
          cell.onOpen = () => setState(PROJECT_STATE_IMC_ENDED, '아카이빙')
          cell.openLabel = '아카이빙'
          cell.tooltip = "아카이빙하면 왼쪽 '종료 프로젝트' 로 옮겨집니다"
        } else if (mayEdit && ended) {
          cell.onOpen = () => setState(PROJECT_STATE_IMC_DONE, '아카이빙 풀기')
          cell.openLabel = '아카이빙 풀기'
        }
      }
      if (m.role === 'register' && r && !isBlankSpend(r)) {
        cell.buttonOnly = true
        if (r.po) {
          cell.onOpen = () => setEditPoId(r.po!.id)
          cell.openLabel = 'PO 생성됨'
          cell.openApproved = r.po.approved
        } else if (mayEdit) {
          cell.onOpen = () => void openRegister(r)
          cell.openLabel = '등록'
        }
      }
      cells.push(cell)
    }
    return { rowId: row.id, height: rowHeightOf(row), ...(rowFixed(row) ? {} : { resizable: true }), cells }
  })
  /* 행 숨기기 (팀장님 2026-12-16) — 이 컴퓨터에만. 행 번호·수식은 숨긴 줄까지 센 그대로. */
  const hiddenIds = new Set(hiddenState.ids)
  const saveHiddenIds = (ids: string[]) => {
    setHiddenState({ key: hiddenRowsKey, ids })
    window.localStorage.setItem(hiddenRowsKey, JSON.stringify(ids))
  }
  const showRows = (ids: readonly string[]) => saveHiddenIds(hiddenState.ids.filter((x) => !ids.includes(x)))
  /* 셀 합치기 (팀장님 2026-12-16) — 왼쪽 위 칸 꾸밈의 merge 글자. 정렬·필터 중에는 풀어서 보인다. */
  const mergeOff = !!sort || Object.values(filters).some((v) => v && v.length > 0)
  const mergeAt = (rowId: string, col: string) => {
    const row = mergeOff ? undefined : model.find((r) => r.id === rowId)
    return row ? readMerge((st.cells[fmtKey(row, col)]?.s as Record<string, unknown> | undefined)?.merge) : null
  }
  /** `clear` 칸에서 시작하던 합치기를 지우고 `set` 을 적는다. */
  const writeMerge = (label: string, clear: { rows: readonly string[]; cols: readonly string[] }, set: { row: string; col: string; value: string } | null) =>
    act(label, (d) => {
      const edit = (rowId: string, col: string, value: string | null) => {
        const row = model.find((r) => r.id === rowId)
        if (!row) return
        const k = fmtKey(row, col)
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
  const gridRows = applyRowHide(applyMerges(buildRows(hideSet), ['', ...sheetCols], mergeAt, { rows: freezeRowsNow, cols: freezeColsNow }), hiddenIds, showRows)
  /* 숨긴 열 화살표 */
  const colGaps = hiddenGaps(fullCols, (c) => hideSet.has(c))
  const showHiddenCols = (ids: readonly string[]) => act('숨긴 열 보이기', (d) => (d.hideCols = d.hideCols.filter((c) => !ids.includes(c))))
  const letterGaps = lettersRow.cells.map((cell, i) => {
    const col = i === 0 ? undefined : sheetCols[i - 1]
    const left = col ? colGaps.before.get(col) : undefined
    const right = col ? colGaps.after.get(col) : undefined
    return left || right ? { ...(cell as SheetHeaderCell), gapLeft: left ? () => showHiddenCols(left) : undefined, gapRight: right ? () => showHiddenCols(right) : undefined } : cell
  })

  /** 엑셀 다운로드 (팀장님 2026-12-09) — 지금 보는 탭 하나, 모든 열(숨긴 열은 숨긴 채로)·서식·열 폭·틀 고정 그대로. */
  const downloadXlsx = async () => {
    const { downloadSheetXlsx } = await import('@/shared/sheetXlsx')
    const rows = applyMerges(buildRows(new Set()), ['', ...fullCols], mergeAt)
    const code = data?.project.prjCode ?? ''
    const sheetName = isMice ? (onMest ? '산출내역서' : onMcost ? '원가보고서' : '지출상세내역') : onEst ? '산출내역서' : ''
    await downloadSheetXlsx(xlsxFileName([sheetName || 'IMC 시트', code, data?.project.prjName]), {
      name: sheetName || code || 'IMC 시트',
      zoom: z,
      origin: window.location.origin,
      columns: fullCols.map((c) => ({ width: Math.round(widthOf(c) * z), hidden: hideSet.has(c) })),
      rows: rows.map((r) => ({ height: r.height, hidden: hiddenIds.has(String(r.rowId)), cells: r.cells.slice(1) as XCellIn[] })),
      freezeRows: Math.min(freezeRowsNow, model.length),
      freezeCols: freezeColsNow,
    })
  }

  const fxRow = focusRow
  const fxCell = fxRow && focus ? fxRow.cells[focus.col] : undefined
  const fxKey = focus ? `${focus.rowId}:${focus.col}` : ''
  const calRow = calKey ? st.rows.find((r) => r.key === calKey) : undefined

  return (
    <div className={css.sheetWrap} onKeyDownCapture={onKeyDownCapture}>
      {/*
       * 도구모음 위에는 아무것도 두지 않는다 (팀장님 2026-12-08) — 프로젝트 이름·코드·기간·총괄PM·진행 상태·매출액 합계는
       * 시트 1·2행에 있다. 안내·오류는 자리를 차지하지 않게 위에 떠 있다 (안내는 3초 뒤 사라지고, 오류는 눌러야 닫힌다).
       */}
      {/* 알림은 공용 떠 있는 알림 (팀장님 2026-12-10) — 누르거나 시간이 지나면 닫힌다. */}
      {notice ? <SuccessNotice onDone={() => setNotice(null)}>{notice}</SuccessNotice> : null}
      {error ? <ErrorNotice error={error} onDone={() => setError(null)} /> : null}

      {/* 도구모음 — PM 시트와 같은 것 중 이 시트에 맞는 것 */}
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
              <Stepper title="글자 크기" value={focusStyle.size ?? 11} min={6} max={40} step={1} onChange={(n) => applyStyle({ size: n }, '글자 크기')} />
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
              {!fixedCols ? (
                <button type="button" className={pm.iconTool} title="조건부 서식 — 값에 따라 칸 색·글자를 자동으로 (세부작업·예산 사용내역 줄)" onClick={() => setCfOpen(true)}>
                  {TOOL_ICONS.cf}조건부 서식
                </button>
              ) : null}
            </span>
          </>
        ) : null}
        <span className={pm.group}>
          <FreezeMenu
            icon={TOOL_ICONS.freeze}
            cols={freezeColsNow}
            rows={freezeRowsNow}
            onCols={setFreezeCols}
            onRows={setFreezeRows}
          />
          {!onEst && (Object.values(filters).some((v) => v && v.length > 0) || sort) ? (
            <button
              type="button"
              className={pm.iconTool}
              onClick={() => {
                setFilters({})
                setSort(null)
              }}
            >
              {TOOL_ICONS.filterClear}필터·정렬 해제
            </button>
          ) : null}
        </span>
        {onEst && st.est ? (
          <span className={pm.group}>
            <button type="button" className={pm.tool} style={{ width: 'auto', padding: '0 8px' }} disabled={!mayEdit} onClick={makeEstimate} title="세부작업의 대분류·소분류·금액을 다시 가져옵니다 — 넣어 둔 중분류·단가·수량·단위·비고는 그대로">
              ⟳ 세부작업 다시 가져오기
            </button>
            <button type="button" className={`${pm.tool} ${st.est.showMid ? pm.toolOn : ''}`} style={{ width: 'auto', padding: '0 8px' }} disabled={!mayEdit} aria-pressed={st.est.showMid} title={st.est.showMid ? '중분류 열(C) 빼기 — 넣어 둔 중분류는 지우지 않습니다' : '중분류 열(C) 넣기'} onClick={() => toggleEstCol('mid')}>
              {st.est.showMid ? '− 중분류 열' : '+ 중분류 열'}
            </button>
            <button type="button" className={`${pm.tool} ${st.est.showQty2 ? pm.toolOn : ''}`} style={{ width: 'auto', padding: '0 8px' }} disabled={!mayEdit} aria-pressed={st.est.showQty2} title={st.est.showQty2 ? '2차 수량 열(H·I) 빼기 — 빼면 2차 수량은 1 로 보고 수량을 다시 계산합니다' : '2차 수량 열(H·I) 넣기'} onClick={() => toggleEstCol('qty2')}>
              {st.est.showQty2 ? '− 2차 수량 열' : '+ 2차 수량 열'}
            </button>
          </span>
        ) : null}
        {/* 작업별 라벨링 켜고 끄기 (팀장님 2026-12-09) — 켜면 초록, 끄면 회색. 이 컴퓨터에 기억. */}
        {!onEst ? (
        <span className={pm.group}>
          <button
            type="button"
            className={pm.tool}
            aria-pressed={labelsOn}
            title={`작업별 라벨링 ${labelsOn ? '켜짐' : '꺼짐'} — 세부작업·예산 사용내역을 작업마다 묶어 보입니다 · 누르면 ${labelsOn ? '끕니다' : '켭니다'}`}
            style={
              labelsOn
                ? { width: 'auto', padding: '0 8px', gap: 4, background: '#e6f4ea', borderColor: '#217346', color: '#217346', fontWeight: 600 }
                : { width: 'auto', padding: '0 8px', gap: 4, color: '#80868b' }
            }
            onClick={() => {
              const on = !labelsOn
              saveView({ ...view, jobLabels: on })
              if (on && st) setAll({ ...st, rows: withTail(st.rows, true) })
            }}
          >
            <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2 2.5h6.2l5.6 5.6-5.7 5.7L2.5 8.2V2.5z" fill={labelsOn ? '#217346' : 'none'} fillOpacity={labelsOn ? 0.18 : 0} stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
              <circle cx="5.3" cy="5.6" r="1.2" fill="currentColor" />
            </svg>
            작업별
          </button>
        </span>
        ) : null}
        {!estLike ? (
        <span className={pm.group} title="금액 보기 기준 (MICE 는 지출 현황 기준)">
          <button type="button" className={`${pm.tool} ${viewIncl ? '' : pm.toolOn}`} style={{ width: 'auto', padding: '0 8px' }} onClick={() => setViewIncl(false)}>
            공급가
          </button>
          <button type="button" className={`${pm.tool} ${viewIncl ? pm.toolOn : ''}`} style={{ width: 'auto', padding: '0 8px' }} onClick={() => setViewIncl(true)}>
            부·포
          </button>
        </span>
        ) : null}
        <span className={pm.group}>
          <XlsxDownloadButton make={downloadXlsx} onError={setNotice} />
        </span>
        <span className={pm.group} title="시트 배율 (5% 단위, 이 컴퓨터에 저장)">
          {TOOL_ICONS.zoom}
          <Stepper title="시트 배율" value={zoom} min={50} max={200} step={5} suffix="%" wide onChange={(n) => saveView({ ...view, zoom: n })} />
        </span>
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
        style={{ ['--pm-zoom' as string]: String(z), flex: '1 1 0', minHeight: 0, maxHeight: 'none' } as CSSProperties}
      >
        <ReactGrid
          // 고정 행·열 창이 넘쳐 보이는 띠(.acrossCell z-index 1)보다 위에 — 스크롤하면 작업 라벨 띠가 고정 머리 위로 떠 보였음 (팀장님 2026-12-14).
          zIndexBase={1}
          key={isMice ? `mice-${tab}` : onEst ? 'estimate' : 'project'}
          rows={[{ ...lettersRow, cells: letterGaps }, ...gridRows]}
          columns={columns}
          minRowHeight={4}
          customCellTemplates={{ sheet: new SheetCellTemplate(), sheetHeader: new SheetHeaderTemplate() }}
          onCellsChanged={onCellsChanged as unknown as (changes: CellChange[]) => void}
          onFocusLocationChanged={onFocusLocationChanged}
          onSelectionChanged={onSelectionChanged}
          canReorderColumns={(target) => !fixedCols && mayEdit && String(target) !== RH}
          onColumnsReordered={reorderCols}
          onColumnResized={(id: Id, width: number, selected: Id[]) => {
            // 여러 열을 골라 놓고 끌면 고른 열이 모두 같은 폭으로 (팀장님 2026-12-22).
            if (!mayEdit) return
            const ids = resizeColTargets(String(id), selected.map(String), (c) => c !== RH)
            if (ids.length === 0) return
            const w = Math.max(12, Math.round(width / z))
            act('열 폭', (d) => ids.forEach((c) => (d.cols[widthKey(c)] = w)))
          }}
          onRowResized={(id: Id, height: number, selected: Id[]) => {
            // 여러 행을 골라 놓고 끌면 고른 행이 모두 같은 높이로. 글이 더 길면 화면이 자동으로 더 키운다.
            if (!mayEdit) return
            const canResize = new Set(model.filter((r) => !rowFixed(r)).map((r) => r.id))
            const ids = resizeTargets(String(id), selected.map(String), (r) => canResize.has(r))
            if (ids.length === 0) return
            const h = Math.max(MIN_ROW_PX, Math.round(height / z))
            act('행 높이', (d) => ids.forEach((r) => (d.rowH[r] = h)))
          }}
          stickyTopRows={1 + Math.min(freezeRowsNow, model.length)}
          stickyLeftColumns={1 + freezeColsNow}
          enableRangeSelection
          enableRowSelection
          enableColumnSelection
          enableFillHandle
          enableColumnResizeOnAllHeaders
        />
        <CopyMarquee />
        <SheetPresence sheet={`imc:${projectId}:${tab}`} />
      </div>

      {estCal && st.est ? (
        <CalendarPopup
          anchor={calAnchor}
          value={st.est.issued}
          onPick={(v) => {
            setEstCal(false)
            act('발행일', (d) => {
              if (d.est) d.est.issued = v
            })
          }}
          onClose={() => setEstCal(false)}
        />
      ) : null}

      {/* 시트 탭 — 구글 스프레드시트처럼 아래 (팀장님 2026-12-09). 산출내역서 탭 우클릭: 삭제. */}
      <div className={css.sheetTabs} role="tablist">
        {isMice ? (
          <>
            <button type="button" role="tab" aria-selected={onMest} className={`${css.sheetTab} ${onMest ? css.sheetTabOn : ''}`} onClick={() => setTab('mest')}>
              산출내역서
            </button>
            <button type="button" role="tab" aria-selected={!onMest && !onMcost} className={`${css.sheetTab} ${!onMest && !onMcost ? css.sheetTabOn : ''}`} onClick={() => setTab('project')}>
              지출상세내역
            </button>
            <button type="button" role="tab" aria-selected={onMcost} className={`${css.sheetTab} ${onMcost ? css.sheetTabOn : ''}`} onClick={() => setTab('mcost')}>
              원가보고서
            </button>
          </>
        ) : (
        <button type="button" role="tab" aria-selected={!onEst} className={`${css.sheetTab} ${!onEst ? css.sheetTabOn : ''}`} onClick={() => setTab('project')}>
          프로젝트 시트
        </button>
        )}
        {IMC_ESTIMATE_VISIBLE && !isMice && st.est ? (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'estimate'}
            className={`${css.sheetTab} ${tab === 'estimate' ? css.sheetTabOn : ''}`}
            onClick={() => setTab('estimate')}
            onContextMenu={(e) => {
              if (!mayEdit) return
              e.preventDefault()
              setTabMenu({ x: e.clientX, y: e.clientY })
            }}
            title={mayEdit ? '우클릭: 시트 삭제' : undefined}
          >
            산출내역서
          </button>
        ) : null}
        <SelectionStatSlot />
      </div>
      {tabMenu
        ? createPortal(
            <>
              <div style={{ position: 'fixed', inset: 0, zIndex: 1199 }} onMouseDown={() => setTabMenu(null)} onContextMenu={(e) => { e.preventDefault(); setTabMenu(null) }} />
              <div className={css.ctxMenu} style={{ left: tabMenu.x, top: Math.max(8, tabMenu.y - 50), zIndex: 1200 }} role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className={css.ctxDanger}
                  onClick={() => {
                    setTabMenu(null)
                    void deleteEstimate()
                  }}
                >
                  산출내역서 시트 삭제
                </button>
              </div>
            </>,
            document.body,
          )
        : null}

      {menu
        ? createPortal(
            <div ref={popRef} className={css.ctxMenu} style={{ left: Math.min(menu.x, window.innerWidth - 230), top: Math.min(menu.y, window.innerHeight - (menu.col ? 420 : 180)) }} role="menu">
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
                    const hasNote = !!(row && st.cells[fmtKey(row, menu.col)]?.n)
                    const linkNow = row ? cellLink(row.cells[menu.col]?.text ?? '', linkOfKey(fmtKey(row, menu.col)), false, linkTextOfKey(fmtKey(row, menu.col))) : null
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
                              setHistCell({
                                sheet: estLike ? 'estimate' : 'project',
                                key: fmtKey(row, menu.col!),
                                title: `${estLike ? '산출내역서 ' : isMice ? '지출상세내역 ' : ''}${colLetterOf(menu.col!)}${String(rowNo.get(row.id) ?? '')} 칸`,
                              })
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
                            {hasNote && row ? (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setMenu(null)
                                  const k = fmtKey(row, menu.col!)
                                  act('메모 지우기', (d) => {
                                    const cur = d.cells[k]
                                    const next = { ...(cur?.s ? { s: cur.s } : {}), ...(cur?.v !== undefined ? { v: cur.v } : {}) }
                                    if (Object.keys(next).length === 0) delete d.cells[k]
                                    else d.cells[k] = next
                                  })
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
                          </>
                        ) : null}
                        {mayEdit && !onEst ? <div className={css.ctxSep} /> : null}
                      </>
                    )
                  })()
                : null}
              {mayEdit && onMcost
                ? (() => {
                    const picked = new Set(ranges.flatMap((r) => r.rowIds))
                    const ids = picked.has(menu.rowId) ? costSelIds : rowById.get(menu.rowId)?.costInfo ? [menu.rowId] : []
                    const pick = costPickOf(ids)
                    const opts = miceCost ? contentOptions(miceCost.contents, ids.map((id) => rowById.get(id)!.costInfo!)) : []
                    if (ids.length === 0) return <div className={css.ctxEmpty}>원가보고서 줄을 골라 주세요</div>
                    const canMerge = pick.contents.length + pick.groups.length > 0 && pick.spends.length + pick.contents.length + pick.groups.length >= 2
                    return (
                      <>
                        {canMerge ? (
                          <button type="button" role="menuitem" onClick={() => costMerge(pick, [])}>
                            ⧉ 고른 줄 합치기
                          </button>
                        ) : null}
                        {pick.groups.length > 0 ? (
                          <button type="button" role="menuitem" onClick={() => costUnmerge(pick)}>
                            ↺ 합치기 풀기
                          </button>
                        ) : null}
                        <span className={css.ctxEmpty} style={{ padding: '2px 10px' }}>
                          산출내역서 내용으로 합치기
                        </span>
                        <div style={{ maxHeight: 260, overflow: 'auto' }}>
                          {opts.length === 0 ? <div className={css.ctxEmpty}>맞는 내용이 없습니다</div> : null}
                          {opts.map((o) => {
                            const used = costContentUsedBy(o.key)
                            const mine = !!used && pick.groups.includes(used.id)
                            return (
                              <button key={o.key} type="button" role="menuitem" style={used && !mine ? { color: '#80868b' } : undefined} onClick={() => costMerge(pick, [o.key])}>
                                {mine || used ? '✓ ' : ''}
                                {costOptLabel(o)}
                              </button>
                            )
                          })}
                        </div>
                      </>
                    )
                  })()
                : null}
              {!onMest && !onMcost && !onEst
                ? (() => {
                    // 품의 진행 (팀장님 2026-12-14·12-31) — 고른 행·칸이 걸친 PO 줄 전부(Ctrl 로 떨어져 있어도) 품의서 1건, 고른 곳 밖을 누르면 그 줄만.
                    const picked = new Set(ranges.flatMap((r) => r.rowIds))
                    const inPick = picked.has(menu.rowId) || menu.inSel
                    const { ids, done, noPo } = approvalPick(
                      (inPick ? model.filter((r) => picked.has(r.id) || r.id === menu.rowId) : model.filter((r) => r.id === menu.rowId)).flatMap((r) => (r.spend ? [r.spend] : [])),
                    )
                    const skipped = [noPo > 0 ? `PO 없는 줄 ${String(noPo)}건` : '', done > 0 ? `이미 완료 ${String(done)}건` : ''].filter(Boolean)
                    // 여러 줄을 골랐는데 올릴 것이 없으면 이유를 흐린 항목으로.
                    if (ids.length === 0 && done + noPo < 2) return null
                    return (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          disabled={ids.length === 0}
                          onClick={() => {
                            setMenu(null)
                            if (skipped.length > 0) setNotice(`품의에서 뺐습니다: ${skipped.join(' · ')}`)
                            setApprovalIds(ids)
                          }}
                        >
                          <MenuGlyph kind="reset">📝</MenuGlyph> 품의 진행{ids.length > 1 ? ` (PO ${String(ids.length)}건)` : ids.length === 0 ? ` (올릴 PO 없음 — ${skipped.join(' · ')})` : ''}
                        </button>
                        <div className={css.ctxSep} />
                      </>
                    )
                  })()
                : null}
              {!mayEdit || onEst || onMcost ? null : (() => {
                const rows = menuRows(menu.rowId)
                const first = rows[0]
                if (!first) return null
                const firstIdx = model.findIndex((r) => r.id === first.id)
                const label = rows.length === 1 ? `${String(rowNo.get(first.id) ?? '')}행` : `${String(rows.length)}개 행`
                const deletable = rows.some((r) => r.spend || r.kind === 'top' || r.kind === 'mtop' || r.kind === 'extra' || BLANK_KINDS.has(r.kind))
                const canAbove = first.spend || first.kind === 'top' || first.kind === 'mtop' || firstIdx > 0
                const subJobId =
                  first.kind === 'job' ? first.jobId : (first.kind === 'head1' || first.kind === 'tsum') && fallbackJob && (!isMice || onMest) ? fallbackJob : undefined
                if (first.kind === 'spendJob') {
                  // 예산 사용내역의 작업 제목 줄 — 그 작업에 지출 줄 추가만 (팀장님 2026-12-09)
                  return first.jobId ? (
                    <button type="button" role="menuitem" onClick={() => addSpendRow(first.jobId!)}>
                      지출 행 추가
                    </button>
                  ) : (
                    <div className={css.ctxEmpty}>작업이 정해지지 않은 줄입니다</div>
                  )
                }
                return (
                  <>
                    {subJobId ? (
                      <button type="button" role="menuitem" onClick={() => addSubtaskRow(subJobId)}>
                        세부작업 행 추가
                      </button>
                    ) : null}
                    {canAbove ? (
                      <button type="button" role="menuitem" onClick={() => insertRows(menu.rowId, 'above')}>
                        위에 행 {rows.length}개 넣기
                      </button>
                    ) : null}
                    <button type="button" role="menuitem" onClick={() => insertRows(menu.rowId, 'below')}>
                      아래에 행 {rows.length}개 넣기
                    </button>
                    {deletable ? (
                      <button type="button" role="menuitem" className={css.ctxDanger} onClick={() => void deleteRows(menu.rowId)}>
                        {label} 지우기
                      </button>
                    ) : null}
                  </>
                )
              })()}
            </div>,
            document.body,
          )
        : null}

      {colMenu
        ? createPortal(
            <div ref={popRef} className={css.ctxMenu} style={{ left: Math.min(colMenu.x, window.innerWidth - 220), top: Math.min(colMenu.y, window.innerHeight - 380) }} role="menu">
              <button type="button" role="menuitem" onClick={() => insertCol(colMenu.colId, 'left')}>
                왼쪽에 열 추가
              </button>
              <button type="button" role="menuitem" onClick={() => insertCol(colMenu.colId, 'right')}>
                오른쪽에 열 추가
              </button>
              {!isBaseCol(colMenu.colId) ? (
                <button type="button" role="menuitem" className={css.ctxDanger} onClick={() => deleteCol(colMenu.colId)}>
                  {colLetterOf(colMenu.colId)}열 지우기
                </button>
              ) : null}
              <div className={css.ctxSep} />
              <button type="button" role="menuitem" onClick={() => hideCols(colMenu.colId)}>
                👁 {menuCols(colMenu.colId).length > 1 ? `열 ${String(menuCols(colMenu.colId).length)}개 숨기기` : `${colLetterOf(colMenu.colId)}열 숨기기`}
              </button>
              {(st.hideCols.length ?? 0) > 0 ? (
                <button type="button" role="menuitem" onClick={showAllCols}>
                  숨긴 열 모두 보이기 ({String(st.hideCols.length)}개)
                </button>
              ) : null}
              {isBaseCol(colMenu.colId) && colMenu.colId !== 'A' ? (
                <>
                  <div className={css.ctxSep} />
                  <span className={css.ctxEmpty} style={{ padding: '2px 10px' }}>
                    예산 사용내역 줄
                  </span>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setSort({ col: colMenu.colId, dir: 'asc' })
                      setColMenu(null)
                    }}
                  >
                    <MenuGlyph kind="sort">▲</MenuGlyph> 오름차순 정렬
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setSort({ col: colMenu.colId, dir: 'desc' })
                      setColMenu(null)
                    }}
                  >
                    <MenuGlyph kind="sort">▼</MenuGlyph> 내림차순 정렬
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!sort}
                    onClick={() => {
                      setSort(null)
                      setColMenu(null)
                    }}
                  >
                    <MenuGlyph kind="reset">↺</MenuGlyph> 원래 순서로
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setFilterPop({ col: colMenu.colId, x: colMenu.x, y: colMenu.y })
                      setColMenu(null)
                    }}
                  >
                    필터…
                  </button>
                </>
              ) : null}
            </div>,
            document.body,
          )
        : null}

      {subPick
        ? createPortal(
            <div ref={popRef} className={css.ctxMenu} style={{ left: Math.min(subPick.x, window.innerWidth - 260), top: Math.min(subPick.y, window.innerHeight - 260), maxHeight: 260, overflow: 'auto' }} role="listbox">
              {subOptions.length === 0 ? <span className={css.ctxEmpty}>위쪽 표에 소분류를 먼저 적어 주세요.</span> : null}
              {subOptions.map((o) => (
                <button
                  key={`${o.jobId}|${o.minor}`}
                  type="button"
                  role="option"
                  aria-selected={false}
                  onClick={() => {
                    const key = subPick.key
                    setSubPick(null)
                    act('소분류', (d) => {
                      d.rows = d.rows.map((r) => (r.key === key ? { ...r, subtask: o.minor, jobId: o.jobId } : r))
                    })
                  }}
                >
                  {o.label}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}

      {listPick
        ? (() => {
            const now = rowById.get(listPick.rowId)?.cells[listPick.col]?.raw ?? rowById.get(listPick.rowId)?.cells[listPick.col]?.text ?? ''
            const pickIt = (text: string) => {
              setListPick(null)
              if (text !== now) writeCells('칸 고치기', [{ rowId: listPick.rowId, col: listPick.col, text }])
            }
            return createPortal(
              <div ref={popRef} className={css.ctxMenu} style={{ left: Math.min(listPick.x, window.innerWidth - 220), top: Math.max(4, Math.min(listPick.y, window.innerHeight - Math.min(260, (listPick.list.length + 1) * 32 + 16))), maxHeight: 260, overflow: 'auto' }} role="listbox">
                {listPick.list.length === 0 ? <span className={css.ctxEmpty}>작업의 세부작업에 먼저 적어 주세요.</span> : null}
                <button type="button" role="option" aria-selected={now === ''} style={{ color: '#6b7280' }} onClick={() => pickIt('')}>
                  (비우기)
                </button>
                {listPick.list.map((c) => (
                  <button key={c} type="button" role="option" aria-selected={c === now} style={c === now ? { fontWeight: 700 } : undefined} onClick={() => pickIt(c)}>
                    {c}
                  </button>
                ))}
              </div>,
              document.body,
            )
          })()
        : null}

      {statePick
        ? createPortal(
            <div ref={popRef} className={css.ctxMenu} style={{ left: Math.min(statePick.x, window.innerWidth - 220), top: Math.min(statePick.y, window.innerHeight - 260) }} role="listbox">
              {codeOptions(IMC_PROJECT_STATES, state).map((o) => (
                <button
                  key={o.value}
                  type="button"
                  role="option"
                  aria-selected={o.value === state}
                  style={o.value === state ? { fontWeight: 700 } : undefined}
                  onClick={() => {
                    setStatePick(null)
                    if (o.value !== state) setState(o.value, '진행 상태')
                  }}
                >
                  {o.label}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}

      {calRow ? (
        <CalendarPopup
          key={calRow.key}
          anchor={calAnchor}
          value={lineIso(calRow as Line, readDay) ?? ''}
          onPick={(next) => {
            const key = calRow.key
            setCalKey(null)
            act('지출일자', (d) => {
              d.rows = d.rows.map((r) => (r.key === key ? { ...r, day: dayLabel(next), iso: next } : r))
            })
          }}
          onClose={() => setCalKey(null)}
        />
      ) : null}

      {histCell ? <ImcCellHistoryModal projectId={projectId} sheet={histCell.sheet} cellKey={histCell.key} title={histCell.title} onClose={() => setHistCell(null)} /> : null}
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
      {filterPop ? (
        <FilterPopover
          key={filterPop.col}
          x={filterPop.x}
          y={filterPop.y}
          label={model.find((r) => r.kind === 'head2')?.cells[filterPop.col].text ?? ''}
          values={[
            ...new Set(
              buildGrid({ title: '', jobs: [], spend: allRows, viewIncl, mayEdit: false, readAmount: normalizeAmount, readDay })
                .filter((r) => r.spend && (r.spend.po || !isBlankSpend(r.spend)))
                .map((r) => r.cells[filterPop.col].text),
            ),
          ].sort((a, b) => a.localeCompare(b, 'ko'))}
          selected={filters[filterPop.col] ?? []}
          onApply={(vals) => {
            setFilters((f) => ({ ...f, [filterPop.col]: vals }))
            setFilterPop(null)
          }}
          sortable
          onSort={(dir) => {
            setSort(dir ? { col: filterPop.col, dir } : null)
            setFilterPop(null)
          }}
          onClose={() => setFilterPop(null)}
        />
      ) : null}

      {reg ? (
        <ImcPoModal
          purchaseOrder={null}
          fixedJob={{ id: reg.line.jobId, title: jobs.find((j) => j.id === reg.line.jobId)?.jobName ?? '' }}
          jobScopeProjectId={projectId}
          onKindChange={() => undefined}
          seed={{ line: reg.line, memo: reg.memo }}
          onClose={() => setReg(null)}
          onSaved={(m, saved) => void afterPoSaved(m, saved)}
        />
      ) : null}
      {miceReg ? (
        <MicePoModal
          purchaseOrder={null}
          fixedJob={{ id: miceReg.jobId, title: jobs.find((j) => j.id === miceReg.jobId)?.jobName ?? '' }}
          jobScopeProjectId={projectId}
          onKindChange={() => undefined}
          seed={{ line: miceReg.line }}
          onClose={() => setMiceReg(null)}
          onSaved={(m, saved) => void afterPoSaved(m, saved)}
        />
      ) : null}
      {approvalIds ? (
        <PoApprovalModal
          poIds={approvalIds}
          onClose={() => setApprovalIds(null)}
          onDone={(message, marked) => {
            setNotice(message)
            approvalMarked(marked)
          }}
        />
      ) : null}
      {editPoId && editPo.data && editPo.data.poType === 'MICE' ? (
        <MicePoModal
          purchaseOrder={editPo.data}
          fixedJob={null}
          jobScopeProjectId={projectId}
          onKindChange={() => undefined}
          onClose={() => setEditPoId(null)}
          onSaved={(m) => void afterPoSaved(m)}
        />
      ) : null}
      {editPoId && editPo.data && editPo.data.poType !== 'MICE' ? (
        <ImcPoModal
          purchaseOrder={editPo.data}
          fixedJob={null}
          jobScopeProjectId={projectId}
          onKindChange={() => undefined}
          onClose={() => setEditPoId(null)}
          onSaved={(m) => void afterPoSaved(m)}
        />
      ) : null}
    </div>
  )
}
