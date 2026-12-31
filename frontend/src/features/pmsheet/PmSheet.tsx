/**
 * PM 업무 시트 — "내 업무" 시트 한 장 (내 것 또는 타PM 의 것).
 *
 * 한 행 = 작업(JOB) 하나. 칸을 고치면 세 갈래로 저장된다:
 *   * TMS 연동 칸(번역가·분량·도착일·시간·납품일) → 작업·PO 수정 엔드포인트 (폼과 같은 검사)
 *   * 이 시트의 행 값(진행 상태·업무·비고·백업·경로) → /pm-sheet/rows (진행 상태는 프로젝트
 *     진행상태도 바꾼다: 인계 수령~납품 대기 → 진행, 납품 완료 → 완료, 홀딩/캔슬 → 보류)
 *   * 가제 열·꾸밈·메모 → /pm-sheet/cells
 *
 * 1단계(DB 무변경) 기능: 날짜 형식, 시간 1~24, 0,000 숫자, 당일/과일 기본 색, 열 정렬·필터,
 * 행·열 고정, 실행취소·재실행, 엑셀 호환 복사·붙여넣기(ReactGrid), 단축키, 수식, 링크, 오늘 할 일.
 * 2단계: 진행 상태, 서식 확장(테두리·세로정렬·소수 자리·메모), 조건부 서식, 필터 즐겨찾기,
 * 단축키 사용자 지정, 별도 관리 묶음·월별 머리행, 행 통합.
 */
import { arrangeByMonth, foldMonths, monthOpenByDefault, monthsOfRows } from './monthView'
import { useSelectionStat } from '@/shared/ui/useSelectionStat'
import { CopyMarquee } from './CopyMarquee'
import { SheetPresence } from './SheetPresence'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import {
  ReactGrid,
  type CellChange,
  type CellLocation,
  type CellStyle,
  type Column,
  type Highlight,
  type Id,
  type Range,
  type Row,
} from '@silevis/reactgrid'
import '@silevis/reactgrid/styles.css'
import {
  GROUP_END,
  confirmPmSeen,
  orderPmRows,
  patchPmRow,
  archivePmRows,
  undoArchivePmRows,
  pmKeys,
  writePmCells,
  writePmPref,
  prefKindFor,
  writePmRowStyles,
  type PmArchiveCell,
  type PmArchiveItem,
  type PmCellWrite,
  type PmCondRule,
  type PmFreeRow,
  type PmLabel,
  type PmLabelState,
  type PmPrefs,
  type PmSheetRow,
  type PmSheetView,
  type PmStateDef,
  type PmStyle,
} from '@/apis/pmsheet.api'
import { useUpdateJob, useUpdateProject, useUpdatePurchaseOrder } from '@/apis/queries/neotms.mutation'
import type { PoAction } from '@/features/purchaseorders/poDraft'
import { useCodeOptions, useCodeText } from '@/apis/queries/neotms.query'
import { CODE_DOMAIN, JOB_STATES, PROJECT_STATE_DONE, WORK_CODE_REVIEW, WORK_CODE_TRANSLATION } from '@/apis/neotms.codes'
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { conditionalStyle, keepDropdownColor } from './conditional'
import {
  APPEND_KEYS,
  ROW_FIELD_KEYS,
  appendKey,
  buildColumns,
  fixedColumnsOf,
  type SheetMode,
  isCustomKey,
  mergeStyle,
  type SheetColumn,
} from './sheetColumns'
import { attachRefPicker } from './refPicker'
import { BULK_DONE_STATE, bulkDoneTargets } from './bulkDone'
import { BulkDoneModal } from './BulkDoneModal'
import { SheetDatePicker } from './SheetDatePicker'
import { PersonTypingHost, type TypingAt, type TypingControl } from './PersonTyping'
import { nameKey, translatorNameQuery, useTranslatorLookup } from './personSearch'
import { boundLinkText, cellLink, findUrl } from '@/shared/sheetLink'
import { closeSheetPopups, focusedCellAnchor, openLinkDialog, openNoteEditor } from './sheetPopups'
import { SheetCellTemplate, SheetHeaderTemplate, selectWholeSheet, type SheetCell, type SheetHeaderCell } from './sheetCells'
import { formatDate } from '@/shared/utils/format'
import { asNumber, dayState, formatHour, formatSheetDate, hourState, isYmd, parseHour, parseSheetDate, todayYmd, toYmd } from './sheetFormat'
import { isFormula } from './sheetFormula'
import { decodeFormula, dropUnusedRids, encodeFormula, isLive, liveEvaluator, refToken } from './liveFormula'
import { computeTyped, hasCellAddress, resultText } from './sheetCompute'
import {
  BLANK,
  buildEntries,
  cellKey,
  cellValue,
  distinctValues,
  indexCells,
  fixedRaw,
  mergeProblem,
  personAction,
  poOfGroup,
  PO_GROUP_KEYS,
  sheetOverride,
  shownOf,
  type PoGroup,
  type DataEntry,
  type Entry,
  type FreeEntry,
  type Filters,
  type SortState,
  isoToYmd,
} from './sheetModel'
import { CondFormatModal, ColumnsModal, ShortcutsModal, StatesModal } from './PmSheetModals'
import { ACTIONS, comboOf, effectiveShortcuts } from './shortcuts'
import { ColorPalette } from './ColorPalette'
import { BorderMenu, type BorderKind } from './BorderMenu'
import { FreezeMenu, IconMenu } from './IconMenus'
import { ALIGN_ICONS, MenuGlyph, TOOL_ICONS, VALIGN_ICONS, WRAP_ICONS, TagIcon } from './menuIcons'
import {
  DIVIDER_COLOR,
  DIVIDER_H,
  DIVIDER_GROUPS,
  DIVIDER_STYLES,
  dividerGroupOf,
  type DividerGroup,
  dividerBackground,
  labelsBelow,
  relayoutZone,
  type DividerStyle,
} from './divider'
import { effectiveStates, isClosedState, selectableStates, stateStyleFor } from './pmStates'
import {
  BLANK_TAIL,
  applySlots,
  columnLetter,
  freePosOf,
  freeRowId,
  insertSlots,
  isFreeRowId,
  layoutPositions,
  liveFreeRows,
  placeAfter,
  placeInBlanks,
  removeSlots,
  reorderSlots,
  setFreeNote,
  setFreeValue,
  shiftYmd,
  slotsOf,
} from './freeRows'
import {
  LABEL_MERGE_FROM,
  LABEL_MERGE_TO,
  LABEL_STATES,
  LABEL_SUM_KEYS,
  autoLabelState,
  expandToLabels,
  gatherCandidates,
  itemNo,
  labelOptionText,
  labelRoles,
  labelSpans,
  layoutWith,
  LABEL_HIDDEN_STATES,
  LABEL_RULE_NAMES,
  LABEL_RULES,
  moveIntoSpan,
  newLabelId,
  parseClipboardTable,
  pasteOverflow,
  placeLabelFor,
  shownLabelState,
  spanContaining,
  spansNeedingBlank,
  sumText,
  withBlankItems,
  type LabelSpan,
  type SlotInfo,
} from './labels'
import { EditTaskModal } from './EditTaskModal'
import { insertEditTask } from './editTask'
import css from './PmSheet.module.css'
import { fitInView, useFitInView } from '@/shared/ui/fitInView'
import { ARCHIVE_LABEL_KEY, labelCell } from './archiveLabel'
import { hiddenGaps } from '@/shared/sheetHide'
import { applyRowHide } from '@/shared/sheetHideRows'
import { applyMerges, mergeOfSelection, readMerge } from '@/shared/sheetMerge'
import { forwardHeaderContextMenu } from '@/shared/sheetHeaderMenu'
import { finalRowHeight, MIN_ROW_PX, resizeColTargets, resizeTargets, visualLines } from '@/shared/sheetRowHeight'
import type { PmLabelRule } from '@/apis/pmsheet.types'
import { XlsxDownloadButton } from './XlsxDownloadButton'
import { xlsxFileName, type XCellIn } from '@/shared/sheetXlsxModel'
import { SheetPoModal } from './SheetPoModal'
import { prepayUse } from './settle'
import { BillingRequestModal } from '@/features/projects/BillingRequestModal'
import { sheetMoneyPatch, type SheetMoneyKey } from '@/features/jobs/sheetMoney'
import { ProjectFormModal } from '@/features/projects/ProjectFormModal'
import { useAssignableStaff, useProject } from '@/apis/queries/neotms.query'
import { fetchJob } from '@/apis/neotms.api'
import { ASSIGNABLE_ATTRIBUTES } from '@/apis/neotms.types'
import { isLinguistic } from '@/apis/neotms.codes'
import { LedgerModal } from '@/features/prepayments/PrepaymentsView'
import { PortalJump, type PortalTarget } from './PortalJump'
import { PoRequestMailFlow } from '@/features/purchaseorders/PoRequestMailFlow'
import { PoApprovalModal } from '@/features/purchaseorders/PoApprovalModal'
import { useImeTyping } from './imeTyping'
import { fetchProjects, updateProject } from '@/apis/neotms.api'
import { askConfirm, askText } from '@/shared/ui/dialogs'
import { CellHistoryModal } from './CellHistoryModal'
import { DEFAULT_SHEET_CF } from './cfDefaults'

/** 새 열의 id — 시각 + 임의 글자 (렌더 밖에서 만든다). */
const newColumnId = (i: number) => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}${String(i)}`

/** 칸 글자 기본 크기(px) — 글자 크기 `− 12 +` 의 기준 (팀장님 2026-12-03: 13 → 12, 머리행 포함). */
const DEFAULT_SIZE = 11
/** 행 높이(px, 100%). */
const ROW_H = 25
/** 엑셀식 행 머리(1·2·3) 열과 열 머리(A·B·C) 행의 id. */
const RH = '__rh'
const LETTERS = '__letters'
const HEADER = 'header'
/** 다른 사람이 바꾼 칸 (팀장님 2026-11-25): 빨간 테두리 · 굵게 · 밑줄 · +3 · 노란 칸. */
const CHANGED_BORDER = { color: '#D93025', width: '2px', style: 'solid' }
/** 완료 업무에서 옮기거나 복사해 온 행 (팀장님 2026-12-15). */
const LANDED_BORDER = { color: '#E91E63', width: '3px', style: 'solid' }
const CHANGED_BG = '#FFF176'
const GROUP_COLOR = '#990000'
/** 칸 색 위의 글자색 — 밝은 색이면 검정, 어두우면 흰색 (라벨 색, 팀장님 2026-12-01). */
function textOn(bg: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(bg)
  if (!m) return '#FFFFFF'
  const n = parseInt(m[1]!, 16)
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
  return lum > 0.6 ? '#000000' : '#FFFFFF'
}
const MONTH_COLOR = '#FF6D01'
/** 월별 머리행의 연월 글자 자리 — I열 (팀장님 2026-12-07). */
const MONTH_LABEL_COL = 8
/** 머리글 색 (팀장님 2026-11-25, 모든 사람의 시트). */
const HEADER_BG = '#FFD966'
/** 사용자가 추가한 열의 머리글 색 (팀장님 2026-11-30). */
const CUSTOM_HEADER_BG = '#D0D0D0'
/** 직접 입력한 행의 오른쪽 띠 (팀장님 2026-11-30). */
const FREE_BAND = { color: '#747474', width: '5px', style: 'solid' }
/** 고른 빈 줄 칸 (칸 색 등 꾸밈용, 팀장님 2026-11-30). */
type FreeTarget = { pos: number; colKey: string }

interface Props {
  sheet: PmSheetView
  /** 타PM 시트면 그 사람 id. 내 시트면 undefined. */
  ownerId?: string
  onNotice: (message: string) => void
  onError: (message: string, hideMs?: number) => void
  /** 도구막대 맨 왼쪽에 붙일 것 (타PM 업무의 PM 고르기). */
  toolbarStart?: ReactNode
  /** 시트 아래에 남길 높이 — 아래 탭 줄 자리 (px). */
  bottomGap?: number
  /** 시트 종류 — 영업 업무 워크시트면 'sales' (팀장님 2026-12-03). 열·설정 문서가 다르다. */
  mode?: SheetMode
  /** 완료 업무에서 옮기거나 복사해 온 행의 자리 — 굵은 테두리, 그 행을 누르면 사라진다 (팀장님 2026-12-15). */
  landed?: { positions?: readonly number[]; jobIds?: readonly string[] }
  /** 강조가 모두 사라졌을 때. */
  onLandedSeen?: () => void
}

type GridCell = SheetCell | SheetHeaderCell
type HistoryEntry = { label: string; undo: () => Promise<void>; redo: () => Promise<void> }
type Target = { jobId: string; colKey: string }

const PERSON_LINKED = '#1a73e8'
const PERSON_UNKNOWN = '#5f6368'

export function PmSheet({ sheet, ownerId, onNotice, onError, toolbarStart, bottomGap = 12, mode = 'pm', landed, onLandedSeen }: Props) {
  const sheetKey = mode === 'sales' ? pmKeys.salesSheet(ownerId ?? null) : pmKeys.sheet(ownerId ?? null)
  const FIXED_COLUMNS = fixedColumnsOf(mode)
  const saveProject = useUpdateProject()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const updateJob = useUpdateJob()
  const updatePo = useUpdatePurchaseOrder()
  /*
   * 코드 → 이름. 시트의 **언어** 칸과 **업무** 칸이 `sys_code` 코드값을 들고 있다.
   *
   * 이 시트가 이 앱에서 가장 많이 열리는 화면이고, 두 칸이 `LANG_000001→LANG_000002` 와
   * `WORK_000002` 로 보이고 있었다. 거르기 목록과 정렬도 같은 글자를 쓰므로(`distinctValues`,
   * `shownFor`) 한 객체를 모든 곳에 같이 넘긴다 — 한쪽만 이름이면 거르기 목록에 없는 값으로
   * 걸러지게 된다.
   *
   * 두 칸을 다르게 다루는 이유는 `DisplayContext.names` 주석에 있다.
   */
  const names = useCodeText()

  /* ----------------------------------------------------------------------- */
  /* Preferences (optimistic local copy)                                     */
  /* ----------------------------------------------------------------------- */
  const [prefs, setPrefs] = useState<PmPrefs>(sheet.prefs)
  const [prefsSource, setPrefsSource] = useState(sheet.prefs)
  if (prefsSource !== sheet.prefs) {
    setPrefsSource(sheet.prefs)
    setPrefs(sheet.prefs)
  }
  const savePref = async <K extends keyof PmPrefs>(kind: K, data: NonNullable<PmPrefs[K]>) => {
    const before = prefs
    setPrefs({ ...prefs, [kind]: data })
    try {
      await writePmPref(ownerId, prefKindFor(mode, kind), data)
      // 다시 읽기가 끝날 때까지 기다린다 — 실행취소·재실행을 연달아 할 때 늦게 온 예전 값이 새 값을 덮지 않게 (2026-12-01).
      await qc.invalidateQueries({ queryKey: sheetKey })
    } catch (err) {
      setPrefs(before)
      onError(messageOf(err))
    }
  }

  const columns = useMemo(() => buildColumns(prefs.columns, mode), [prefs.columns, mode])
  /** 시트 배율 — 100 기준 5 단위, 시트 주인 기준 (팀장님 2026-11-25). */
  const zoom = Math.min(200, Math.max(50, prefs.view?.zoom ?? 100))
  const z = zoom / 100
  const cells = useMemo(() => indexCells(sheet.cells), [sheet.cells])
  // 자기 조건부 서식을 저장한 적 없는 시트는 팀장님 시트 규칙을 기본으로 (팀장님 2026-12-03, cfDefaults.ts).
  // 영업 업무 워크시트는 기본 규칙 없이 시작한다 (팀장님 2026-12-17 — 저장해 둔 영업 시트 규칙은 따로 없었다).
  const cfPref = prefs.cf ?? (mode === 'sales' ? { rules: [], defaults: false } : DEFAULT_SHEET_CF)
  const rules: PmCondRule[] = cfPref.rules ?? []
  const defaultsOn = cfPref.defaults !== false
  // 맞춤 수식의 [열 이름] → 열 키 — 숨긴 기본 열도 이름으로 찾는다 (팀장님 2026-12-03).
  const condLabels = useMemo(() => {
    const m = new Map<string, string>()
    for (const c of FIXED_COLUMNS) m.set(c.label, c.key)
    for (const c of columns) m.set(c.label, c.key)
    return m
  }, [columns, FIXED_COLUMNS])
  const shortcuts = effectiveShortcuts(prefs.shortcuts?.map)
  const stateDefs = effectiveStates(prefs.columns?.states)
  // 예전 '별도 관리 프로젝트(시작·끝)' 상태는 라벨로 바뀌어 목록에서 뺀다 (팀장님 2026-11-30).
  const stateNames = selectableStates(stateDefs).filter((n) => !n.startsWith('별도 관리'))
  const columnOrder = columns.map((c) => c.key)

  /* ----------------------------------------------------------------------- */
  /* Local view state                                                        */
  /* ----------------------------------------------------------------------- */
  const [sort, setSort] = useState<SortState>(null)
  const [filters, setFilters] = useState<Filters>({})
  const [filterPop, setFilterPop] = useState<{ key: string; x: number; y: number } | null>(null)
  const [selection, setSelection] = useState<{ cells: Target[]; rows: string[]; cols: string[]; ranges: Range[]; free: FreeTarget[] }>({
    cells: [],
    rows: [],
    cols: [],
    ranges: [],
    free: [],
  })
  const [focus, setFocus] = useState<Target | null>(null)
  const [focusLocation, setFocusLocation] = useState<CellLocation | undefined>(undefined)
  // 코드로 정한 포커스는 한 번만 — 남겨 두면 ReactGrid 가 그 칸으로 계속 되돌려 다른 칸을 못 누른다 (2026-12-15).
  useEffect(() => {
    if (!focusLocation) return
    const t = window.setTimeout(() => setFocusLocation(undefined), 80)
    return () => window.clearTimeout(t)
  }, [focusLocation])
  const [flash, setFlash] = useState<string | null>(null)
  /* 완료 업무에서 온 행 강조 (팀장님 2026-12-15) — 자리(pos) 로 기억. 자리 → 행 id 는 그릴 때마다. */
  const [landedPos, setLandedPos] = useState<ReadonlySet<number>>(() => new Set(landed?.positions ?? []))
  /** 인계 받기로 들어온 작업 행 — 작업 id 로 (팀장님 2026-12-15). */
  const [landedJobs, setLandedJobs] = useState<ReadonlySet<string>>(() => new Set(landed?.jobIds ?? []))
  /** 처음 스크롤용 포커스가 이미 지나갔는지 — 그 한 번은 '누른 것' 으로 치지 않는다. */
  const [landedArmed, setLandedArmed] = useState(false)
  const [todayOpen, setTodayOpen] = useState(false)
  const [modal, setModal] = useState<'cf' | 'shortcuts' | 'columns' | 'states' | null>(null)
  const [stateMenu, setStateMenu] = useState<{ jobId: string; x: number; y: number } | null>(null)
  /** 행 머리 우클릭 메뉴. */
  /** [편집업무 등록] 창이 열린 행 (작업 id 또는 빈 줄 id). */
  const [editTaskRow, setEditTaskRow] = useState<string | null>(null)
  const [rowMenu, setRowMenu] = useState<{ rowId: string; x: number; y: number } | null>(null)
  /** 라벨 시작 행의 ⚙ 옵션 창, 시작 행 상태 목록 (팀장님 2026-11-30). */
  const [labelOptions, setLabelOptions] = useState<{ id: string; x: number; y: number } | null>(null)
  /** 구분선 ⚙ — 구역(구분선 아래) 라벨 순서 정하기 (팀장님 2026-11-30). */
  const [zonePanel, setZonePanel] = useState<{ x: number; y: number; slot: string } | null>(null)
  const [labelStateMenu, setLabelStateMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  /** 바뀐 칸을 눌렀을 때 옆에 뜨는 '확인'. */
  const [confirmAt, setConfirmAt] = useState<{ jobId: string; colKey: string; x: number; y: number } | null>(null)
  /** 데이터 줄이 가리키는 칸 (빈 줄·월 머리행 포함) 과 고치는 중인 글자. */
  const [cellAt, setCellAt] = useState<{ rowId: string; colKey: string } | null>(null)
  const [fxDraft, setFxDraft] = useState<{ key: string; text: string } | null>(null)
  /** 우클릭 메뉴 — 머리글(jobId null) 또는 칸. */
  /* 시트 창이 화면 아래 끝까지 — 창 크기·위쪽 내용이 바뀌면 다시 잰다. */
  /** 날짜 칸 더블클릭 달력이 열린 칸. */
  const [datePick, setDatePick] = useState<{ rowId: string; colKey: string; anchor: HTMLElement } | null>(null)
  const closeDatePick = useCallback(() => setDatePick(null), [])
  const gridBox = useRef<HTMLDivElement>(null)
  const [gridHeight, setGridHeight] = useState<number | null>(null)
  useEffect(() => {
    const fit = () => {
      const el = gridBox.current
      if (!el) return
      const h = Math.max(240, Math.floor(window.innerHeight - el.getBoundingClientRect().top - bottomGap))
      setGridHeight((old) => (old === h ? old : h))
    }
    fit()
    window.addEventListener('resize', fit)
    const ro = new ResizeObserver(fit)
    if (gridBox.current?.parentElement) ro.observe(gridBox.current.parentElement)
    return () => {
      window.removeEventListener('resize', fit)
      ro.disconnect()
    }
  }, [bottomGap])
  const [colMenu, setColMenu] = useState<{ key: string; x: number; y: number; jobId: string | null; rowId?: string } | null>(null)
  /** 셀 수정 기록 보기 (팀장님 2026-12-02) — 우클릭 메뉴에서. */
  const [historyAt, setHistoryAt] = useState<{ jobId: string; colKey: string } | null>(null)
  /** 업무 칸 한 번 클릭 — 작업 종류 목록 (팀장님 2026-11-26). */
  const [taskMenu, setTaskMenu] = useState<{ jobId: string; x: number; y: number } | null>(null)
  const workOptions = useCodeOptions(CODE_DOMAIN.WORK).options
  /**
   * [아카이빙] 확인 창. 'cond' = 도구모음 [아카이빙] (조건에 맞는 행), 'picked' = 행 우클릭 '선택 행 아카이빙'
   * (영업 시트, 팀장님 2026-12-15 — 고른 행을 조건 없이).
   */
  const [archiveAsk, setArchiveAsk] = useState<'cond' | 'picked' | null>(null)
  const [bulkDoneOpen, setBulkDoneOpen] = useState(false)
  const [bulkDoneBusy, setBulkDoneBusy] = useState(false)
  /** 행 우클릭 '선택 행 아카이빙' 으로 고른 행. */
  const [archivePicked, setArchivePicked] = useState<string[]>([])
  /** 영업 시트 진행 상태(작업 진행상태) 칸 한 번 클릭 목록 (팀장님 2026-12-15). */
  const [jobStateMenu, setJobStateMenu] = useState<{ rowId: string; x: number; y: number } | null>(null)
  const [archiving, setArchiving] = useState(false)
  const mouse = useRef({ x: 200, y: 200 })
  /* 오늘/지금 색칠이 시간이 흐르면 바뀌도록 1분마다 시계를 다시 읽는다. */
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(t)
  }, [])

  /* 저장 중인 값 — 서버 값이 같아지면 버린다. */
  const [edits, setEdits] = useState<{ source: PmSheetRow[]; values: Map<string, string> }>({
    source: sheet.rows,
    values: new Map(),
  })
  const overrides = edits.values

  /*
   * 실행취소·재실행 (2026-11-26 고침): 기록에 담긴 되돌리기 함수는 그 수정을 한 때의 화면을 보고 있어서,
   * '지금 값' 을 수정 전 값으로 읽고 "이미 같다" 며 건너뛰었다 — 그래서 값 수정이 되돌려지지 않았다.
   * 이제 되돌리기는 `latest`(매 화면마다 갱신되는 최신 함수·행)를 거치고, 같은지 비교도 하지 않는다.
   */
  const latest = useRef<{
    applyValues: typeof applyValues
    writeFree: typeof writeFree
    rowById: ReadonlyMap<string, PmSheetRow>
    columnOf: typeof columnOf
    savePref: typeof savePref
    freeRows: PmFreeRow[]
    prefs: PmPrefs
    writeFreeRows: (rows: PmFreeRow[]) => Promise<void>
    saveLayout: (jobPos: Map<string, number>, free: PmFreeRow[], labels: PmLabel[], all?: boolean) => Promise<void>
  } | null>(null)
  const history = useRef<{ undo: HistoryEntry[]; redo: HistoryEntry[] }>({ undo: [], redo: [] })
  const [histSize, setHistSize] = useState({ undo: 0, redo: 0 })
  const syncHistory = () => setHistSize({ undo: history.current.undo.length, redo: history.current.redo.length })
  const pushHistory = (entry: HistoryEntry) => {
    history.current.undo.push(entry)
    if (history.current.undo.length > 100) history.current.undo.shift()
    history.current.redo = []
    syncHistory()
  }

  const rowById = useMemo(() => new Map(sheet.rows.map((r) => [r.jobId, r])), [sheet.rows])
  /** 행(통합 행이면 합쳐진 행까지)에서 다른 사람이 바꾼 칸. */
  const changedSet = (entry: DataEntry) => new Set([entry.row, ...entry.merged].flatMap((r) => r.changedKeys ?? []))
  const changedRows = sheet.rows.filter((r) => (r.changedKeys?.length ?? 0) > 0)
  const changedCount = changedRows.reduce((n, r) => n + r.changedKeys.length, 0)

  /**
   * 소수 자리 옵션은 없앴다 (팀장님 2026-11-25): 숫자는 늘 천 단위 쉼표, 소수가 있으면 있는 자리까지.
   * 예전에 걸어 둔 소수 자리 꾸밈도 더는 쓰지 않는다.
   */
  const decimalsOf = (_row: PmSheetRow, _column: SheetColumn): null => null

  /* 빈 줄 — 작업 행 사이·아래의 자리. 글을 적을 수 있고, 새 인계 작업은 아무것도 없는 첫 자리에 들어간다. */
  const freeRows = liveFreeRows(prefs.view?.freeRows)
  const topJobs = sheet.rows.filter((r) => !(r.mergedInto && rowById.has(r.mergedInto)))
  /*
   * 영업 시트 임의 입력 행 — PRCODE 를 적으면 그 프로젝트의 청구상태를 청구 칸에 보이고 [청구] 도 된다 (팀장님 2026-12-15).
   * 코드마다 프로젝트 목록 검색으로 찾는다 (코드가 정확히 같은 것).
   */
  const freeCodes = mode === 'sales' ? [...new Set(freeRows.map((f) => (f.values.prjCode ?? '').trim().toUpperCase()).filter(Boolean))] : []
  // 번역가·감수자 글자색: DB 의 사람은 파랑, DB 에 없는 이름은 짙은 회색 (팀장님 2026-12-23).
  // id 로 이미 아는 이름(PO 의 번역가·고른 번역가)은 묻지 않는다. 번역가 열이 없는 시트는 조회하지 않는다.
  const translators = useTranslatorLookup(
    columns.some((c) => c.spec.kind === 'picker')
      ? [
          ...sheet.rows.flatMap((r) => [
            r.fields?.trTid ? '' : r.fields?.translator,
            r.fields?.rvTid ? '' : r.fields?.reviewer,
            r.tr?.translatorId ? '' : r.tr?.tranName,
            r.rv?.translatorId ? '' : r.rv?.tranName,
          ]),
          ...freeRows.flatMap((f) => [f.values['tid:tr'] ? '' : f.values.translator, f.values['tid:rv'] ? '' : f.values.reviewer]),
        ].filter((n): n is string => !!n?.trim())
      : [],
  )
  const personColor = (name: string, tid: string | null | undefined): string | undefined => {
    if (!name.trim()) return undefined
    if (tid) return PERSON_LINKED
    const ids = translators.get(nameKey(name))
    return ids ? (ids.length > 0 ? PERSON_LINKED : PERSON_UNKNOWN) : undefined
  }
  const freeProjectQueries = useQueries({
    queries: freeCodes.map((code) => ({
      queryKey: [...FREE_PROJECT_KEY, code],
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const page = await fetchProjects({ q: code, limit: 20 }, signal)
        const hit = page.items.find((p) => p.prjCode.trim().toUpperCase() === code)
        return hit ? { id: hit.id, prjCode: hit.prjCode, billState: hit.prjBillState ?? null } : null
      },
      staleTime: 30_000,
    })),
  })
  const freeProjectOf = (f: { values: Record<string, string | undefined> }) => {
    const code = (f.values.prjCode ?? '').trim().toUpperCase()
    const i = code ? freeCodes.indexOf(code) : -1
    return i >= 0 ? (freeProjectQueries[i]?.data ?? null) : null
  }
  const layout = layoutPositions(topJobs.map((r) => ({ jobId: r.jobId, ordNo: r.ordNo })), freeRows)
  /** 강조할 자리 → 행 id (작업 행이면 작업 id, 아니면 빈 줄 id). */
  const landedIds = (() => {
    const out = new Set<string>([...landedJobs].filter((id) => layout.posOf.has(id)))
    if (landedPos.size === 0) return out
    const jobAt = new Map([...layout.posOf].map(([id, p]) => [p, id]))
    for (const p of landedPos) out.add(jobAt.get(p) ?? freeRowId(p))
    return out
  })()
  const posOfId = (id: string) => (isFreeRowId(id) ? freePosOf(id) : (layout.posOf.get(id) ?? Number.MAX_SAFE_INTEGER))
  const firstLandedId = landedIds.size === 0 ? null : [...landedIds].reduce((a, b) => (posOfId(b) < posOfId(a) ? b : a))
  const landedCol = columns[0]?.key ?? 'rowNo'
  // 처음 한 번 — 놓인 첫 행이 보이게 그 칸으로 옮긴다 (이 포커스는 '누른 것' 으로 치지 않는다).
  const landedScrolled = useRef(false)
  useEffect(() => {
    if (landedScrolled.current || !firstLandedId) return
    landedScrolled.current = true
    setFocusLocation({ rowId: firstLandedId, columnId: landedCol })
  }, [firstLandedId, landedCol])
  /* 별도 관리 프로젝트 라벨 (팀장님 2026-11-30) — 묶음은 자리(시작 행 … 끝 행)로 정해진다. */
  const labels: PmLabel[] = prefs.view?.labels ?? []
  const spans = labelSpans(slotsOf(layout.posOf, freeRows), freeRows, labels)
  const labelOf = labelRoles(spans, freeRows)
  /* 구분선 (팀장님 2026-11-30, divider.ts) — 그 표시가 붙은 빈 줄 위 가장자리에 선. 시트에 하나. */
  const dividers = freeRows
    .filter((r) => r.divider)
    .sort((a, b) => a.pos - b.pos)
    .map((r) => ({ slot: freeRowId(r.pos), style: r.divider!, row: r }))
  const dividerAt = new Map(dividers.map((d) => [d.slot, d]))
  /** 맨 위 구분선 — 일반 행은 그 위로, 그 아래는 모두 구역. */
  const dividerSlot = dividers[0]?.slot ?? null
  const otherDividers = (slot: string) => new Set(dividers.map((d) => d.slot).filter((x) => x !== slot))
  const dividerName = (slot: string) => {
    const i = dividers.findIndex((d) => d.slot === slot)
    return `${String(i + 1)}번 · ${DIVIDER_STYLES.find((x) => x.value === dividers[i]?.style)?.name ?? ''}`
  }
  const zoneSlots: ReadonlySet<string> = (() => {
    if (!dividerSlot) return new Set<string>()
    const all = slotsOf(layout.posOf, freeRows)
    return new Set(all.slice(all.indexOf(dividerSlot) + 1))
  })()
  const monthlyLabels = new Set(labels.filter((l) => l.monthly).map((l) => l.id))
  /* 남는 수식 (팀장님 2026-12-23) — 저장은 ⟦열|행⟧, 보이기·정렬·필터·PO·아카이빙은 계산본을 읽는다. 저장은 원본만. */
  const allKeys = buildColumns({ ...(prefs.columns ?? {}), hidden: [] }, mode)
  const ridOf = new Map(freeRows.filter((f) => f.rid).map((f) => [f.pos, `r:${f.rid!}`]))
  const liveId = (slot: string) => (isFreeRowId(slot) ? (ridOf.get(freePosOf(slot)) ?? slot) : slot)
  const freeByLiveId = new Map(freeRows.map((f) => [liveId(freeRowId(f.pos)), f]))
  const storedAt = (rowId: string, colKey: string): string => {
    const row = rowById.get(rowId)
    if (!row) return freeByLiveId.get(rowId)?.values[colKey] ?? ''
    const column = allKeys.find((c) => c.key === colKey)
    if (!column) return ''
    const own = overrides.get(cellKey(rowId, colKey)) ?? cells.get(cellKey(rowId, colKey))?.value ?? ''
    if (column.spec.source === 'custom' && isLive(own)) return own
    const v = cellValue(row, column, { columns: allKeys, cells, merged: [], inGroup: false, rowNo: 0, overrides, names }, null)
    return column.spec.source === 'custom' || column.key === 'task' ? v.shown : v.raw
  }
  const liveGrid = (stored: typeof storedAt, order: string[]) => ({ cols: allKeys.map((c) => c.key), rows: order, stored, format: resultText })
  const liveOrder = slotsOf(layout.posOf, freeRows).map(liveId)
  const liveValue = liveEvaluator(liveGrid(storedAt, liveOrder))
  const viewFree = freeRows.map((f) =>
    Object.values(f.values).some(isLive)
      ? { ...f, values: Object.fromEntries(Object.entries(f.values).map(([k, v]) => [k, isLive(v) ? liveValue(liveId(freeRowId(f.pos)), k).text : v])) }
      : f,
  )
  const computedCell = (key: string): string => {
    const at = key.indexOf('|')
    return liveValue(key.slice(0, at), key.slice(at + 1)).text
  }
  const viewOverrides = new Map([...overrides].map(([k, v]) => [k, isLive(v) ? computedCell(k) : v]))
  const viewCells = new Map([...cells].map(([k, c]) => [k, c.value && isLive(c.value) ? { ...c, value: computedCell(k) } : c]))
  /* [월별 라벨링] (팀장님 2026-12-31) — 내 시트에서만. 머리글 정렬 중에는 잠시 풀린다. */
  const monthOn = !ownerId && !!prefs.view?.monthView && !sort
  /** 보이는 순서가 저장된 자리와 다르다 — 행 옮기기·삽입·삭제를 잠근다. */
  const reordered = !!sort || monthOn
  const builtEntries = buildEntries({
    rows: sheet.rows,
    columns,
    cells: viewCells,
    sort,
    filters,
    overrides: viewOverrides,
    decimalsOf,
    names,
    posOf: layout.posOf,
    freeRows: viewFree,
    blankTail: BLANK_TAIL,
    labelOf,
    monthlyLabels,
    // 머리글 정렬은 구분선 위 행만 (팀장님 2026-12-02).
    unsorted: zoneSlots,
  })
  const dividerIds = new Set(dividers.map((d) => d.slot))
  /** 월별 기준 날짜 — PM 은 인계일, 영업은 착수일. 열을 숨겨도 되게 값에서 바로 읽는다. */
  const monthDate = (e: DataEntry | FreeEntry): string => {
    const key = mode === 'sales' ? 'jobSday' : 'handoverAt'
    const raw = e.kind === 'free' ? e.values[key] : mode === 'sales' ? (viewOverrides.get(cellKey(e.row.jobId, key)) ?? e.row.jobSday) : isoToYmd(e.row.handoverAt)
    const parsed = raw?.trim() ? parseSheetDate(raw.trim(), true) : null
    return parsed?.ok ? parsed.value.slice(0, 10) : ''
  }
  const monthContent = (e: DataEntry | FreeEntry): boolean =>
    e.kind === 'data' ||
    Object.values(e.values).some((v) => v.trim() !== '') ||
    Object.values(freeRows.find((f) => f.pos === e.pos)?.notes ?? {}).some((n) => n.trim() !== '')
  const arrange = (list: Entry[]) => (monthOn ? arrangeByMonth(list, { dateOf: monthDate, hasContent: monthContent, dividerIds, zoneJobs: zoneSlots }) : list)
  /* entries 는 접힌 행까지 모두 (아카이빙·일괄 완료 등), shownEntries 는 화면에 그릴 것. */
  const entries = arrange(builtEntries)
  const nowYm = todayYmd().slice(0, 7)
  const foldStore = `neotms.pm.monthFold.${mode}`
  const [folds, setFolds] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(foldStore) ?? '{}') as Record<string, boolean>
    } catch {
      return {}
    }
  })
  const setFold = (month: string, open: boolean) => {
    const next = { ...folds, [month]: open }
    localStorage.setItem(foldStore, JSON.stringify(next))
    setFolds(next)
  }
  /** 여러 달을 한 번에 편다 — 다음 틱에 (효과 안에서 바로 상태를 바꾸지 않게). */
  const openMonths = (months: readonly string[]) => {
    const closed = months.filter((m) => !isMonthOpen(m))
    if (closed.length === 0) return
    window.setTimeout(() => {
      const next = { ...folds, ...Object.fromEntries(closed.map((m) => [m, true])) }
      localStorage.setItem(foldStore, JSON.stringify(next))
      setFolds(next)
    }, 0)
  }
  const isMonthOpen = (month: string) => folds[month] ?? monthOpenByDefault(month, nowYm)
  const filtering0 = Object.values(filters).some((v) => v.length > 0)
  const shownEntries = monthOn ? foldMonths(entries, (m) => filtering0 || isMonthOpen(m), dividerIds, monthContent) : entries
  /* 날짜를 고쳐 접힌 달로 옮겨 가거나, 접힌 달의 행으로 이동하면 그 달을 편다 — 행이 사라진 것처럼 보이지 않게. */
  const rowMonths = monthOn ? monthsOfRows(entries, dividerIds, monthContent) : null
  const seenMonths = useRef<Map<string, string> | null>(null)
  const seenFlash = useRef<string | null>(null)
  useEffect(() => {
    const before = seenMonths.current
    seenMonths.current = rowMonths
    const jumped = flash !== seenFlash.current ? flash : null
    seenFlash.current = flash
    if (!rowMonths) return
    const open: string[] = []
    if (before) for (const [id, month] of rowMonths) if (before.get(id) !== month) open.push(month)
    const target = jumped ? rowMonths.get(jumped) : undefined
    if (target) open.push(target)
    openMonths(open)
  })
  const dataCount = entries.filter((e) => e.kind === 'data').length


  /** 날짜 칸은 저장할 때 날짜로 — 어떻게 적어도 YYYY-MM-DD (팀장님 2026-12-03). 못 읽는 글자는 적은 그대로. */
  const freeTextFor = (colKey: string, text: string): string => {
    const column = columnOf(colKey)
    if (!column) return text
    if (column.spec.kind === 'date') return toYmd(text) ?? text
    if (column.spec.source === 'custom' && !isFormula(text.trim()) && /[-./월]/.test(text) && /^\d/.test(text.trim())) {
      return toYmd(text, false) ?? text
    }
    return text
  }

  /** 빈 줄 글 고치기 (여러 칸 한꺼번에). */
  /** 수식이 새로 가리킨 빈 줄의 고유번호 — 저장할 때 그 줄에 붙인다. */
  const pendingRids = useRef(new Map<number, string>())
  const ensureRid = (pos: number): string => {
    const have = freeRows.find((f) => f.pos === pos)?.rid ?? pendingRids.current.get(pos)
    if (have) return have
    const rid = crypto.randomUUID().slice(0, 8)
    pendingRids.current.set(pos, rid)
    return rid
  }
  const stampRids = (rows: PmFreeRow[]): PmFreeRow[] => {
    if (pendingRids.current.size === 0) return rows
    const out = [...rows]
    for (const [pos, rid] of pendingRids.current) {
      const at = out.findIndex((r) => r.pos === pos)
      if (at < 0) out.push({ pos, values: {}, rid })
      else if (!out[at]!.rid) out[at] = { ...out[at]!, rid }
    }
    pendingRids.current.clear()
    return out.sort((a, b) => a.pos - b.pos)
  }
  /** 작업 행에만 적었을 때 — 가리킨 빈 줄의 번호를 따로 저장. */
  const flushRids = () => {
    if (pendingRids.current.size > 0) void writeFreeRows(stampRids(freeRows))
  }
  const writeFree = (input: { pos: number; colKey: string; text: string; tid?: string | null }[], record = true): Promise<void> => {
    // 번역가·감수자 이름에는 고른 번역가 id 를 함께 둔다 — 이름이 바뀌면 지운다 (팀장님 2026-12-23).
    const tidKey = (colKey: string) => (colKey === 'translator' ? 'tid:tr' : colKey === 'reviewer' ? 'tid:rv' : null)
    const valueAt = (pos: number, key: string) => freeRows.find((f) => f.pos === pos)?.values[key] ?? ''
    const changes = input.map((c) => {
      const text = freeTextFor(c.colKey, c.text)
      const key = tidKey(c.colKey)
      return { ...c, text, tid: key ? (c.tid ?? (text === valueAt(c.pos, c.colKey) ? valueAt(c.pos, key) : '')) : undefined }
    })
    let next = freeRows
    const before = changes.map((c) => {
      const key = tidKey(c.colKey)
      return { ...c, text: valueAt(c.pos, c.colKey), tid: key ? valueAt(c.pos, key) : undefined }
    })
    for (const c of changes) {
      next = setFreeValue(next, c.pos, c.colKey, c.text)
      const key = tidKey(c.colKey)
      if (key && c.tid !== undefined) next = setFreeValue(next, c.pos, key, c.tid)
    }
    next = stampRids(next)
    const saved = savePref('view', { ...(prefs.view ?? {}), freeRows: next })
    // 직접 입력한 행도 실행취소 (2026-11-26). 되돌릴 때는 그때의 최신 화면 함수로(`latest`).
    if (record && before.some((b, i) => b.text !== changes[i]!.text)) {
      pushHistory({
        label: changes.length === 1 ? '칸 수정' : `칸 ${String(changes.length)}개 수정`,
        undo: async () => latest.current?.writeFree(before, false),
        redo: async () => latest.current?.writeFree(changes, false),
      })
    }
    return saved
  }

  if (edits.source !== sheet.rows) {
    const next = new Map(edits.values)
    for (const [key, value] of edits.values) {
      const [jobId, colKey] = key.split('|') as [string, string]
      if (colKey.endsWith('+')) {
        if ((cells.get(cellKey(jobId, colKey.slice(0, -1)))?.value ?? '') === value) next.delete(key)
        continue
      }
      const row = rowById.get(jobId)
      const column = columns.find((c) => c.key === colKey)
      if (!row || !column) {
        next.delete(key)
        continue
      }
      const server = cellValue(row, column, { columns, cells, merged: [], inGroup: false, rowNo: 0, overrides: new Map(), names }, null)
      if (server.raw === value) next.delete(key)
    }
    setEdits({ source: sheet.rows, values: next })
  }

  const put = (jobId: string, colKey: string, value: string) =>
    setEdits((prev) => {
      const values = new Map(prev.values)
      values.set(cellKey(jobId, colKey), value)
      return { source: prev.source, values }
    })
  const drop = (jobId: string, colKey: string) =>
    setEdits((prev) => {
      const values = new Map(prev.values)
      values.delete(cellKey(jobId, colKey))
      return { source: prev.source, values }
    })

  const refresh = () => void qc.invalidateQueries({ queryKey: sheetKey })

  /**
   * 자리 목록대로 저장한다 — 자리가 바뀐 작업은 한 요청으로, 글이 있는 빈 줄은 개인 설정으로.
   * `base` 는 그 목록을 만들 때의 빈 줄(되돌리기는 예전 것을 넘긴다). `all` 이면 모든 작업의 자리를 보낸다.
   */
  /*
   * 자리 저장 중 (팀장님 2026-11-30 — 3번 행을 라벨링했더니 4번 행이 12번으로 밀린 문제).
   *
   * 작업 자리(서버 ord_no)와 빈 줄(개인 설정)은 따로 저장된다. 그 사이 한순간 화면이 '새 빈 줄 + 예전 작업 자리' 를
   * 보면 자리가 겹친 작업이 맨 아래로 밀려 보이고, 아래의 '새 자리 저장' 이펙트가 그 틀린 자리를 저장해 버렸다.
   * 그래서 (1) 저장하는 동안에는 그 이펙트를 쉬게 하고, (2) 화면의 작업 자리를 먼저 새 자리로 바꿔 둔다.
   */
  const layoutBusy = useRef(0)
  const holdLayout = async <T,>(jobPos: Map<string, number>, work: () => Promise<T>): Promise<T> => {
    layoutBusy.current += 1
    qc.setQueryData<PmSheetView>(sheetKey, (old) =>
      old ? { ...old, rows: old.rows.map((r) => (jobPos.has(r.jobId) ? { ...r, ordNo: jobPos.get(r.jobId)! } : r)) } : old,
    )
    try {
      return await work()
    } finally {
      try {
        await qc.refetchQueries({ queryKey: sheetKey })
      } finally {
        layoutBusy.current -= 1
      }
    }
  }

  /** 저장된 자리(ord_no)와 다른 작업 — 화면 자리만 보고 거르면 저장된 적 없는 자리가 빠진다. */
  const storedDiffers = (jobId: string, pos: number) => (rowById.get(jobId)?.ordNo ?? null) !== pos

  const saveSlots = async (order: string[], base: typeof freeRows, all = false) => {
    const result = applySlots(order, base)
    const items = [...result.jobPos]
      .filter(([jobId, pos]) => all || storedDiffers(jobId, pos))
      .map(([jobId, ordNo]) => ({ jobId, ordNo }))
    await holdLayout(result.jobPos, async () => {
      if (items.length > 0) await orderPmRows(ownerId, items)
      // `all`(실행취소·재실행)이면 늘 저장 — 되돌리는 함수는 예전 화면의 `freeRows` 를 보고 있어서 비교가 틀릴 수 있다.
      if (all || JSON.stringify(result.freeRows) !== JSON.stringify(freeRows)) {
        await savePref('view', { ...(prefs.view ?? {}), freeRows: result.freeRows })
      }
    })
  }

  /* ----------------------------------------------------------------------- */
  /* 별도 관리 프로젝트 라벨 (팀장님 2026-11-30)                                   */
  /* ----------------------------------------------------------------------- */

  const slotEditBlocked = () => {
    if (reordered || Object.values(filters).some((v) => v.length > 0)) {
      onError(monthOn ? '[월별 라벨링] 을 해제한 뒤에 행을 추가·삭제할 수 있습니다.' : '정렬·필터를 푼 뒤에 행을 추가·삭제할 수 있습니다. (자리 순서가 보이는 상태에서만)')
      return true
    }
    return false
  }

  /** 자리·빈 줄·라벨을 한 번에 저장한다. `all` 이면 모든 작업 자리를 보낸다 (실행취소·재실행). */
  const saveLayout = async (jobPos: Map<string, number>, free: PmFreeRow[], nextLabels: PmLabel[], all = false) => {
    const items = [...jobPos]
      .filter(([jobId, pos]) => all || storedDiffers(jobId, pos))
      .map(([jobId, ordNo]) => ({ jobId, ordNo }))
    await holdLayout(jobPos, async () => {
      if (items.length > 0) await orderPmRows(ownerId, items)
      await savePref('view', { ...(prefs.view ?? {}), freeRows: free, labels: nextLabels })
    })
  }

  /** 지금 자리 목록 — `rowId` 가 맨 아래 빈 줄이면 그 자리까지 늘린다. */
  const orderWith = (rowId?: string): string[] => {
    const order = slotsOf(layout.posOf, freeRows)
    if (rowId && isFreeRowId(rowId)) while (order.length <= freePosOf(rowId)) order.push(freeRowId(order.length))
    return order
  }
  const freeAt = (slot: string) => (isFreeRowId(slot) ? freeRows.find((f) => f.pos === freePosOf(slot)) : undefined)

  /** 취합·배치 판단용 행 정보 — 직접 입력한 행은 PRCODE 글자만. */
  const infoOf = (slot: string): SlotInfo | null => {
    const r = rowById.get(slot)
    if (r) return { prjCode: r.prjCode, projectId: r.projectId, jobGroup: r.jobGroup ?? null, cusName: r.cusCodeName ?? '', cusMgr: r.cusMgrName ?? '' }
    const f = freeAt(slot)
    return f ? { prjCode: f.values.prjCode ?? '', projectId: null, jobGroup: null, cusName: f.values.cusCodeName ?? '', cusMgr: f.values.cusMgrName ?? '' } : null
  }

  /** 새로 인계 받은 작업(자리 없음) 중 배치 규칙이 맞는 것을 라벨 안으로 옮긴 자리 목록. 옮길 것이 없으면 null. */
  function placeNewJobs(): string[] | null {
    const fresh = layout.moves.filter((m) => (rowById.get(m.jobId)?.ordNo ?? null) === null).map((m) => m.jobId)
    let order = slotsOf(layout.posOf, freeRows)
    let moved = false
    for (const jobId of fresh) {
      const info = infoOf(jobId)
      const span = info ? placeLabelFor(spans, info, infoOf) : null
      if (!span || span.members.includes(jobId)) continue
      order = moveIntoSpan(order, [jobId], span)
      moved = true
    }
    // 일반 인계 행 (팀장님 2026-11-30, 2026-12-15) — 위에서부터 구분선 위의 첫 전체 공란 행(색만 칠한 줄 포함)으로,
    // 공란이 없으면 구분선 바로 위에 끼운다. 라벨 규칙으로 라벨에 들어간 것은 예외.
    const inLabel = new Set(labelSpans(order, freeRows, labels).flatMap((sp) => [sp.start, ...sp.members, sp.end]))
    const plain = fresh.filter((id) => !inLabel.has(id))
    if (plain.length > 0) {
      const next = placeInBlanks(order, plain, freeRows, (slot) => labelOf.has(slot))
      while (next.length > 0 && next[next.length - 1] === 'f:-1') next.pop()
      const same = next.length === order.length && next.every((s, i) => s === order[i] || (isFreeRowId(s) && isFreeRowId(order[i] ?? '') && !freeAt(s) && !freeAt(order[i] ?? '')))
      if (!same) {
        order = next
        moved = true
      }
    }
    return moved ? order : null
  }

  /** 행 머리 우클릭 → 별도 관리 프로젝트 라벨링: 그 행이 시작 행, 아래에 추가 행 하나와 끝 행. */
  const labelRow = async (rowId: string) => {
    setRowMenu(null)
    if (slotEditBlocked()) return
    if (labelOf.has(rowId)) return onError('이미 라벨 안에 있는 행입니다.')
    const order = orderWith(rowId)
    const at = order.indexOf(rowId)
    if (at < 0) return
    const id = newLabelId()
    const job = rowById.get(rowId)
    const itemValues: Record<string, string> = {}
    if (job?.jobName) itemValues.cusCodeName = job.jobName
    const code = job ? job.prjCode : (freeAt(rowId)?.values.prjCode ?? '')
    if (code) itemValues.prjCode = code
    const next = layoutWith(
      [...order.slice(0, at + 1), 'n:item', 'n:blank', 'n:end', ...order.slice(at + 1)],
      freeRows,
      {
        'n:item': { values: itemValues, label: { id, role: 'item' } },
        // 라벨에는 늘 완전히 빈 행이 하나 (팀장님 2026-12-17) — 붙여넣기가 여기서 시작해 라벨을 늘린다.
        'n:blank': { values: {}, label: { id, role: 'item' } },
        'n:end': { values: {}, label: { id, role: 'end' } },
      },
      isFreeRowId(rowId) ? new Map([[rowId, { id, role: 'start' as const }]]) : new Map(),
    )
    await commitLabels('라벨링', next, [...labels, { id, jobId: job ? job.jobId : null, place: null }])
  }

  /** 라벨링 해제 — 라벨만 없앤다. 행은 그대로(비어 있는 끝 행만 지운다). */
  const unlabel = async (labelId: string) => {
    setRowMenu(null)
    if (slotEditBlocked()) return
    const span = spans.find((s) => s.id === labelId)
    const nextLabels = labels.filter((l) => l.id !== labelId)
    if (!span) return commitLabels('라벨링 해제', layoutWith(orderWith(), freeRows), nextLabels)
    const end = freeAt(span.end)
    const endEmpty = !end || (Object.keys(end.values).length === 0 && !end.styles && !end.notes)
    const order = orderWith().filter((s) => !(endEmpty && s === span.end))
    const marks = new Map<string, null>()
    for (const s of [span.start, ...span.members, span.end]) if (freeAt(s)?.label?.id === labelId) marks.set(s, null)
    await commitLabels('라벨링 해제', layoutWith(order, freeRows, {}, marks), nextLabels)
  }

  /** 라벨에서 빼기 — 라벨 끝 행 바로 아래로. 추가 행이었으면 보통 행이 된다. */
  const pullOut = async (rowId: string) => {
    setRowMenu(null)
    if (slotEditBlocked()) return
    const span = spanContaining(spans, rowId)
    if (!span) return
    const ids = rowsForMenu(rowId).filter((id) => span.members.includes(id))
    const rest = orderWith().filter((s) => !ids.includes(s))
    const at = rest.indexOf(span.end) + 1
    const order = [...rest.slice(0, at), ...ids, ...rest.slice(at)]
    const marks = new Map<string, null>()
    for (const id of ids) if (freeAt(id)?.label) marks.set(id, null)
    await commitLabels('라벨에서 빼기', layoutWith(order, freeRows, {}, marks), labels)
  }

  /** 라벨링 이동 — 고른 행(라벨 밖)을 그 라벨 맨 아래로. */
  const moveIntoLabel = async (rowId: string, labelId: string) => {
    setRowMenu(null)
    if (slotEditBlocked()) return
    const span = spans.find((s) => s.id === labelId)
    if (!span) return
    const ids = rowsForMenu(rowId).filter((id) => !labelOf.has(id))
    if (ids.length === 0) return onError('라벨 밖의 행만 옮길 수 있습니다.')
    await commitLabels('라벨링 이동', layoutWith(moveIntoSpan(orderWith(rowId), ids, span), freeRows), labels)
  }

  /* 구분선 (팀장님 2026-11-30) ------------------------------------------------------------------- */

  /** 작업이거나 글·꾸밈·라벨이 있는 자리 — 구역을 다시 놓을 때 남기는 것. */
  const isLiveSlot = (slot: string) => !isFreeRowId(slot) || !!freeAt(slot)

  /** 구분선 긋기(우클릭한 행 바로 아래 — 라벨 안이면 그 라벨 끝 행 아래). 구분선 줄에서 고르면 그 선의 무늬만 바꾼다. */
  const addDivider = async (rowId: string, style: DividerStyle) => {
    setRowMenu(null)
    if (slotEditBlocked()) return
    if (dividers.some((d) => d.style === style && d.slot !== rowId)) return onError('그 무늬는 다른 구분선이 쓰고 있습니다.')
    const own = dividerAt.get(rowId)
    if (own) {
      const free = freeRows.map((r) => (r.pos === own.row.pos ? { ...r, divider: style } : r))
      return commitLabels('구분선 무늬', layoutWith(orderWith(), free), labels)
    }
    const span = labelOf.has(rowId) ? spans.find((sp) => sp.id === labelOf.get(rowId)?.id) : undefined
    const after = span ? span.end : rowId
    const order = orderWith(rowId)
    const at = order.indexOf(after) + 1
    if (at <= 0) return
    await commitLabels('구분선 추가', layoutWith([...order.slice(0, at), 'n:div', ...order.slice(at)], freeRows, { 'n:div': { values: {}, divider: style } }), labels)
  }

  /** 구분선 지우기 — 비어 있던 줄이면 줄째, 글이 있으면 선만. */
  const removeDivider = async (slot: string) => {
    setRowMenu(null)
    setZonePanel(null)
    const own = dividerAt.get(slot)
    if (!own || slotEditBlocked()) return
    const row = own.row
    const empty = Object.values(row.values).every((v) => v.trim() === '') && !row.styles && !row.notes && !row.label
    const free = freeRows.map((r) => {
      if (r.pos !== row.pos) return r
      const { divider: _drop, ...rest } = r
      return rest
    })
    const order = orderWith().filter((sl) => !(empty && sl === slot))
    await commitLabels('구분선 삭제', layoutWith(order, free), labels)
  }

  /** `slot` 구분선 구역을 `wanted`(라벨 id, 위→아래) 순서로 다시 놓는다 — 구분선 → 빈 행 → 라벨 → 빈 행 → 라벨 … */
  const arrangeZone = async (slot: string, wanted: string[], name: string) => {
    if (slotEditBlocked()) return
    await commitLabels(name, layoutWith(relayoutZone(orderWith(), slot, spans, wanted, isLiveSlot, otherDividers(slot)), freeRows), labels)
  }
  const zoneSpans = (slot: string) => labelsBelow(orderWith(), slot, spans, otherDividers(slot))

  /** 라벨 행 우클릭 → 구분선 아래로 이동: 그 라벨 전체를 고른 구역 맨 끝으로. */
  const moveLabelBelow = async (rowId: string, slot: string) => {
    setRowMenu(null)
    const id = labelOf.get(rowId)?.id
    if (!id) return
    await arrangeZone(slot, [...zoneSpans(slot).map((sp) => sp.id).filter((x) => x !== id), id], '구분선 아래로 이동')
  }

  /** 기존 행 취합 — 누를 때 한 번, 규칙이 같은 행을 라벨 맨 아래로 옮긴다 (빈 자리는 남기지 않는다). */
  const gatherInto = async (labelId: string, kind: PmLabelRule) => {
    setLabelOptions(null)
    if (slotEditBlocked()) return
    const span = spans.find((s) => s.id === labelId)
    if (!span) return
    const order = orderWith()
    const ids = gatherCandidates(order, spans, span, kind, infoOf)
    const nextLabels = labels.map((l) => (l.id === labelId ? { ...l, gather: { kind, at: new Date().toISOString() } } : l))
    await commitLabels('라벨 취합', layoutWith(ids.length > 0 ? moveIntoSpan(order, ids, span) : order, freeRows), nextLabels)
    onNotice(ids.length > 0 ? `${String(ids.length)}개 행을 라벨 안으로 옮겼습니다.` : '옮길 행이 없습니다.')
  }

  /** 라벨 이름 (라벨링 이동 목록) — 시작 행의 PRCODE·작업명, 직접 입력한 행이면 업체명·PRCODE. */
  function labelName(span: LabelSpan): string {
    const r = rowById.get(span.start)
    if (r) return [r.prjCode, r.jobName ?? r.cusCodeName ?? ''].filter(Boolean).join(' ')
    const v = freeAt(span.start)?.values ?? {}
    return [v.prjCode, v.cusCodeName].filter(Boolean).join(' ') || '라벨'
  }

  /** 라벨 설정만 바꾼다 (배치·월별·상태). */
  const patchLabel = async (labelId: string, patch: Partial<PmLabel>, name: string) => {
    const nextLabels = labels.map((l) => (l.id === labelId ? { ...l, ...patch } : l))
    await commitLabels(name, layoutWith(orderWith(), freeRows), nextLabels)
  }

  /** 라벨 안 행의 값(작업 행은 시트에 보이는 값, 직접 입력한 행은 적은 글). */
  const slotRaw = (slot: string, key: string): string => {
    const r = rowById.get(slot)
    const col = columnOf(key)
    if (r && col) return cellValue(r, col, { columns, cells: viewCells, merged: [], inGroup: true, rowNo: 0, overrides: viewOverrides, names }, null).raw
    return (isFreeRowId(slot) ? viewFree.find((f) => f.pos === freePosOf(slot))?.values[key] : undefined) ?? ''
  }
  /** 라벨 안의 납품 완료·홀딩/캔슬 행. */
  const doneRowsOf = (span: LabelSpan): string[] => span.members.filter((m) => LABEL_HIDDEN_STATES.has((rowById.get(m)?.pmState ?? freeAt(m)?.values.pmState ?? '').trim()))
  /** 라벨의 자동 상태와 보이는 상태 — 라벨 안 모든 행이 '납품 완료' 면 완료, 아니면 진행. */
  const labelStateOf = new Map(
    spans.map((s) => {
      const auto = autoLabelState(s.members.map((m) => rowById.get(m)?.pmState ?? freeAt(m)?.values.pmState ?? null))
      return [s.id, { auto, shown: shownLabelState(s.label, auto) }] as const
    }),
  )

  /*
   * 시작 행 상태를 프로젝트 진행상태로 (작업 행이 시작일 때): 완료·취소는 그대로 보내고, 진행은 앞서 완료·취소를
   * 보냈을 때만 되돌린다 — 라벨을 만들자마자 견적 프로젝트가 '진행' 이 되지 않게.
   */
  const syncKey = spans.map((s) => `${s.id}:${labelStateOf.get(s.id)?.shown ?? ''}`).join(',')
  const syncedKey = useRef('')
  useEffect(() => {
    if (syncedKey.current === syncKey) return
    syncedKey.current = syncKey
    const todo = spans
      .map((s) => {
        const shown = labelStateOf.get(s.id)?.shown
        const row = s.label.jobId ? rowById.get(s.label.jobId) : undefined
        const want = shown === '완료' || shown === '취소' ? shown : shown === '진행' && (s.label.prjSynced === '완료' || s.label.prjSynced === '취소') ? '진행' : null
        return row && want && want !== s.label.prjSynced ? { id: s.id, row, want } : null
      })
      .filter((t): t is { id: string; row: PmSheetRow; want: '완료' | '취소' | '진행' } => t !== null)
    if (todo.length === 0) return
    void (async () => {
      try {
        for (const t of todo) {
          // 라벨의 '완료' 는 프로젝트 '납품' (팀장님 2026-12-04).
          const prj = t.want === '완료' ? PROJECT_STATE_DONE : t.want
          if (t.row.prjState !== prj) await updateProject(t.row.projectId, { prjState: prj })
        }
        await savePref('view', {
          ...(prefs.view ?? {}),
          labels: labels.map((l) => {
            const t = todo.find((x) => x.id === l.id)
            return t ? { ...l, prjSynced: t.want } : l
          }),
        })
        refresh()
      } catch {
        // 볼 권한만 있는 시트 등 — 다시 시도하지 않는다 (상태가 또 바뀌면 그때).
      }
    })()
  })

  /* 예전 '별도 관리 프로젝트(시작·끝)' 상태는 지운다 (팀장님 2026-11-30 — 라벨로 바뀜, 상태만 지움). */
  const oldGroupKey = sheet.rows.filter((r) => r.pmState?.startsWith('별도 관리')).map((r) => r.jobId).join(',')
  const clearedOld = useRef('')
  useEffect(() => {
    if (!oldGroupKey || clearedOld.current === oldGroupKey) return
    clearedOld.current = oldGroupKey
    void (async () => {
      try {
        for (const jobId of oldGroupKey.split(',')) await patchPmRow({ staffId: ownerId, jobId, pmState: null })
        refresh()
      } catch {
        // 볼 권한만 있는 시트면 그대로 둔다.
      }
    })()
  })

  /* 안 쓰는 빈 줄 번호 정리 — 시트를 처음 열었을 때 한 번 (실행취소 기록이 없을 때라 다시 하기가 깨지지 않는다). */
  const ridSwept = useRef(false)
  useEffect(() => {
    if (ridSwept.current) return
    ridSwept.current = true
    const kept = dropUnusedRids(freeRows, [...cells.values()].map((c) => c.value ?? ''))
    if (kept) void Promise.resolve(savePref('view', { ...(prefs.view ?? {}), freeRows: liveFreeRows(kept) })).catch(() => undefined)
  })

  /** 직접 입력한 행의 [발행]·[보기] — PRCODE 의 프로젝트에 PO 창 (작업은 창에서 고른다, 팀장님 2026-11-30). */
  const openFreePo = async (pos: number, group: PoGroup) => {
    const f = viewFree.find((x) => x.pos === pos)
    const code = (f?.values.prjCode ?? '').trim()
    if (!f || !code) return
    try {
      const page = await fetchProjects({ q: code, limit: 20 })
      const hit = page.items.find((p) => p.prjCode.trim().toLowerCase() === code.toLowerCase())
      if (!hit) return onError(`PRCODE '${code}' 인 프로젝트를 찾지 못했습니다.`)
      const poId = f.values[`po:${group}`]
      const v = (k: string) => (f.values[k] ?? '').trim()
      const action: PoAction = poId
        ? { mode: 'edit', poId }
        : {
            mode: 'pick',
            draft: {
              translatorId: v(`tid:${group}`) || null,
              translatorName: v(group === 'tr' ? 'translator' : 'reviewer') || null,
              poWorkCode: group === 'tr' ? WORK_CODE_TRANSLATION : WORK_CODE_REVIEW,
              poVolume: v(`${group}Volume`).replace(/,/g, '') || null,
              poEday: /^\d{4}-\d{2}-\d{2}$/.test(v(`${group}Eday`)) ? v(`${group}Eday`) : null,
              poEdayTime: v(`${group}Time`) || null,
            },
          }
      setSheetPo({ action, projectId: hit.id, free: { pos, group } })
    } catch (err) {
      onError(messageOf(err))
    }
  }

  // 자리가 새로 정해진 작업(새 인계 등)은 그 자리를 저장해 둔다 — 나중에 빈 줄에 글을 적어도 밀리지 않게.
  const movesKey = layout.moves.map((m) => `${m.jobId}:${String(m.pos)}`).join(',')
  const savedMoves = useRef('')
  useEffect(() => {
    // 자리 저장 중에는 쉰다 — 저장이 끝나 다시 읽은 뒤에 남는 것만 (holdLayout 주석).
    if (layoutBusy.current > 0 || !movesKey || savedMoves.current === movesKey) return
    savedMoves.current = movesKey
    void (async () => {
      try {
        // 인계 건 배치 (팀장님 2026-11-30): 새로 들어온 작업이 라벨 규칙에 맞으면 그 라벨 맨 아래로.
        const placed = placeNewJobs()
        if (placed) await saveSlots(placed, freeRows, true)
        else for (const m of layout.moves) await patchPmRow({ staffId: ownerId, jobId: m.jobId, ordNo: m.pos })
        void qc.invalidateQueries({ queryKey: sheetKey })
      } catch {
        // 화면 자리는 이미 맞다 — 다시 시도하지 않는다(볼 권한만 있는 시트 등). 자리가 또 바뀌면 그때 저장한다.
      }
    })()
  })

  /*
   * 라벨에는 늘 완전히 빈 행이 하나 (팀장님 2026-12-17, 내 PM 시트만) — 없는 라벨(옛 라벨·빈 행에 글을 적은 라벨)은
   * 끝 띠 바로 위에 빈 행을 하나 넣는다. 실행취소에는 올리지 않는다(저절로 맞추는 일이라).
   */
  const blankNeeded = mode === 'pm' && !ownerId ? spansNeedingBlank(spans, freeRows) : []
  const blankKey = blankNeeded.map((sp) => sp.id).join(',')
  const blankTried = useRef('')
  useEffect(() => {
    if (!blankKey) {
      blankTried.current = ''
      return
    }
    // 자리 저장 중·새 인계 자리 저장 전에는 쉰다 — 저장이 끝나 다시 읽은 뒤에 남는 것만.
    if (layoutBusy.current > 0 || movesKey || blankTried.current === blankKey) return
    blankTried.current = blankKey
    void (async () => {
      try {
        const base = withBlankItems(slotsOf(layout.posOf, freeRows), blankNeeded)
        const next = layoutWith(base.order, freeRows, base.added)
        await saveLayout(next.jobPos, next.freeRows, labels)
        refresh()
      } catch {
        // 볼 권한만 있는 시트 등 — 다시 시도하지 않는다 (라벨이 또 바뀌면 그때).
      }
    })()
  })

  /** 바뀐 칸 확인 (`keys` 가 없으면 그 행들의 모든 칸). 남은 칸이 없으면 기다리는 재인계도 확인된다. */
  const confirmChanges = async (jobIds: string[], keys?: string[]) => {
    try {
      const r = await confirmPmSeen(ownerId, jobIds, keys)
      setConfirmAt(null)
      refresh()
      void qc.invalidateQueries({ queryKey: ['workspace', 'pm'] })
      if (r.rehandoversConfirmed > 0) onNotice(`재인계 ${String(r.rehandoversConfirmed)}건도 확인했습니다.`)
    } catch (err) {
      onError(messageOf(err))
    }
  }

  /* ----------------------------------------------------------------------- */
  /* Writing values                                                          */
  /* ----------------------------------------------------------------------- */

  const columnOf = (key: string) => columns.find((c) => c.key === key) ?? null

  /** 고칠 수 없는 열에 덧붙인 글 (저장 중이면 그 값). */
  const extraOf = (jobId: string, key: string): string =>
    overrides.get(cellKey(jobId, appendKey(key))) ?? cells.get(cellKey(jobId, key))?.value ?? ''

  const currentRaw = (row: PmSheetRow, column: SheetColumn): string =>
    cellValue(row, column, { columns, cells, merged: [], inGroup: false, rowNo: 0, overrides, names }, null).raw

  /** 사람이 적은 글자를 저장할 값으로. 실패면 이유. */
  const normalize = (column: SheetColumn, text: string): { ok: true; value: string } | { ok: false; reason: string } => {
    const kind = column.spec.kind
    if (kind === 'date') return parseSheetDate(text, true)
    if (kind === 'hour') return parseHour(text)
    if (kind === 'number') {
      const t = text.replace(/,/g, '').trim()
      if (t === '') return { ok: true, value: '' }
      return asNumber(t) === null && !/^0(\.\d+)?$/.test(t)
        ? { ok: false, reason: `'${text}' 는 숫자가 아닙니다.` }
        : { ok: true, value: t }
    }
    if (column.spec.source === 'custom') {
      const t = text.trim()
      if (isFormula(t)) return { ok: true, value: t }
      // 구분자가 있는 날짜(11/13, 11.13, 2026-11-13, 11/13(금))만 날짜로 — 1113 은 숫자일 수 있다.
      if (/[-./]/.test(t) && /^\d/.test(t)) {
        const d = parseSheetDate(t, false)
        if (d.ok && d.value) return d
      }
      return { ok: true, value: t }
    }
    if (column.key === 'pmState' && text && !stateDefs.some((d) => d.name === text)) {
      return { ok: false, reason: `'${text}' 는 진행 상태 목록에 없습니다.` }
    }
    return { ok: true, value: text.trim() }
  }

  /** 저장된 값 `value` 를 서버에 쓴다. 실패하면 throw. */
  const writeValue = async (row: PmSheetRow, column: SheetColumn, value: string, tid?: string | null, restore?: Record<string, string>) => {
    const key = column.key
    const src = column.spec.source
    if (src === 'custom') {
      await writePmCells(ownerId, [{ jobId: row.jobId, colKey: key, value: value || null }])
    } else if (src === 'row') {
      if (key === 'pmState') {
        const r = await patchPmRow({ staffId: ownerId, jobId: row.jobId, pmState: value || null })
        if (r.prjState) onNotice(`프로젝트 ${row.prjCode} 진행상태가 '${r.prjState}' 로 바뀌었습니다.`)
      } else if (ROW_FIELD_KEYS.has(key)) {
        await patchPmRow({ staffId: ownerId, jobId: row.jobId, fields: { [key]: value } })
      }
    } else if (src === 'job') {
      if (key === 'salesVolume' || key === 'salesPrice' || key === 'salesDis') {
        // 영업 시트 금액 (팀장님 2026-12-04) — 작업 창과 같은 계산으로 합계·원화·세액까지 (외화·부가세 포함 단가·비언어는 작업 창에서).
        const job = await fetchJob(row.jobId)
        const patch = sheetMoneyPatch(job, isLinguistic(job.jobType), key as SheetMoneyKey, value)
        if ('error' in patch) throw new Error(patch.error)
        await updateJob.mutateAsync({ id: row.jobId, input: patch })
        return
      }
      if (key === 'jobState') {
        await updateJob.mutateAsync({ id: row.jobId, input: { jobState: value || null } })
        return
      }
      const input = key === 'jobEday' ? { jobEday: value || null } : key === 'jobSday' ? { jobSday: value || null } : { jobEdayTime: value || null }
      await updateJob.mutateAsync({ id: row.jobId, input })
    } else if (src === 'project') {
      // 영업 업무 워크시트 (팀장님 2026-12-03) — 프로젝트 값. 같은 프로젝트의 행이 함께 바뀐다.
      if (key === 'prjPmName') {
        // 운영PM = 프로젝트 총괄PM (팀장님 2026-12-04). 바꾸면 새 PM 이 인계 확인(수락)을 한다 — 프로젝트 창과 같다.
        const name = value.trim()
        if (!name) throw new Error('운영PM 은 비울 수 없습니다. 바꿀 PM 을 고르세요.')
        const staff = (pmStaff.data?.items ?? []).find((p) => (p.name || p.mgrId) === name)
        if (!staff) throw new Error(`'${name}' 님은 PM 목록에 없습니다.`)
        await saveProject.mutateAsync({ id: row.projectId, input: { prjPmId: staff.id } })
        onNotice(`프로젝트 ${row.prjCode} 운영PM 을 ${name} 님으로 바꿨습니다. ${name} 님이 인계 확인(수락)을 하게 됩니다.`)
      } else if (key === 'prjName') {
        if (!value.trim()) throw new Error('프로젝트명은 비울 수 없습니다.')
        await saveProject.mutateAsync({ id: row.projectId, input: { prjName: value } })
      } else if (key === 'salesCusMgr') {
        await saveProject.mutateAsync({ id: row.projectId, input: { cusMgrName: value || null } })
      } else {
        throw new Error('이 칸은 고칠 수 없습니다.')
      }
    } else if (src === 'tr' || src === 'rv') {
      /*
       * PO 가 있으면 분량·도착일·시간은 그 PO 에 바로 쓴다(예전과 같다). 그 밖 — PO 가 없을 때의 모든 칸,
       * PO 가 있어도 이름(다른 사람으로 바꾸면 [변경])·PO 칸 — 은 시트 값으로 둔다 (팀장님 2026-11-26).
       * 시트 값은 적을 때의 PO 에 묶인다(`trFor`): PO 가 생기거나 바뀌면 PO 값이 다시 보인다.
       */
      const po = poOfGroup(row, src)
      const poField = key.endsWith('Volume') ? 'poVolume' : key.endsWith('Eday') ? 'poEday' : key.endsWith('Time') ? 'poEdayTime' : null
      if (po && poField && !(restore && (restore[key] ?? '') !== '' && (restore[`${src}For`] ?? '') === po.poId)) {
        await updatePo.mutateAsync({ id: po.poId, input: { [poField]: value || null } })
      } else if (restore) {
        // 실행취소: 묶음의 시트 값을 수정 전 그대로.
        await patchPmRow({ staffId: ownerId, jobId: row.jobId, fields: restore })
      } else {
        const bind = po?.poId ?? ''
        const fields: Record<string, string> = { [key]: value, [`${src}For`]: bind }
        if (column.spec.kind === 'picker') fields[`${src}Tid`] = tid ?? ''
        if ((row.fields[`${src}For`] ?? '') !== bind) for (const k of PO_GROUP_KEYS[src]) if (!(k in fields)) fields[k] = ''
        await patchPmRow({ staffId: ownerId, jobId: row.jobId, fields })
      }
    } else {
      throw new Error('이 칸은 고칠 수 없습니다.')
    }
  }

  /** 실행취소·재실행 — 최신 행·함수로 다시 쓴다(같은지 비교하지 않음). */
  const replay = async (items: { jobId: string; colKey: string; text: string; tid?: string | null; restore?: Record<string, string> }[]) => {
    const cur = latest.current
    if (!cur) return
    const list = items.flatMap((it) => {
      const row = cur.rowById.get(it.jobId)
      const column = cur.columnOf(it.colKey)
      return row && column ? [{ row, column, text: it.text, tid: it.tid, restore: it.restore }] : []
    })
    if (list.length > 0) await cur.applyValues(list, false, true)
  }

  /*
   * 저장 중인 수정 — 실행취소 기록은 모든 칸이 저장된 뒤에 쌓이므로, 저장 중에 누른 Ctrl+Z 는 끝나기를
   * 기다린다 (팀장님 2026-12-29: 끌어 채운 뒤 실행취소가 안 먹었다).
   */
  const applying = useRef<Promise<unknown>>(Promise.resolve())
  const applyValues = (
    changes: { row: PmSheetRow; column: SheetColumn; text: string; tid?: string | null; restore?: Record<string, string> }[],
    record = true,
    force = false,
  ) => {
    const run = applyNow(changes, record, force)
    // 실행취소·재실행(record=false)은 기다리지 않는다 — 자기 자신을 기다리게 된다.
    if (record) applying.current = Promise.allSettled([applying.current, run])
    return run
  }

  /**
   * 여러 칸을 한 번에 (붙여넣기·지우기·채우기도 여기로). 한 번의 실행취소로 되돌아간다.
   * 가제 열은 한 요청으로 묶고, 나머지는 칸마다 보낸다.
   */
  const applyNow = async (
    changes: { row: PmSheetRow; column: SheetColumn; text: string; tid?: string | null; restore?: Record<string, string> }[],
    record: boolean,
    force: boolean,
  ): Promise<{ jobId: string; colKey: string; before: string; after: string }[]> => {
    type Done = { row: PmSheetRow; column: SheetColumn; before: string; after: string; tid?: string | null; beforeFields?: Record<string, string> }
    const done: Done[] = []
    const customBatch: PmCellWrite[] = []
    const customDone: typeof done = []
    const errors: string[] = []

    // 여러 칸을 끌어 채우면 저장은 한 칸씩이라, 화면은 먼저 전부 바꿔 둔다 (팀장님 2026-12-29).
    if (changes.length > 1) {
      for (const { row, column, text } of changes) {
        if (APPEND_KEYS.has(column.key) || column.spec.kind === 'picker') continue
        const next = normalize(column, text)
        if (next.ok) put(row.jobId, column.key, next.value)
      }
    }

    for (const { row, column, text, tid: givenTid, restore } of changes) {
      let tid = givenTid
      if (APPEND_KEYS.has(column.key)) {
        // 고칠 수 없는 열의 덧붙임 — 시트 칸 값으로만 (프로젝트에는 쓰지 않는다).
        const value = text.trim()
        const before = extraOf(row.jobId, column.key)
        if (!force && before === value) continue
        put(row.jobId, appendKey(column.key), value)
        customBatch.push({ jobId: row.jobId, colKey: column.key, value: value || null })
        customDone.push({ row, column, before, after: value })
        continue
      }
      const parsed = normalize(column, text)
      if (!parsed.ok) {
        errors.push(parsed.reason)
        continue
      }
      const before = currentRaw(row, column)
      // 번역가 칸은 id 가 아직 없으면 같은 이름을 다시 쳐도 잇는다.
      const unlinked =
        column.spec.kind === 'picker' && !!parsed.value.trim() &&
        !sheetOverride(row, `${column.spec.source === 'rv' ? 'rv' : 'tr'}Tid`) && !(column.spec.source === 'rv' ? row.rv : row.tr)?.translatorId
      if (!force && before === parsed.value && !(column.spec.kind === 'picker' && tid) && !unlinked) continue
      // 번역가·감수자 묶음의 시트 값은 묶음 전체(이름·id·PO 묶임)를 그대로 되돌려야 한다 — 이름만 되돌리면
      // 고른 번역가 id 가 남거나 PO 이름이 시트 값으로 굳는다.
      const src = column.spec.source
      const beforeFields =
        src === 'tr' || src === 'rv'
          ? Object.fromEntries([...PO_GROUP_KEYS[src], `${src}For`].map((k) => [k, row.fields[k] ?? '']))
          : undefined
      put(row.jobId, column.key, parsed.value)
      if (column.spec.source === 'custom') {
        customBatch.push({ jobId: row.jobId, colKey: column.key, value: parsed.value || null })
        customDone.push({ row, column, before, after: parsed.value })
        continue
      }
      if (column.spec.kind === 'picker' && !tid && !restore && parsed.value.trim()) {
        const ids = await qc.fetchQuery(translatorNameQuery(parsed.value)).catch(() => null)
        if (ids?.length === 1) tid = ids[0]
        else if (!force && before === parsed.value) continue
      }
      try {
        await writeValue(row, column, parsed.value, tid, restore)
        done.push({ row, column, before, after: parsed.value, tid, beforeFields })
      } catch (err) {
        drop(row.jobId, column.key)
        errors.push(messageOf(err))
      }
    }
    if (customBatch.length > 0) {
      try {
        await writePmCells(ownerId, customBatch)
        done.push(...customDone)
      } catch (err) {
        for (const c of customBatch) drop(c.jobId, APPEND_KEYS.has(c.colKey) ? appendKey(c.colKey) : c.colKey)
        errors.push(messageOf(err))
      }
    }
    if (done.length > 0) {
      refresh()
      if (record) {
        pushHistory({
          label: done.length === 1 ? `${done[0]!.column.label} 수정` : `칸 ${String(done.length)}개 수정`,
          undo: () => replay(done.map((d) => ({ jobId: d.row.jobId, colKey: d.column.key, text: d.before, restore: d.beforeFields }))),
          redo: () => replay(done.map((d) => ({ jobId: d.row.jobId, colKey: d.column.key, text: d.after, tid: d.tid }))),
        })
      }
    }
    if (errors.length > 0) onError([...new Set(errors)].join(' / '))
    return done.map((d) => ({ jobId: d.row.jobId, colKey: d.column.key, before: d.before, after: d.after }))
  }

  /* ----------------------------------------------------------------------- */
  /* 번역가 칸 [발행]·[보기]·[변경] (팀장님 2026-11-26)                          */
  /* ----------------------------------------------------------------------- */

  /**
   * 시트 위에 PO 창을 띄운다(프로젝트 화면으로 넘어가지 않는다, 2026-11-26). 발행 = 새 PO(이 행의 값을 미리 채움), 보기 = 그 PO,
   * 변경 = 그 PO 의 수정 창에 바꿔 적은 사람을 넣어서. 발행·변경이 저장되면 T·PO 칸·번역가 칸은 PO 를 따라간다.
   */
  /** PRCODE 로 프로젝트를 찾아 연다 — 직접 입력한 행용. 코드가 정확히 같은 프로젝트만. */
  const openProjectByCode = async (code: string) => {
    try {
      const page = await fetchProjects({ q: code, limit: 20 })
      const hit = page.items.find((p) => p.prjCode.trim().toLowerCase() === code.toLowerCase())
      if (hit) void navigate(`/projects/${encodeURIComponent(hit.id)}`)
      else onError(`PRCODE '${code}' 인 프로젝트를 찾지 못했습니다.`)
    } catch (err) {
      onError(messageOf(err))
    }
  }

  /** 경로 칸의 복사 단추 (팀장님 2026-11-26). */
  const copyText = (text: string) => {
    void navigator.clipboard.writeText(text).then(
      () => onNotice('경로를 복사했습니다. 탐색기 주소창에 붙여 넣으세요.'),
      () => onError('복사하지 못했습니다. 칸을 고르고 Ctrl+C 를 눌러 주세요.'),
    )
  }

  /**
   * 진행 상태 ‹ › — 목록 순서대로 이전·다음 상태 (팀장님 2026-11-26). 별도 관리 두 상태는 건너뛰고,
   * 끝에서 › 는 처음(인계 수령)으로, 처음에서 ‹ 는 끝으로. 실행취소는 보통 값 수정과 같다.
   */
  /** ‹ › 로 넘길 다음 진행 상태 — 별도 관리 프로젝트 두 항목은 빼고, 끝에서는 처음으로. */
  const nextState = (current: string, dir: 1 | -1): string | null => {
    const order = stateDefs.filter((d) => !d.hidden && !d.name.startsWith('별도 관리')).map((d) => d.name)
    if (order.length === 0) return null
    const at = order.indexOf(current)
    return order[at < 0 ? (dir === 1 ? 0 : order.length - 1) : (at + dir + order.length) % order.length]!
  }
  const cycleState = (row: PmSheetRow, dir: 1 | -1) => {
    const column = columnOf('pmState')
    if (!column) return
    const next = nextState(currentRaw(row, column), dir)
    if (next) void applyValues([{ row, column, text: next }])
  }
  /** 직접 입력한 행의 진행 상태 — 같은 ‹ › (팀장님 2026-11-30). 실행취소는 writeFree 가 기록한다. */
  const freeState = (pos: number): string => freeRows.find((f) => f.pos === pos)?.values.pmState ?? ''
  const cycleFreeState = (pos: number, dir: 1 | -1) => {
    const next = nextState(freeState(pos), dir)
    if (next) writeFree([{ pos, colKey: 'pmState', text: next }])
  }

  /** 번역가·감수자 칸 우클릭 "의뢰메일 보내기" — 그 PO 가 골라진 PO 선택창 (팀장님 2026-12-01). */
  const [sheetMail, setSheetMail] = useState<{ poId: string; projectId: string } | null>(null)
  /** 번역가·감수자 칸 우클릭 [품의 기안] (팀장님 2026-12-14) — 그 칸의 PO 로 품의서(1431). */
  const [sheetApproval, setSheetApproval] = useState<string | null>(null)
  /** 우클릭한 칸이 PO 가 발행된 번역가·감수자 칸이면 그 PO. */
  const menuPo = (m: { key: string; jobId: string | null }): { poId: string; projectId: string } | null => {
    if (!m.jobId) return null
    const row = rowById.get(m.jobId)
    const column = columnOf(m.key)
    if (!row || !column || column.spec.kind !== 'picker') return null
    const po = poOfGroup(row, column.spec.source === 'rv' ? 'rv' : 'tr')
    return po ? { poId: po.poId, projectId: row.projectId } : null
  }
  /** 정산 칸의 선결제 코드를 눌러 띄운 장부 (팀장님 2026-12-03). */
  const [ledgerOf, setLedgerOf] = useState<string | null>(null)
  /** 정산 칸을 누르면 그 프로젝트의 수정 창을 [청구·정산] 탭으로 (팀장님 2026-12-04). */
  const [billingOf, setBillingOf] = useState<string | null>(null)
  const [requestOf, setRequestOf] = useState<{ projectId: string; prjCode: string | null } | null>(null)
  /** 운영PM 칸 목록 — 총괄PM 이 될 수 있는 사람 (프로젝트 창의 PM 고르기와 같은 목록). */
  const pmStaff = useAssignableStaff(ASSIGNABLE_ATTRIBUTES[1])
  const pmChoices = (pmStaff.data?.items ?? []).map((p) => p.name || p.mgrId)
  const [sheetPo, setSheetPo] = useState<{
    action: PoAction
    projectId: string
    free?: { pos: number; group: PoGroup }
    /** [보기] 에서 같은 칸의 다른 PO 도 골라 볼 수 있게 (팀장님 2026-12-03). */
    siblingsOf?: { jobId: string; group: PoGroup }
  } | null>(null)
  /** 새 PO 창 — 시트에 보이는 값(번역가·분량·마감일·시간)과 작업 정보를 채운 채로. [발행] 과 [PO 추가 발행] 이 같이 쓴다. */
  const newPoAction = (row: PmSheetRow, group: PoGroup): PoAction => {
    const val = (k: string) => fixedRaw(row, k, { merged: [], inGroup: false, rowNo: 0, names }).trim()
    const name = val(group === 'tr' ? 'translator' : 'reviewer')
    const po = poOfGroup(row, group)
    const tid = sheetOverride(row, `${group}Tid`) ?? (po && name === (po.tranName ?? '').trim() ? po.translatorId : null)
    return {
      mode: 'new',
      jobId: row.jobId,
      jobTitle: row.jobName || row.jobCode,
      draft: {
        translatorId: tid,
        translatorName: name || null,
        poWorkCode: group === 'tr' ? WORK_CODE_TRANSLATION : WORK_CODE_REVIEW,
        poType: row.jobType,
        poSlang: row.slang,
        poElang: row.elang,
        poVolume: val(`${group}Volume`).replace(/,/g, '') || null,
        poEday: val(`${group}Eday`) || null,
        poEdayTime: val(`${group}Time`) || null,
      },
    }
  }
  const openPoFor = (row: PmSheetRow, group: PoGroup) => {
    const action = personAction(row, group)
    const po = poOfGroup(row, group)
    const val = (k: string) => fixedRaw(row, k, { merged: [], inGroup: false, rowNo: 0, names }).trim()
    const name = val(group === 'tr' ? 'translator' : 'reviewer')
    const tid = sheetOverride(row, `${group}Tid`) ?? null
    let poAction: PoAction
    if (action === 'issue' || !po) {
      poAction = newPoAction(row, group)
    } else if (action === 'change') {
      poAction = { mode: 'edit', poId: po.poId, draft: { translatorId: tid, translatorName: name } }
    } else {
      poAction = { mode: 'edit', poId: po.poId }
    }
    setSheetPo({ action: poAction, projectId: row.projectId, siblingsOf: { jobId: row.jobId, group } })
  }
  /* 타 발행 처리 (팀장님 2026-12-18) — 다른 행에서 이 칸 몫의 PO 까지 발행했을 때 [발행] 대신 [타 발행] 으로 표시. 행 값(fields)에 저장, PO 가 생기면 표시는 숨는다. */
  const isOtherIssued = (row: PmSheetRow, group: PoGroup): boolean =>
    row.fields?.[`${group}Other`] === '1' && !poOfGroup(row, group)
  /** 우클릭한 칸이 고른 범위 안이면 그 범위들의 번역가·감수자 칸 모두, 아니면 그 칸 하나. */
  const otherTargets = (m: { key: string; jobId: string | null }) => {
    const out = new Map<string, { row: PmSheetRow; group: PoGroup }>()
    if (!m.jobId) return []
    const add = (jobId: string, key: string) => {
      const row = rowById.get(jobId)
      const column = columnOf(key)
      if (row && column && column.spec.kind === 'picker') out.set(`${jobId}|${key}`, { row, group: column.spec.source === 'rv' ? 'rv' : 'tr' })
    }
    const inside = selection.ranges.some(
      (r) => r.rows.some((x) => String(x.rowId) === m.jobId) && r.columns.some((c) => String(c.columnId) === m.key),
    )
    if (inside) {
      for (const r of selection.ranges) for (const x of r.rows) for (const c of r.columns) add(String(x.rowId), String(c.columnId))
    } else add(m.jobId, m.key)
    return [...out.values()]
  }
  /** [타 발행 처리] / [타 발행 해제] — PO 없는 칸만 처리, 실행취소 됨. */
  const setOtherIssued = async (targets: { row: PmSheetRow; group: PoGroup }[], on: boolean) => {
    const list = targets.filter((t) => (on ? !poOfGroup(t.row, t.group) && !isOtherIssued(t.row, t.group) : t.row.fields?.[`${t.group}Other`] === '1'))
    if (list.length === 0) return
    // 처리할 때는 PO 칸에 적어 둔 글자도 비워 '-' 가 보이게 하고, 실행취소하면 그 글자를 되살린다 (팀장님 2026-12-29).
    const write = async (flagged: boolean, keepTyped: boolean) => {
      for (const t of list) {
        const po = `${t.group}Po`
        const fields: Record<string, string> = { [`${t.group}Other`]: flagged ? '1' : '' }
        if (on) fields[po] = keepTyped ? (t.row.fields?.[po] ?? '') : ''
        await patchPmRow({ staffId: ownerId, jobId: t.row.jobId, fields })
      }
      refresh()
    }
    try {
      await write(on, false)
      pushHistory({
        label: on ? '타 발행 처리' : '타 발행 해제',
        undo: () => write(!on, true),
        redo: () => write(on, false),
      })
      onNotice(`${String(list.length)}칸을 ${on ? '타 발행 처리' : '타 발행 해제'}했습니다.`)
    } catch (err) {
      onError(messageOf(err))
    }
  }
  /** 우클릭 [PO 추가 발행] — PO 가 이미 있는 번역가·감수자 칸에 PO 를 하나 더 (팀장님 2026-12-03). */
  const menuAddPo = (m: { key: string; jobId: string | null }): (() => void) | null => {
    if (!m.jobId) return null
    const row = rowById.get(m.jobId)
    const column = columnOf(m.key)
    if (!row || !column || column.spec.kind !== 'picker') return null
    const group: PoGroup = column.spec.source === 'rv' ? 'rv' : 'tr'
    if (!poOfGroup(row, group)) return null
    return () => setSheetPo({ action: newPoAction(row, group), projectId: row.projectId })
  }

  /** 업무 칸 목록에서 고른 작업 종류 — 프로젝트의 작업(통합 행이면 합쳐진 작업까지)에도 반영. 직접 입력한 글자는 지운다. */
  const pickTask = async (row: PmSheetRow, code: string) => {
    const targets = [row, ...sheet.rows.filter((x) => x.mergedInto === row.jobId)]
    const before = targets.map((r) => ({ id: r.jobId, workCode: r.workCode ?? null }))
    const beforeTask = row.fields.task ?? ''
    const write = async (codes: { id: string; workCode: string | null }[], task: string | null) => {
      for (const c of codes) await updateJob.mutateAsync({ id: c.id, input: { workCode: c.workCode } })
      if (task !== null) await patchPmRow({ staffId: ownerId, jobId: row.jobId, fields: { task } })
      refresh()
    }
    try {
      const after = targets.map((r) => ({ id: r.jobId, workCode: code }))
      await write(after, beforeTask ? '' : null)
      // 업무 목록으로 고른 것도 실행취소 (2026-11-26).
      pushHistory({
        label: '업무 수정',
        undo: () => write(before, beforeTask ? beforeTask : null),
        redo: () => write(after, beforeTask ? '' : null),
      })
    } catch (err) {
      onError(messageOf(err))
    }
  }

  /* ----------------------------------------------------------------------- */
  /* 아카이빙 — 납품 완료 행을 '완료 업무' 시트로 (팀장님 2026-11-26, db/016)      */
  /* ----------------------------------------------------------------------- */

  const DONE_STATE = '납품 완료'
  /*
   * 별도관리 프로젝트(라벨) — 묶음 전체가 함께 넘어간다 (팀장님 2026-12-01).
   *   * 라벨에 속한 행(시작·소속·끝)은 낱개로는 아카이빙하지 않는다 — 소속 행이 '납품 완료' 여도 남는다.
   *   * 시작 행 상태가 '완료' 인 라벨은 시작 행부터 끝 행까지 통째로 옮긴다(끝 띠는 자리만 지운다).
   *   * 완료 업무의 월 배치는 시작 행의 인계일 — 묶음의 모든 행에 그 인계일을 정렬 기준으로 준다.
   *     같은 인계일이면 보관 순서(id)로 놓이므로 묶음 순서가 그대로 이어진다.
   */
  const labelArchiveStyle = (color: string): PmStyle => ({ bg: color, fg: textOn(color), bold: true })
  const inLabel = new Set(spans.flatMap((sp) => [sp.start, ...sp.members, sp.end]))
  const archiveSpans = spans.filter((sp) => labelStateOf.get(sp.id)?.shown === '완료')
  /*
   * 영업 업무 워크시트 아카이빙 (팀장님 2026-12-15 — 2026-12-03 범위 창 대신):
   *   [아카이빙] = 아래 둘을 모두 갖춘 행 — 진행 상태(D, 작업 진행상태)가 '완료' 이고, 프로젝트 청구상태가
   *   '전체 청구 요청' · '일부 발행' · '전체 발행'. 임의 입력 행은 D 칸 글이 '완료' 이고 적은 PRCODE 프로젝트의 청구상태로 본다.
   *   행 우클릭 '선택 행 아카이빙' = 고른 행을 조건 없이 (archiveAsk 'picked').
   * 별도관리 묶음은 PM 시트와 같이 묶음 상태가 '완료' 면 통째로 ([아카이빙] 때만).
   */
  const salesReady = (jobState: string | null | undefined, billState: string | null | undefined) =>
    (jobState ?? '').trim() === '완료' && SALES_ARCHIVE_BILL.has(billState ?? '')
  const pickedMode = archiveAsk === 'picked'
  // 행 우클릭 '선택 행 아카이빙' 은 업무 시트에도 (팀장님 2026-12-15) — 고른 행을 조건 없이.
  const archiveHeads = pickedMode
    ? topJobs.filter((r) => !inLabel.has(r.jobId) && archivePicked.includes(r.jobId))
    : mode === 'sales'
      ? topJobs.filter((r) => !inLabel.has(r.jobId) && salesReady(r.jobState, r.billState))
      : topJobs.filter((r) => (r.pmState ?? '') === DONE_STATE && !inLabel.has(r.jobId))
  const archiveFrees =
    mode === 'sales' || pickedMode
      ? freeRows.filter((f) => {
          const id = freeRowId(f.pos)
          if (inLabel.has(id)) return false
          return pickedMode ? archivePicked.includes(id) : salesReady(f.values.jobState, freeProjectOf(f)?.billState)
        })
      : freeRows.filter((f) => (f.values.pmState ?? '').trim() === DONE_STATE && !inLabel.has(freeRowId(f.pos)))
  // 별도관리 프로젝트는 통째로 — '선택 행 아카이빙' 도 고른 행이 든 묶음 전체 (팀장님 2026-12-16).
  const archiveSpansNow = pickedMode ? spans.filter((sp) => [sp.start, ...sp.members, sp.end].some((s) => archivePicked.includes(s))) : archiveSpans
  const archiveGroupRows = archiveSpansNow.reduce((n, sp) => n + 1 + sp.members.length, 0)
  const archiveCount = archiveHeads.length + archiveFrees.length + archiveGroupRows

  const runArchive = async () => {
    // 숨긴 열까지 — 완료 업무 시트는 나의 업무와 같은 열 구성이다. 행ID 는 그 시트에서 다시 매긴다.
    const all = buildColumns({ ...(prefs.columns ?? {}), hidden: [] }, mode).filter((c) => c.key !== 'rowNo')
    const items: PmArchiveItem[] = []
    const alsoHide: string[] = []
    const groupJobs: string[] = []
    const groupSlots: string[] = []
    const jobItem = (row: PmSheetRow, handoverAt: string | null, rowStyle?: PmStyle): PmArchiveItem => {
      const merged = sheet.rows.filter((r) => r.mergedInto === row.jobId)
      alsoHide.push(...merged.map((m) => m.jobId))
      const ctx = { columns: all, cells: viewCells, merged, inGroup: false, rowNo: 0, overrides: viewOverrides, names }
      const out: Record<string, PmArchiveCell> = {}
      for (const column of all) {
        const base = cellValue(row, column, ctx, null).shown
        const add = APPEND_KEYS.has(column.key) ? extraOf(row.jobId, column.key) : ''
        const shown = add ? `${base} ${add}`.trim() : base
        const own = cells.get(cellKey(row.jobId, column.key))?.style
        const hasStyle = !!own && Object.keys(own).length > 0
        if (shown || hasStyle) out[column.key] = hasStyle ? { t: shown, s: own } : { t: shown }
      }
      return { jobId: row.jobId, handoverAt, cells: out, rowStyle: rowStyle ?? (row.rowStyle as PmStyle) }
    }
    const freeHandover = (f: PmFreeRow): string | null => {
      const h = (f.values.handoverAt ?? '').trim()
      return isYmd(h) ? `${h}T00:00:00+09:00` : null
    }
    const freeItem = (f: PmFreeRow, handoverAt: string | null, rowStyle?: PmStyle): PmArchiveItem | null => {
      const out: Record<string, PmArchiveCell> = {}
      // 완료 업무에는 수식이 아니라 계산한 값을 옮긴다.
      const values = viewFree.find((v) => v.pos === f.pos)?.values ?? f.values
      for (const column of all) {
        const raw = values[column.key] ?? ''
        if (raw.trim()) out[column.key] = { t: shownOf(column, raw, null) }
      }
      if (Object.keys(out).length === 0 && !rowStyle) return null
      return { jobId: null, handoverAt, cells: out, ...(rowStyle ? { rowStyle } : {}) }
    }
    for (const sp of archiveSpansNow) {
      // 정렬은 시작 행의 인계일 — 없으면 묶음에서 가장 이른 인계일.
      const handoverOf = (slot: string) => {
        const row = rowById.get(slot)
        const f = freeAt(slot)
        return row ? row.handoverAt : f ? freeHandover(f) : null
      }
      const when = handoverOf(sp.start) ?? sp.members.map(handoverOf).filter((d): d is string => !!d).sort()[0] ?? null
      const color = sp.label.color || GROUP_COLOR
      // 묶음 모양을 그대로 — 자리(시작·행)마다 표시를 남기고, 끝에는 끝 띠 한 줄.
      const marked = (item: PmArchiveItem, role: 'start' | 'row'): PmArchiveItem => ({ ...item, cells: { ...item.cells, [ARCHIVE_LABEL_KEY]: labelCell({ id: sp.id, role, color, ...(role === 'start' ? { label: sp.label } : {}) }) } })
      ;[sp.start, ...sp.members].forEach((slot, i) => {
        const style = i === 0 ? labelArchiveStyle(color) : undefined
        const role = i === 0 ? 'start' : 'row'
        const row = rowById.get(slot)
        if (row) {
          items.push(marked(jobItem(row, when, style), role))
          groupJobs.push(row.jobId)
          return
        }
        const f = freeAt(slot)
        const item = f ? freeItem(f, when, style) : null
        if (item) items.push(marked(item, role))
      })
      items.push({ jobId: null, handoverAt: when, cells: { [ARCHIVE_LABEL_KEY]: labelCell({ id: sp.id, role: 'end', color }) } })
      groupSlots.push(sp.start, ...sp.members, sp.end)
    }
    for (const row of archiveHeads) items.push(jobItem(row, row.handoverAt))
    for (const f of archiveFrees) {
      const item = freeItem(f, freeHandover(f))
      if (item) items.push(item)
    }
    if (items.length === 0) return
    // 옮긴 행이 있던 자리는 지운다 — 아래 행이 올라와 빈 줄이 남지 않게 (팀장님 2026-11-26).
    // 직접 만든 행도 이 자리 목록에서 빠지면서 개인 설정의 빈 줄 목록에서 지워진다.
    const before = slotsOf(layout.posOf, freeRows)
    const baseFree = freeRows
    const jobIds = [...groupJobs, ...archiveHeads.map((r) => r.jobId), ...alsoHide]
    const after = removeSlots(before, [...jobIds, ...groupSlots, ...archiveFrees.map((f) => freeRowId(f.pos))])
    const doArchive = async () => {
      const r = await archivePmRows(ownerId, items, alsoHide, mode)
      await saveSlots(after, baseFree, true)
      refresh()
      void qc.invalidateQueries({ queryKey: pmKeys.archive(ownerId ?? null, mode) })
      return r.ids
    }
    setArchiving(true)
    try {
      let made = await doArchive()
      onNotice(`${String(items.length)}행을 '완료 업무' 시트로 옮겼습니다${archiveSpansNow.length > 0 ? ` (별도관리 프로젝트 ${String(archiveSpansNow.length)}묶음 포함)` : ''}. (실행취소로 되돌릴 수 있습니다)`)
      setArchiveAsk(null)
      // 실행취소: 그때 만든 보관 행을 지우고, 작업 행을 다시 보이게 한 뒤 자리·빈 줄을 옮기기 전으로.
      pushHistory({
        label: '아카이빙',
        undo: async () => {
          await undoArchivePmRows(ownerId, made, jobIds)
          await saveSlots(before, baseFree, true)
          refresh()
          void qc.invalidateQueries({ queryKey: pmKeys.archive(ownerId ?? null, mode) })
        },
        redo: async () => {
          made = await doArchive()
        },
      })
    } catch (err) {
      onError(messageOf(err))
    } finally {
      setArchiving(false)
    }
  }

  /* ----------------------------------------------------------------------- */
  /* Styles                                                                  */
  /* ----------------------------------------------------------------------- */

  const scopeLabel =
    selection.cols.length > 0
      ? `열 ${String(selection.cols.length)}개`
      : selection.rows.length > 0
        ? `행 ${String(selection.rows.length)}개`
        : selection.cells.length > 0
          ? `칸 ${String(selection.cells.length)}개`
          : '선택 없음'

  /** null 인 속성은 지운다(물려받음). */
  const cleanStyle = (style: PmStyle): PmStyle => {
    const out: PmStyle = {}
    for (const [k, v] of Object.entries(style)) if (v !== null && v !== undefined) (out as Record<string, unknown>)[k] = v
    return out
  }

  /** 빈 줄 목록 저장 (개인 설정). 되돌리기는 최신 함수로(`latest`). */
  const writeFreeRows = async (rows: PmFreeRow[]) => {
    await savePref('view', { ...(prefs.view ?? {}), freeRows: rows })
  }
  /**
   * 꾸밈 칠하기 (팀장님 2026-12-03: 행마다 요청을 하나씩 차례로 보내고 그때마다 시트를 다시 읽어, 전체 선택 꾸밈이
   * 몇 초씩 걸리고 잘 안 먹는 것처럼 보였다). 이제 계획을 세워
   *   1) 화면(시트 캐시·개인 설정)을 먼저 바꾸고,
   *   2) 칸 한 요청 · 행 한 요청(rows/style) · 열·빈 줄 개인 설정을 동시에 보내고,
   *   3) 다 끝나면 시트를 한 번만 다시 읽는다. 실패하면 다시 읽어 서버 상태로 돌아간다.
   * 빈 줄은 칸 단위로 들고 있다가 그때의 최신 빈 줄 목록에 얹는다 — 되돌리기가 그 사이 바뀐 빈 줄을 덮지 않게.
   */
  type PaintPlan = {
    cells: { jobId: string; colKey: string; style: PmStyle }[]
    rows: { jobId: string; style: PmStyle }[]
    /** 바뀌는 열만 — 열 키 → 꾸밈. */
    cols: Record<string, PmStyle>
    free: { pos: number; colKey: string; style: PmStyle }[]
  }
  const emptyPlan = (): PaintPlan => ({ cells: [], rows: [], cols: {}, free: [] })
  const planSize = (p: PaintPlan) => p.cells.length + p.rows.length + Object.keys(p.cols).length + p.free.length

  /** 빈 줄 여러 칸의 꾸밈을 한 번에 바꾼다 (칸마다 목록을 통째로 복사하지 않게). */
  const withFreeStyles = (rows: readonly PmFreeRow[], items: PaintPlan['free']): PmFreeRow[] => {
    const byPos = new Map<number, PmFreeRow>()
    for (const r of rows) byPos.set(r.pos, r)
    const touched = new Map<number, Record<string, PmStyle>>()
    for (const it of items) {
      let st = touched.get(it.pos)
      if (!st) {
        st = { ...(byPos.get(it.pos)?.styles ?? {}) }
        touched.set(it.pos, st)
      }
      const clean = cleanStyle(it.style)
      if (Object.keys(clean).length === 0) delete st[it.colKey]
      else st[it.colKey] = clean
    }
    for (const [pos, styles] of touched) {
      const next: PmFreeRow = { ...(byPos.get(pos) ?? { pos, values: {} }) }
      if (Object.keys(styles).length > 0) next.styles = styles
      else delete next.styles
      byPos.set(pos, next)
    }
    return liveFreeRows([...byPos.values()])
  }

  const commitPaint = async (plan: PaintPlan) => {
    if (planSize(plan) === 0) return
    const key = sheetKey
    const basePrefs = latest.current?.prefs ?? prefs
    const colKeys = Object.keys(plan.cols)
    const nextPrefs: PmPrefs = { ...basePrefs }
    if (colKeys.length > 0) {
      const styles = { ...(basePrefs.columns?.styles ?? {}) }
      for (const k of colKeys) {
        const clean = cleanStyle(plan.cols[k] ?? {})
        if (Object.keys(clean).length === 0) delete styles[k]
        else styles[k] = clean
      }
      nextPrefs.columns = { ...(basePrefs.columns ?? {}), styles }
    }
    if (plan.free.length > 0) {
      nextPrefs.view = { ...(basePrefs.view ?? {}), freeRows: withFreeStyles(liveFreeRows(basePrefs.view?.freeRows), plan.free) }
    }
    // 1) 화면 먼저 — 늦게 오는 예전 읽기가 덮지 않게 진행 중인 읽기는 멈춘다.
    await qc.cancelQueries({ queryKey: key })
    const rowStyles = new Map(plan.rows.map((r) => [r.jobId, cleanStyle(r.style)]))
    const cellStyles = new Map(plan.cells.map((c) => [cellKey(c.jobId, c.colKey), c]))
    qc.setQueryData<PmSheetView>(key, (old) => {
      if (!old) return old
      const seen = new Set<string>()
      const cellsNext = old.cells.map((c) => {
        const k = cellKey(c.jobId, c.colKey)
        const p = cellStyles.get(k)
        if (!p) return c
        seen.add(k)
        return { ...c, style: cleanStyle(p.style) }
      })
      for (const [k, p] of cellStyles) {
        if (!seen.has(k)) cellsNext.push({ jobId: p.jobId, colKey: p.colKey, value: null, style: cleanStyle(p.style), note: null })
      }
      return {
        ...old,
        rows: rowStyles.size > 0 ? old.rows.map((r) => (rowStyles.has(r.jobId) ? { ...r, rowStyle: rowStyles.get(r.jobId) ?? {} } : r)) : old.rows,
        cells: cellsNext,
        prefs: nextPrefs,
      }
    })
    setPrefs(nextPrefs)
    // 2) 저장은 한꺼번에, 동시에.
    try {
      const jobs: Promise<unknown>[] = []
      for (let i = 0; i < plan.cells.length; i += 2000) {
        jobs.push(writePmCells(ownerId, plan.cells.slice(i, i + 2000).map((c) => ({ jobId: c.jobId, colKey: c.colKey, style: cleanStyle(c.style) }))))
      }
      for (let i = 0; i < plan.rows.length; i += 2000) {
        jobs.push(writePmRowStyles(ownerId, plan.rows.slice(i, i + 2000).map((r) => ({ jobId: r.jobId, rowStyle: cleanStyle(r.style) }))))
      }
      if (colKeys.length > 0 && nextPrefs.columns) jobs.push(writePmPref(ownerId, prefKindFor(mode, 'columns'), nextPrefs.columns))
      if (plan.free.length > 0 && nextPrefs.view) jobs.push(writePmPref(ownerId, prefKindFor(mode, 'view'), nextPrefs.view))
      await Promise.all(jobs)
    } finally {
      // 3) 한 번만 다시 읽는다 (실패했으면 서버 상태로 돌아간다).
      await qc.invalidateQueries({ queryKey: key })
    }
  }

  /** 꾸밈 속성 이름들 — 전체 칠하기에서 칸·행·빈 줄에 따로 걸린 같은 속성을 지울 때. */
  const hasAny = (style: PmStyle | undefined, keys: readonly string[]) =>
    !!style && keys.some((k) => (style as Record<string, unknown>)[k] !== undefined && (style as Record<string, unknown>)[k] !== null)
  const without = (style: PmStyle, keys: readonly string[]): PmStyle => {
    const out = { ...style } as Record<string, unknown>
    for (const k of keys) delete out[k]
    return out as PmStyle
  }

  /**
   * 고른 범위의 칠하기 계획 — 바꿀 값(next)과 되돌릴 값(prev).
   * 시트 전체(모든 행·모든 열, 필터 없음)면 행마다 칠하지 않고 열 꾸밈으로 한 번에 칠한다 (팀장님 2026-12-03 승인):
   * 그 속성이 칸·행·빈 줄에 따로 걸려 있으면 지운다 — 엑셀에서 전체 선택 뒤 글자 크기를 바꾸면 모든 칸이 그 크기가 되듯.
   */
  const planPaint = (sel: typeof selection, patch: PmStyle, perCell?: (t: Target) => PmStyle): { next: PaintPlan; prev: PaintPlan } => {
    const next = emptyPlan()
    const prev = emptyPlan()
    const filtering = Object.values(filters).some((v) => (v?.length ?? 0) > 0)
    const whole = !perCell && !filtering && dataCount > 0 && sel.rows.length === dataCount
    if (whole) {
      const keys = Object.keys(patch)
      for (const c of columns) {
        const before = prefs.columns?.styles?.[c.key] ?? {}
        prev.cols[c.key] = before
        next.cols[c.key] = { ...before, ...patch }
      }
      for (const r of sheet.rows) {
        if (!hasAny(r.rowStyle as PmStyle, keys)) continue
        prev.rows.push({ jobId: r.jobId, style: (r.rowStyle as PmStyle) ?? {} })
        next.rows.push({ jobId: r.jobId, style: without(r.rowStyle as PmStyle, keys) })
      }
      for (const c of sheet.cells) {
        if (!hasAny(c.style, keys)) continue
        prev.cells.push({ jobId: c.jobId, colKey: c.colKey, style: c.style })
        next.cells.push({ jobId: c.jobId, colKey: c.colKey, style: without(c.style, keys) })
      }
      for (const f of freeRows) {
        for (const [colKey, st] of Object.entries(f.styles ?? {})) {
          if (!hasAny(st, keys)) continue
          prev.free.push({ pos: f.pos, colKey, style: st })
          next.free.push({ pos: f.pos, colKey, style: without(st, keys) })
        }
      }
      return { next, prev }
    }
    for (const c of sel.cells) {
      const before = cells.get(cellKey(c.jobId, c.colKey))?.style ?? {}
      prev.cells.push({ ...c, style: before })
      next.cells.push({ ...c, style: { ...before, ...patch, ...(perCell?.(c) ?? {}) } })
    }
    for (const jobId of sel.rows) {
      const before = (rowById.get(jobId)?.rowStyle as PmStyle | undefined) ?? {}
      prev.rows.push({ jobId, style: before })
      next.rows.push({ jobId, style: { ...before, ...patch } })
    }
    for (const k of sel.cols) {
      const before = prefs.columns?.styles?.[k] ?? {}
      prev.cols[k] = before
      next.cols[k] = { ...before, ...patch }
    }
    for (const t of sel.free) {
      const before = freeRows.find((f) => f.pos === t.pos)?.styles?.[t.colKey] ?? {}
      prev.free.push({ ...t, style: before })
      next.free.push({ ...t, style: { ...before, ...patch, ...(perCell?.({ jobId: freeRowId(t.pos), colKey: t.colKey }) ?? {}) } })
    }
    return { next, prev }
  }

  /** 고른 범위에 꾸밈을 칠한다. `perCell` 은 칸마다 다른 꾸밈(바깥 테두리). */
  const applyStyle = async (patch: PmStyle, label: string, perCell?: (t: Target) => PmStyle) => {
    if (selection.cells.length + selection.rows.length + selection.cols.length + selection.free.length === 0) {
      onError('먼저 칸·행·열을 골라 주세요.')
      return
    }
    const { next, prev } = planPaint(selection, patch, perCell)
    try {
      await commitPaint(next)
      pushHistory({ label, undo: () => commitPaint(prev), redo: () => commitPaint(next) })
    } catch (err) {
      onError(messageOf(err))
    }
  }

  /** 칸 자체의 꾸밈 — 빈 줄이면 빈 줄 꾸밈에서. */
  function ownStyleOf(rowId: string, colKey: string): PmStyle {
    if (isFreeRowId(rowId)) return freeRows.find((f) => f.pos === freePosOf(rowId))?.styles?.[colKey] ?? {}
    return cells.get(cellKey(rowId, colKey))?.style ?? {}
  }

  /** 지금 칸의 꾸밈(도구막대의 켜짐 표시용). 빈 줄 칸도 (팀장님 2026-11-30) — 굵게 등을 다시 눌러 끌 수 있게. */
  const focusStyle: PmStyle = cellAt && isFreeRowId(cellAt.rowId)
    ? mergeStyle(ownStyleOf(cellAt.rowId, cellAt.colKey), columnOf(cellAt.colKey)?.style)
    : focus
    ? mergeStyle(
        cells.get(cellKey(focus.jobId, focus.colKey))?.style,
        rowById.get(focus.jobId)?.rowStyle,
        columnOf(focus.colKey)?.style,
      )
    : {}

  const toggle = (prop: 'bold' | 'italic' | 'underline' | 'strike', label: string) =>
    void applyStyle({ [prop]: focusStyle[prop] ? null : true }, label)

  /* 테두리 아이콘 판 — 색과 굵기는 다음 칠하기에 쓴다 (화면에서만 기억). */
  const [borderColor, setBorderColor] = useState('#000000')
  const [borderWeight, setBorderWeight] = useState<'thin' | 'thick'>('thin')

  /**
   * 테두리 칠하기. 칸 범위면 각 칸이 범위의 어느 가장자리에 있는지로 변을 정한다(안쪽 · 바깥 · 한쪽).
   * 한쪽(왼·위·오른·아래)은 그 가장자리 칸에 변을 **더하고**, 다른 칸의 테두리는 그대로 둔다.
   * 행·열 전체를 골랐으면 가장자리를 따질 수 없어 모양대로 모든 칸에 같은 변을 준다.
   */
  const applyBorder = (kind: BorderKind) => {
    if (kind === 'clear') {
      void applyStyle({ border: null, borderSides: null, borderColor: null }, '테두리 지우기')
      return
    }
    const flat: Record<Exclude<BorderKind, 'clear'>, string> = {
      all: 'tblr', inner: 'tblr', hInner: 'tb', vInner: 'lr', outer: 'tblr', left: 'l', top: 't', right: 'r', bottom: 'b',
    }
    const pos = new Map<string, { t: boolean; b: boolean; l: boolean; r: boolean }>()
    for (const range of selection.ranges) {
      const rowIds = range.rows.map((r) => String(r.rowId)).filter((id) => rowById.has(id) || isFreeRowId(id))
      const colIds = range.columns.map((c) => String(c.columnId))
      rowIds.forEach((rid, ri) => {
        colIds.forEach((cid, ci) => {
          pos.set(cellKey(rid, cid), { t: ri === 0, b: ri === rowIds.length - 1, l: ci === 0, r: ci === colIds.length - 1 })
        })
      })
    }
    const label = { all: '모든 테두리', inner: '안쪽 테두리', hInner: '가로 안쪽 테두리', vInner: '세로 안쪽 테두리', outer: '바깥 테두리', left: '왼쪽 테두리', top: '위쪽 테두리', right: '오른쪽 테두리', bottom: '아래쪽 테두리' }[kind]
    const patch: PmStyle = { border: borderWeight, borderColor, borderSides: flat[kind] }
    void applyStyle(patch, label, (t) => {
      const p = pos.get(cellKey(t.jobId, t.colKey))
      if (!p) return {}
      const own = ownStyleOf(t.jobId, t.colKey)
      const pick = (sides: [boolean, string][]) => sides.filter(([on]) => on).map(([, s]) => s).join('')
      let sides: string
      if (kind === 'all') sides = 'tblr'
      else if (kind === 'inner') sides = pick([[!p.t, 't'], [!p.b, 'b'], [!p.l, 'l'], [!p.r, 'r']])
      else if (kind === 'hInner') sides = pick([[!p.t, 't'], [!p.b, 'b']])
      else if (kind === 'vInner') sides = pick([[!p.l, 'l'], [!p.r, 'r']])
      else if (kind === 'outer') sides = pick([[p.t, 't'], [p.b, 'b'], [p.l, 'l'], [p.r, 'r']])
      else {
        const edge = { left: p.l, top: p.t, right: p.r, bottom: p.b }[kind]
        const side = { left: 'l', top: 't', right: 'r', bottom: 'b' }[kind]
        // 가장자리가 아닌 칸은 원래 테두리 그대로.
        if (!edge) return { border: own.border ?? null, borderColor: own.borderColor ?? null, borderSides: own.borderSides ?? null }
        const merged = [...new Set(((own.borderSides ?? '') + side).split(''))].join('')
        return { borderSides: merged }
      }
      return { borderSides: sides || null, ...(sides ? {} : { border: null, borderColor: null }) }
    })
  }

  /* ----------------------------------------------------------------------- */
  /* 열 숨기기 · 추가 · 삭제 — 열 머리 우클릭 (팀장님 2026-11-25)              */
  /* ----------------------------------------------------------------------- */

  /** 우클릭한 열이 고른 열 안에 있으면 고른 열 모두, 아니면 그 열 하나. 화면 순서대로. */
  const menuCols = (key: string): string[] => {
    const picked = selection.cols.includes(key) ? selection.cols : [key]
    const order = columns.map((c) => c.key)
    return [...picked].sort((a, b) => order.indexOf(a) - order.indexOf(b))
  }
  const fullOrder = () => buildColumns({ ...(prefs.columns ?? {}), hidden: [] }, mode).map((c) => c.key)

  const hideColumns = async (keys: string[]) => {
    if (keys.length >= columns.length) {
      onError('모든 열을 숨길 수는 없습니다.')
      return
    }
    const pref = prefs.columns ?? {}
    const next = { ...pref, hidden: [...new Set([...(pref.hidden ?? []), ...keys])] }
    await savePref('columns', next)
    // 열 숨기기도 실행취소 (팀장님 2026-12-09). 되돌릴 때는 최신 savePref 로(`latest`).
    pushHistory({
      label: keys.length > 1 ? `열 ${String(keys.length)}개 숨기기` : '열 숨기기',
      undo: async () => latest.current?.savePref('columns', pref),
      redo: async () => latest.current?.savePref('columns', next),
    })
    onNotice(`열 ${String(keys.length)}개를 숨겼습니다. 다시 보려면 열 머리를 우클릭해 '숨긴 열 모두 보이기' 를 누르세요.`)
  }

  /**
   * 열 머리 메뉴의 '열 추가' 가 몇 개를 넣을지 — 구글 스프레드시트처럼 고른 열 수만큼 (팀장님 2026-11-30).
   * 열 머리로 고른 열이 있으면 그것, 아니면 우클릭한 칸을 품은 범위의 열들.
   */
  const addColsFor = (key: string, jobId: string | null): string[] => {
    if (selection.cols.includes(key)) return menuCols(key)
    const order = columns.map((c) => c.key)
    for (const range of selection.ranges) {
      const cols = range.columns.map((c) => String(c.columnId)).filter((k) => k !== RH)
      if (cols.length < 2 || !cols.includes(key)) continue
      if (jobId && !range.rows.some((row) => String(row.rowId) === jobId)) continue
      return [...cols].sort((a, b) => order.indexOf(a) - order.indexOf(b))
    }
    return [key]
  }

  const addColumnBeside = async (keys: string[], side: 'left' | 'right') => {
    const pref = prefs.columns ?? {}
    const custom = pref.custom ?? []
    const labels = new Set(buildColumns({ ...pref, hidden: [] }, mode).map((c) => c.label))
    const made: { id: string; label: string }[] = []
    for (let i = 0; i < keys.length; i += 1) {
      let n = 1
      while (labels.has(n === 1 ? '새 열' : `새 열 ${String(n)}`)) n += 1
      const label = n === 1 ? '새 열' : `새 열 ${String(n)}`
      labels.add(label)
      made.push({ id: newColumnId(i), label })
    }
    const order = fullOrder()
    const anchor = side === 'left' ? keys[0]! : keys[keys.length - 1]!
    const at = order.indexOf(anchor)
    order.splice(side === 'left' ? Math.max(0, at) : at + 1, 0, ...made.map((c) => `c:${c.id}`))
    const next = { ...pref, custom: [...custom, ...made], order }
    await savePref('columns', next)
    // 열 추가도 실행취소 (업무 워크시트 규칙). 되돌릴 때는 최신 savePref 로(`latest`).
    pushHistory({
      label: made.length > 1 ? `열 ${String(made.length)}개 추가` : '열 추가',
      undo: async () => latest.current?.savePref('columns', pref),
      redo: async () => latest.current?.savePref('columns', next),
    })
    onNotice(`열을 ${made.length > 1 ? `${String(made.length)}개 ` : ''}추가했습니다. 이름은 열 관리에서 바꿀 수 있습니다.`)
  }

  /** 추가한 열 이름 바꾸기 — 실행취소 됨 (팀장님 2026-11-30). */
  const renameColumn = async (key: string, label: string) => {
    const name = label.trim()
    const pref = prefs.columns ?? {}
    const custom = pref.custom ?? []
    const target = custom.find((c) => `c:${c.id}` === key)
    if (!target || !name || name === target.label) return
    const next = { ...pref, custom: custom.map((c) => (c === target ? { ...c, label: name } : c)) }
    await savePref('columns', next)
    pushHistory({
      label: '열 이름 바꾸기',
      undo: async () => latest.current?.savePref('columns', pref),
      redo: async () => latest.current?.savePref('columns', next),
    })
  }

  /** 추가한 열의 서식 — 날짜 / 일반 (팀장님 2026-12-03). 실행취소 됨. */
  const setColumnFormat = async (key: string, date: boolean) => {
    const pref = prefs.columns ?? {}
    const custom = pref.custom ?? []
    const target = custom.find((c) => `c:${c.id}` === key)
    if (!target || (target.format === 'date') === date) return
    const next = {
      ...pref,
      custom: custom.map((c) => {
        if (c !== target) return c
        const { format: _drop, ...rest } = c
        void _drop
        return date ? { ...rest, format: 'date' as const } : rest
      }),
    }
    await savePref('columns', next)
    pushHistory({
      label: date ? '열 서식: 날짜' : '열 서식: 일반',
      undo: async () => latest.current?.savePref('columns', pref),
      redo: async () => latest.current?.savePref('columns', next),
    })
    onNotice(date ? `'${target.label}' 열을 날짜 열로 바꿨습니다 — 어떻게 적어도 mm/dd(요일) 로 보입니다.` : `'${target.label}' 열을 일반 열로 바꿨습니다.`)
  }

  const deleteColumns = async (keys: string[]) => {
    const removable = keys.filter(isCustomKey)
    if (removable.length === 0) {
      onError('기본 열은 삭제할 수 없습니다 — 열 숨기기를 쓰세요.')
      return
    }
    const pref = prefs.columns ?? {}
    const next = {
      ...pref,
      custom: (pref.custom ?? []).filter((c) => !removable.includes(`c:${c.id}`)),
      order: (pref.order ?? []).filter((k) => !removable.includes(k)),
    }
    await savePref('columns', next)
    // 열 삭제도 실행취소 (팀장님 2026-12-09) — 칸 값은 열 키로 남아 있어 열 정의만 되돌리면 그대로 보인다.
    pushHistory({
      label: removable.length > 1 ? `열 ${String(removable.length)}개 삭제` : '열 삭제',
      undo: async () => latest.current?.savePref('columns', pref),
      redo: async () => latest.current?.savePref('columns', next),
    })
    const skipped = keys.length - removable.length
    onNotice(`열 ${String(removable.length)}개를 삭제했습니다.${skipped > 0 ? ` 기본 열 ${String(skipped)}개는 삭제할 수 없어 그대로 두었습니다.` : ''}`)
  }

  /* ----------------------------------------------------------------------- */
  /* Undo / redo / shortcuts                                                 */
  /* ----------------------------------------------------------------------- */

  /**
   * 실행취소·재실행은 한 줄로 세워 차례로 한다 (팀장님 2026-12-01).
   * 빠르게 여러 번 누르면 앞의 저장이 끝나기 전에 다음 것이 예전 화면을 보고 돌아 하나가 빠졌다.
   * 앞 것의 저장(자리 저장 포함)과 화면 갱신이 끝난 뒤에 다음 것을 한다 — 누른 횟수는 그대로 다 한다.
   */
  const historyQueue = useRef<Promise<void>>(Promise.resolve())
  const settle = async () => {
    const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()))
    // 자리 저장이 끝나고, 시트 다시 읽기도 끝날 때까지 (최대 약 8초).
    const busy = () => layoutBusy.current > 0 || qc.isFetching({ queryKey: sheetKey }) > 0 || qc.isMutating() > 0
    for (let i = 0; i < 320 && busy(); i++) await new Promise<void>((r) => setTimeout(r, 25))
    // 다시 그려지고 latest ref 가 새 값으로 바뀔 때까지 (렌더 → 이펙트).
    await frame()
    await frame()
  }
  const queueHistory = (step: () => Promise<void>) => {
    historyQueue.current = historyQueue.current.then(async () => {
      await applying.current
      await settle()
      await step()
    }).catch((e: unknown) => {
      onError(messageOf(e))
    })
    return historyQueue.current
  }
  const undo = () =>
    queueHistory(async () => {
      const entry = history.current.undo.pop()
      if (!entry) return
      history.current.redo.push(entry)
      syncHistory()
      await entry.undo()
      onNotice(`실행취소: ${entry.label}`)
    })
  const redo = () =>
    queueHistory(async () => {
      const entry = history.current.redo.pop()
      if (!entry) return
      history.current.undo.push(entry)
      syncHistory()
      await entry.redo()
      onNotice(`재실행: ${entry.label}`)
    })

  const insertToday = () => {
    if (!focus) return
    const row = rowById.get(focus.jobId)
    const column = columnOf(focus.colKey)
    if (!row || !column) return
    if (column.spec.kind === 'hour') {
      void applyValues([{ row, column, text: String(new Date().getHours() || 24) }])
    } else void applyValues([{ row, column, text: todayYmd() }])
  }

  /* --- 메모·링크 — 칸 옆 상자 (팀장님 2026-12-23) --- */
  useEffect(() => closeSheetPopups, [])
  const currentCell = (): { rowId: string; colKey: string } | null =>
    cellAt && isFreeRowId(cellAt.rowId) ? cellAt : focus ? { rowId: focus.jobId, colKey: focus.colKey } : null
  const noteOf = (rowId: string, colKey: string): string =>
    (isFreeRowId(rowId) ? freeRows.find((f) => f.pos === freePosOf(rowId))?.notes?.[colKey] : cells.get(cellKey(rowId, colKey))?.note) ?? ''

  /** 대상 칸은 부를 때 묶는다 — 바깥을 눌러 저장할 때는 고른 칸이 이미 다르다. */
  const saveNote = async (rowId: string, colKey: string, note: string, before: string) => {
    const put = async (text: string) => {
      if (isFreeRowId(rowId)) {
        const cur = latest.current
        if (cur) await cur.writeFreeRows(setFreeNote(cur.freeRows, freePosOf(rowId), colKey, text))
      } else {
        await writePmCells(ownerId, [{ jobId: rowId, colKey, note: text || null }])
        refresh()
      }
    }
    try {
      await put(note)
      pushHistory({ label: note ? '메모' : '메모 지우기', undo: () => put(before), redo: () => put(note) })
    } catch (err) {
      onError(messageOf(err))
    }
  }
  const openCellNote = (rowId: string, colKey: string, fromMenu = false) => {
    const before = noteOf(rowId, colKey)
    openNoteEditor(before, focusedCellAnchor(fromMenu), (text) => void saveNote(rowId, colKey, text, before))
  }

  /** 칸 꾸밈의 link 만 바꾼다. */
  const paintLink = async (rowId: string, colKey: string, link: string | null, linkText: string | null, label: string) => {
    const own = ownStyleOf(rowId, colKey)
    const plan = (style: PmStyle): PaintPlan =>
      isFreeRowId(rowId) ? { ...emptyPlan(), free: [{ pos: freePosOf(rowId), colKey, style }] } : { ...emptyPlan(), cells: [{ jobId: rowId, colKey, style }] }
    const next = plan(cleanStyle({ ...own, link, linkText: linkText === null ? null : (boundLinkText(linkText) ?? null) }))
    const prev = plan(own)
    try {
      await commitPaint(next)
      pushHistory({ label, undo: () => commitPaint(prev), redo: () => commitPaint(next) })
    } catch (err) {
      onError(messageOf(err))
    }
  }
  const shownCell = (rowId: string, colKey: string): SheetCell | undefined => {
    const col = columns.findIndex((c) => c.key === colKey)
    return gridRows.find((r) => String(r.rowId) === rowId)?.cells[col + 1] as SheetCell | undefined
  }
  /** 빈 줄의 글과 링크를 한 번에 — 저장·되돌리기 모두 그때의 빈 줄 목록에서 그 칸만 바꾼다. */
  const writeFreeLink = async (rowId: string, colKey: string, text: string, url: string) => {
    const pos = freePosOf(rowId)
    const before = { text: freeRows.find((f) => f.pos === pos)?.values[colKey] ?? '', style: ownStyleOf(rowId, colKey) }
    const after = { text, style: cleanStyle({ ...before.style, link: url, linkText: boundLinkText(text) ?? null }) }
    const put = async (cell: typeof before) => {
      const cur = latest.current
      if (cur) await cur.writeFreeRows(setFreeValue(withFreeStyles(cur.freeRows, [{ pos, colKey, style: cell.style }]), pos, colKey, cell.text))
    }
    try {
      await put(after)
      pushHistory({ label: '링크 넣기', undo: () => put(before), redo: () => put(after) })
    } catch (err) {
      onError(messageOf(err))
    }
  }
  const openCellLinkDialog = (rowId: string, colKey: string, fromMenu = false) => {
    const cell = shownCell(rowId, colKey)
    if (!cell) return
    // 표시 글은 시트에만 쓰는 칸(빈 줄·추가한 열)만 — 업무 데이터에 이어진 칸은 링크만 건다.
    const textEditable = !cell.nonEditable && (isFreeRowId(rowId) || isCustomKey(colKey))
    openLinkDialog({
      anchor: focusedCellAnchor(fromMenu),
      text: cell.text,
      url: cellLink(cell.text, cell.linkStored, false, cell.linkText)?.url ?? '',
      textEditable,
      onSave: (text, url) => {
        void (async () => {
          const changed = textEditable && text !== cell.text
          if (changed && isFreeRowId(rowId)) return writeFreeLink(rowId, colKey, text, url)
          if (changed) {
            const row = rowById.get(rowId)
            const column = columnOf(colKey)
            if (row && column) await applyValues([{ row, column, text, tid: null }])
          }
          await paintLink(rowId, colKey, url, changed ? text : cell.text, '링크 넣기')
        })()
      },
    })
  }
  const removeCellLink = (rowId: string, colKey: string, url: string) => {
    const found = findUrl(shownCell(rowId, colKey)?.text ?? '')
    void paintLink(rowId, colKey, found && found.url === url ? `!${url}` : null, null, '링크 지우기')
  }

  const runAction = (action: string) => {
    switch (action) {
      case 'undo':
        return void undo()
      case 'redo':
        return void redo()
      case 'bold':
        return toggle('bold', '굵게')
      case 'italic':
        return toggle('italic', '기울임')
      case 'underline':
        return toggle('underline', '밑줄')
      case 'strike':
        return toggle('strike', '취소선')
      case 'note': {
        const at = currentCell()
        return at ? openCellNote(at.rowId, at.colKey) : onError('메모를 달 칸을 먼저 골라 주세요.')
      }
      case 'link': {
        const at = currentCell()
        return at ? openCellLinkDialog(at.rowId, at.colKey) : onError('링크를 넣을 칸을 먼저 골라 주세요.')
      }
      case 'clearFilters':
        setFilters({})
        return onNotice('필터를 모두 풀었습니다.')
      case 'today':
        return insertToday()
      case 'alignLeft':
        return void applyStyle({ align: 'left' }, '왼쪽 정렬')
      case 'alignCenter':
        return void applyStyle({ align: 'center' }, '가운데 정렬')
      case 'alignRight':
        return void applyStyle({ align: 'right' }, '오른쪽 정렬')
      case 'clearFormat':
        return void applyStyle(
          { bg: null, fg: null, size: null, bold: null, italic: null, underline: null, strike: null, align: null, valign: null, border: null, borderSides: null, decimals: null, wrap: null },
          '서식 지우기',
        )
      case 'todayBar':
        return setTodayOpen((o) => !o)
      default:
        return undefined
    }
  }

  /* 칸에서 바로 한글 치기 — imeTyping.ts 머리말 (팀장님 2026-11-26). */
  const typingShow = useRef<((at: TypingAt | null) => void) | null>(null)
  const typingControl = useRef<TypingControl | null>(null)
  const typingPick = useRef<((name: string, id: string) => void) | null>(null)
  const imeActive = useImeTyping(gridBox, {
    prefix: () => {
      if (!cellAt || isFreeRowId(cellAt.rowId)) return null
      const row = rowById.get(cellAt.rowId)
      const column = columnOf(cellAt.colKey)
      if (!row || !column || !APPEND_KEYS.has(column.key)) return null
      return cellValue(row, column, { columns, cells, merged: [], inGroup: false, rowNo: 0, overrides, names }, null).shown || null
    },
    canStart: () => {
      if (!cellAt) return false
      if (isFreeRowId(cellAt.rowId)) return cellAt.colKey !== 'pmState'
      const row = rowById.get(cellAt.rowId)
      const column = columnOf(cellAt.colKey)
      if (!row || !column || column.key === 'pmState') return false
      return APPEND_KEYS.has(column.key) || isEditable(column, row)
    },
    person: () => !!cellAt && columnOf(cellAt.colKey)?.spec.kind === 'picker',
    personText: (text, input) => {
      if (!input || !cellAt) return typingShow.current?.(null)
      const r = input.getBoundingClientRect()
      typingShow.current?.({
        text,
        rect: { left: r.left, top: r.top, bottom: r.bottom, width: r.width, height: r.height },
        font: getComputedStyle(input).font,
        jobId: isFreeRowId(cellAt.rowId) ? null : cellAt.rowId,
        which: columnOf(cellAt.colKey)?.spec.source === 'rv' ? 'rv' : 'tr',
      })
    },
    personMove: (delta) => typingControl.current?.move(delta) ?? false,
    personPick: (text, by) => typingControl.current?.pick(text, by) ?? null,
    bindPick: (pick) => {
      typingPick.current = pick
    },
    commit: (typed, tid) => {
      if (!cellAt) return
      const text = computed(cellAt.rowId, cellAt.colKey, typed)
      if (text === null) return
      if (isFreeRowId(cellAt.rowId)) {
        writeFree([{ pos: freePosOf(cellAt.rowId), colKey: cellAt.colKey, text, tid }])
        return
      }
      const row = rowById.get(cellAt.rowId)
      const column = columnOf(cellAt.colKey)
      flushRids()
      if (row && column) void applyValues([{ row, column, text, tid }])
    },
  })

  /** 고른 범위의 칸을 모두 지운다 — 한 번의 실행취소로 돌아간다 (팀장님 2026-11-26: 첫 칸만 지워지던 문제). */
  const clearSelection = (): boolean => {
    const list: { row: PmSheetRow; column: SheetColumn; text: string }[] = []
    const free: { pos: number; colKey: string; text: string }[] = []
    const seen = new Set<string>()
    for (const range of selection.ranges) {
      for (const r of range.rows) {
        const rowId = String(r.rowId)
        for (const c of range.columns) {
          const colKey = String(c.columnId)
          if (colKey === RH || seen.has(`${rowId}|${colKey}`)) continue
          seen.add(`${rowId}|${colKey}`)
          if (isFreeRowId(rowId)) {
            free.push({ pos: freePosOf(rowId), colKey, text: '' })
            continue
          }
          const row = rowById.get(rowId)
          const column = columnOf(colKey)
          if (!row || !column) continue
          if (column.spec.source === 'readonly' && !APPEND_KEYS.has(column.key)) continue
          list.push({ row, column, text: '' })
        }
      }
    }
    if (list.length + free.length <= 1) return false
    if (list.length > 0) void applyValues(list)
    if (free.length > 0) writeFree(free)
    return true
  }

  const onKeyDownCapture = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement
    if (imeActive.current) return
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.altKey && t.classList.contains('rg-hidden-element')) {
      if (clearSelection()) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
    }
    // ReactGrid 는 칸을 고를 때 포커스를 숨은 <input class="rg-hidden-element"> 에 둔다. 그 입력칸까지
    // '글자 입력 중' 으로 보고 건너뛰어서 Ctrl+Z 같은 단축키가 시트에서 먹지 않았다 (2026-11-25).
    // 진짜로 글자를 고치는 칸(칸 편집기·대화상자 입력칸)에서만 건너뛴다 — 거기서 Ctrl+Z 는 글자 되돌리기다.
    const typing =
      (t.tagName === 'INPUT' && !t.classList.contains('rg-hidden-element')) || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT'
    if (typing) return
    const combo = comboOf(e.nativeEvent)
    if (!combo) return
    const action = Object.entries(shortcuts).find(([, c]) => c === combo)?.[0]
    if (!action) return
    e.preventDefault()
    e.stopPropagation()
    runAction(action)
  }

  /* ----------------------------------------------------------------------- */
  /* Grid wiring                                                             */
  /* ----------------------------------------------------------------------- */

  useEffect(() => {
    latest.current = { applyValues, writeFree, rowById, columnOf, savePref, freeRows, prefs, writeFreeRows, saveLayout }
    keyRunner.current = (e: KeyboardEvent) => {
      const combo = comboOf(e)
      if (!combo) return
      const action = Object.entries(shortcuts).find(([, c]) => c === combo)?.[0]
      if (!action) return
      e.preventDefault()
      runAction(action)
    }
  })
  /*
   * 우클릭 메뉴·목록을 누르고 나면 그 메뉴가 사라지며 포커스가 페이지(body)로 빠져, Ctrl+Z 같은 시트
   * 단축키가 먹지 않았다 (2026-11-26 점검에서 발견: 행 추가 뒤 Ctrl+Z). 포커스가 아무 데도 없을 때만
   * 시트 단축키로 받는다 — 입력칸·다른 창에 있을 때는 건드리지 않는다.
   */
  const keyRunner = useRef<((e: KeyboardEvent) => void) | null>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.activeElement && document.activeElement !== document.body) return
      if (document.querySelector('[role="dialog"]')) return
      keyRunner.current?.(e)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /*
   * 라벨 안에서 시작한 여러 줄 붙여넣기 (팀장님 2026-12-17, 내 PM 시트만) — 줄이 라벨 끝 띠를 넘으면 넘치는 줄만큼
   * 라벨에 행이 늘어나서 거기에 들어간다 (아래 행·다른 라벨은 덮어쓰지 않고 밀려 내려간다).
   * ReactGrid 는 고른 칸에서 아래로 줄마다 한 행씩 써 내려가며, 글을 못 쓰는 끝 띠 행의 줄은 건너뛴다 — 그래서
   * 클립보드의 줄(`pasteClip`, 붙여넣기 직전에 기록)로 넘치는 줄을 정한다.
   * 라벨 안 빈 줄에 쓰는 값과 새 행은 한 번에 저장해 Ctrl+Z 한 번으로 되돌아간다. 라벨 안 작업 행의 값은 평소대로.
   * 돌려주는 값: 평소대로 처리할 나머지 변경. 해당이 없으면 null.
   */
  const pasteClip = useRef<{ lines: string[][] } | null>(null)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const clip = { lines: parseClipboardTable(e.clipboardData?.getData('text/plain') ?? '') }
      pasteClip.current = clip
      // 붙여넣기 직후 곧바로 쓰이는 값 — 2초 지나면 버린다(그 뒤 고친 칸을 붙여넣기로 오해하지 않게).
      window.setTimeout(() => {
        if (pasteClip.current === clip) pasteClip.current = null
      }, 2000)
    }
    document.addEventListener('paste', onPaste, true)
    return () => document.removeEventListener('paste', onPaste, true)
  }, [])
  const growLabelForPaste = (changes: CellChange<GridCell>[]): CellChange<GridCell>[] | null => {
    const clip = pasteClip.current
    pasteClip.current = null
    if (mode !== 'pm' || ownerId || !clip || clip.lines.length < 2) return null
    if (reordered || Object.values(filters).some((v) => v.length > 0)) return null
    const range = selection.ranges[selection.ranges.length - 1]
    const anchorId = range ? String(range.rows[0]?.rowId ?? '') : ''
    const anchorCol = range ? String(range.columns[0]?.columnId ?? '') : ''
    const anchorIdx = gridIndex.get(anchorId)
    const span = spans.find((sp) => sp.start === anchorId || sp.members.includes(anchorId))
    const endIdx = span ? gridIndex.get(span.end) : undefined
    if (!span || anchorIdx === undefined || endIdx === undefined) return null
    const extra = pasteOverflow(anchorIdx, endIdx, clip.lines.length)
    if (extra === 0) return null

    // 라벨 안 빈 줄의 값은 새 행과 같은 저장에 — 끝 띠 행부터는 새 행으로 가므로 ReactGrid 가 쓴 것은 버린다.
    let free = freeRows
    const rest: CellChange<GridCell>[] = []
    for (const change of changes) {
      const idx = gridIndex.get(String(change.rowId))
      if (idx === undefined || idx >= endIdx) continue
      if (String(change.columnId) !== RH && isFreeRowId(String(change.rowId))) {
        const next = change.newCell as unknown as SheetCell
        const value = computed(String(change.rowId), String(change.columnId), next.raw ?? next.text ?? '')
        if (value !== null) free = setFreeValue(free, freePosOf(String(change.rowId)), String(change.columnId), freeTextFor(String(change.columnId), value))
        continue
      }
      rest.push(change)
    }
    const colIds = [RH, ...columns.map((c) => c.key)]
    const from = Math.max(0, colIds.indexOf(anchorCol))
    const first = endIdx - anchorIdx
    const added: Record<string, Omit<PmFreeRow, 'pos'>> = {}
    const newIds = Array.from({ length: extra }, (_, k) => `n:paste${String(k)}`)
    newIds.forEach((id, k) => {
      const values: Record<string, string> = {}
      ;(clip.lines[first + k] ?? []).forEach((text, j) => {
        const key = colIds[from + j]
        if (!key || key === RH || key === 'rowNo' || key === 'bill' || text.trim() === '') return
        const value = computed('f:-1', key, text)
        if (value !== null && value.trim() !== '') values[key] = freeTextFor(key, value)
      })
      added[id] = { values, label: { id: span.id, role: 'item' } }
    })
    const order = orderWith()
    const at = order.indexOf(span.end)
    if (at < 0) return null
    void commitLabels('붙여넣기', layoutWith([...order.slice(0, at), ...newIds, ...order.slice(at)], free, added), labels)
    return rest
  }

  const onCellsChanged = (rawChanges: CellChange<GridCell>[]) => {
    const changes = growLabelForPaste(rawChanges) ?? rawChanges
    const list: { row: PmSheetRow; column: SheetColumn; text: string; tid?: string | null }[] = []
    const free: { pos: number; colKey: string; text: string; tid?: string | null }[] = []
    for (const change of changes) {
      if (String(change.columnId) === RH) continue
      if (isFreeRowId(String(change.rowId))) {
        const next = change.newCell as unknown as SheetCell
        const value = computed(String(change.rowId), String(change.columnId), next.raw ?? next.text ?? '')
        if (value !== null) free.push({ pos: freePosOf(String(change.rowId)), colKey: String(change.columnId), text: value, tid: next.pickedId })
        continue
      }
      const row = rowById.get(String(change.rowId))
      const column = columnOf(String(change.columnId))
      if (!row || !column || (change.newCell as { type: string }).type !== 'sheet') continue
      const next = change.newCell as unknown as SheetCell
      const value = computed(row.jobId, column.key, next.raw ?? next.text)
      if (value !== null) list.push({ row, column, text: value, tid: next.pickedId ?? null })
    }
    if (free.length > 0) writeFree(free)
    else flushRids()
    if (list.length === 0) return
    /*
     * 끌어서 복사·붙여넣기로 DB 와 이어진 칸(작업·번역가·PO·진행 상태 등)이 여러 행에서 한꺼번에 바뀌면 먼저 묻는다
     * (팀장님 2026-12-08). 시트에만 쓰는 칸(추가 열·덧붙임)은 묻지 않는다. 되돌리기는 Ctrl+Z.
     */
    const linkedRows = new Set(
      list.filter((c) => c.column.spec.source !== 'custom' && c.column.spec.source !== 'readonly' && !APPEND_KEYS.has(c.column.key)).map((c) => c.row.jobId),
    )
    if (linkedRows.size <= 1) {
      void applyValues(list)
      return
    }
    void askConfirm({
      title: '여러 행 바꾸기',
      message: `${String(linkedRows.size)}개 행의 작업 정보가 바뀝니다. 바꿀까요?`,
      detail: '프로젝트·작업·PO 에도 반영됩니다. 바꾼 뒤 Ctrl+Z 로 되돌릴 수 있습니다.',
      confirmLabel: '바꾸기',
      tone: 'warn',
    }).then((ok) => {
      if (ok) void applyValues(list)
    })
  }

  /** 지금 화면의 (열, 행) 칸 글자 — 열은 A=0, 행은 왼쪽 번호-1. */
  const shownAt = (col: number, row: number): string => {
    const i = headNos.indexOf(row + 1)
    const cell = i < 0 ? undefined : (gridRows[i]?.cells[col + 1] as SheetCell | undefined)
    return cell?.text ?? ''
  }

  /** 번호를 붙일 빈 줄까지 있다고 칠 때의 빈 줄 목록 (저장하지 않는다). */
  const stampPreview = (): PmFreeRow[] => [
    ...freeRows.filter((f) => !pendingRids.current.has(f.pos)),
    ...[...pendingRids.current].map(([pos, rid]) => ({ pos, values: {}, ...freeRows.find((f) => f.pos === pos), rid })),
  ]
  /** 친 글이 수식이면 계산한 값 (팀장님 2026-12-16). 계산할 수 없으면 알리고 null — 칸은 그대로 둔다. */
  const computed = (rowId: string, colKey: string, text: string): string | null => {
    const col = columns.findIndex((c) => c.key === colKey)
    const at = gridRows.findIndex((r) => String(r.rowId) === rowId)
    const rowNo = headNos[at] ?? null
    const typed = text.trim()
    const free = isFreeRowId(rowId)
    const liveCol = free ? !['translator', 'reviewer', 'pmState', 'jobState', 'rowNo'].includes(colKey) : isCustomKey(colKey)
    if (liveCol && isFormula(typed) && (hasCellAddress(typed) || typed.includes('⟦') || (free && typed.includes('[')))) {
      const rowIdAt = (no: number): string | undefined => {
        const i = headNos.indexOf(no)
        const id = i < 0 ? undefined : String(gridRows[i]!.rowId)
        if (id === undefined) return undefined
        if (isFreeRowId(id)) return `r:${ensureRid(freePosOf(id))}`
        return rowById.has(id) ? id : undefined
      }
      const before = new Set(pendingRids.current.keys())
      const enc = encodeFormula(typed, {
        colKey: (i) => columns[i]?.key,
        rowId: rowIdAt,
        named: (label) => {
          const key = (columns.find((c) => c.label === label) ?? columns.find((c) => c.spec.label === label))?.key
          return key ? refToken(key, free ? `r:${ensureRid(freePosOf(rowId))}` : rowId) : undefined
        },
        // 정렬·필터 중에는 보이는 칸만 — 범위를 그대로 두면 그 사이의 안 보이는 행까지 들어간다.
        expand: reordered || Object.values(filters).some((v) => v.length > 0),
      })
      const fail = (reason: string) => {
        // 이번에 붙인 번호만 되돌린다 — 함께 붙여넣은 앞 칸의 수식이 쓰는 번호는 남긴다.
        for (const pos of [...pendingRids.current.keys()]) if (!before.has(pos)) pendingRids.current.delete(pos)
        onError(`'${typed}' 을(를) 계산할 수 없습니다 — ${reason}`)
        return null
      }
      if (!enc.ok) return fail(enc.reason)
      if (enc.text.length > 2000) return fail('가리키는 칸이 너무 많습니다. 범위를 줄여 주세요.')
      // 방금 번호를 붙인 빈 줄까지 넣어 한 번 계산해 본다 (자기 참조·오류 확인).
      const mine = free ? pendingRids.current.get(freePosOf(rowId)) : undefined
      const selfId = mine ? `r:${mine}` : liveId(rowId)
      const fresh = new Map([...pendingRids.current].map(([pos, rid]) => [freeRowId(pos), `r:${rid}`]))
      const check = liveEvaluator(
        liveGrid(
          (r, c) => {
            if (r === selfId && c === colKey) return enc.text
            const slot = [...fresh].find(([, id]) => id === r)?.[0]
            return slot ? (freeRows.find((f) => f.pos === freePosOf(slot))?.values[c] ?? '') : storedAt(r, c)
          },
          slotsOf(layout.posOf, stampPreview()).map((slot) => fresh.get(slot) ?? liveId(slot)),
        ),
      )(selfId, colKey)
      return check.error ? fail(check.error) : enc.text
    }
    const res = computeTyped(text, {
      keepLive: !isFreeRowId(rowId) && isCustomKey(colKey),
      self: rowNo === null || col < 0 ? null : { col, row: rowNo - 1, label: columns[col]!.label },
      cell: shownAt,
      named: (label) => {
        const now = columns.findIndex((c) => c.label === label)
        const i = now >= 0 ? now : columns.findIndex((c) => c.spec.label === label)
        return i < 0 || rowNo === null ? null : shownAt(i, rowNo - 1)
      },
    })
    if (res.ok) return res.text
    onError(`'${text.trim()}' 을(를) 계산할 수 없습니다 — ${res.reason}`)
    return null
  }

  const onSelectionChanged = (ranges: Range[]) => {
    const sel: Target[] = []
    const rowsSel = new Set<string>()
    const colsSel = new Set<string>()
    const freeSel: FreeTarget[] = []
    const dataRowCount = dataCount
    for (const range of ranges) {
      // 빈 줄 칸도 꾸밈 대상 (팀장님 2026-11-30) — 행 머리로 고르면 그 줄의 모든 열.
      const wholeColRange = range.rows.map((r) => String(r.rowId)).filter((id) => rowById.has(id)).length === dataCount && dataCount > 1
      // 열 전체를 고른 경우는 열 꾸밈으로 칠한다 — 빈 줄마다 따로 칠하면 빈 줄이 '쓴 줄' 이 되어 버린다.
      const freeIds = wholeColRange && !range.columns.some((c) => String(c.columnId) === RH) ? [] : range.rows.map((r) => String(r.rowId)).filter(isFreeRowId)
      const freeCols = range.columns.some((c) => String(c.columnId) === RH)
        ? columns.map((c) => c.key)
        : range.columns.map((c) => String(c.columnId)).filter((id) => id !== RH)
      for (const id of freeIds) for (const colKey of freeCols) freeSel.push({ pos: freePosOf(id), colKey })
      const rids = range.rows.map((r) => String(r.rowId)).filter((id) => rowById.has(id))
      const cids = range.columns.map((c) => String(c.columnId)).filter((id) => id !== RH)
      if (rids.length === 0 || cids.length === 0) continue
      const wholeCols = rids.length === dataRowCount && dataRowCount > 1
      const wholeRows = cids.length === columns.length && columns.length > 1
      if (wholeCols && !wholeRows) cids.forEach((c) => colsSel.add(c))
      else if (wholeRows) rids.forEach((r) => rowsSel.add(r))
      else for (const r of rids) for (const c of cids) sel.push({ jobId: r, colKey: c })
    }
    setSelection({ cells: sel, rows: [...rowsSel], cols: [...colsSel], ranges, free: freeSel })
  }

  const onFocusLocationChanged = (loc: CellLocation) => {
    const jobId = String(loc.rowId)
    // 강조된 행을 누르면 그 행의 강조를 끈다. 처음 스크롤로 옮긴 포커스(첫 행의 행ID 칸)는 누른 것으로 치지 않는다.
    if (landedIds.size > 0 && !landedArmed && jobId === firstLandedId && String(loc.columnId) === landedCol) setLandedArmed(true)
    else if (landedIds.has(jobId)) {
      const p = isFreeRowId(jobId) ? freePosOf(jobId) : layout.posOf.get(jobId)
      const nextPos = new Set(landedPos)
      if (p !== undefined) nextPos.delete(p)
      const nextJobs = new Set(landedJobs)
      nextJobs.delete(jobId)
      setLandedPos(nextPos)
      setLandedJobs(nextJobs)
      if (nextPos.size === 0 && nextJobs.size === 0) onLandedSeen?.()
    }
    const colKey = String(loc.columnId)
    if (colKey !== RH && jobId !== HEADER && jobId !== LETTERS) {
      setCellAt({ rowId: jobId, colKey })
      setFxDraft(null)
    }
    if (jobId === HEADER || jobId === LETTERS) {
      // 머리글에 포커스 (열 선택 시작점, 2026-11-30) — 예전 칸에 글이 들어가지 않게 고른 칸을 비운다.
      setCellAt(null)
      setFocus(null)
      setConfirmAt(null)
      return
    }
    if (!rowById.has(jobId) || colKey === RH) {
      // 빈 줄 칸: 예전 프로젝트 행 칸이 '지금 칸' 으로 남지 않게 (메모·꾸밈이 엉뚱한 칸에 가지 않게, 2026-11-30).
      if (isFreeRowId(jobId)) setFocus(null)
      setConfirmAt(null)
      return
    }
    setFocus({ jobId, colKey })
    // 다른 사람이 바꾼 칸을 누르면 바로 옆에 '확인' 이 뜬다.
    const entry = entries.find((e): e is DataEntry => e.kind === 'data' && e.row.jobId === jobId)
    if (entry && changedSet(entry).has(colKey)) setConfirmAt({ jobId, colKey, x: mouse.current.x + 14, y: mouse.current.y - 12 })
    else setConfirmAt(null)
  }

  const persistLayout = (order: string[] | null, widths: Record<string, number> | null) => {
    const current = prefs.columns ?? {}
    void savePref('columns', {
      ...current,
      ...(order ? { order } : {}),
      ...(widths ? { widths: { ...(current.widths ?? {}), ...widths } } : {}),
    })
  }

  const onColumnResized = (columnId: Id, width: number, selected: Id[]) => {
    // 여러 열을 골라 놓고 끌면 고른 열이 모두 같은 폭으로 (팀장님 2026-12-22).
    const ids = resizeColTargets(String(columnId), selected.map(String), (c) => c !== RH)
    if (ids.length === 0) return
    // 화면 너비는 배율이 곱해진 값 — 100% 기준으로 저장한다.
    const w = Math.round(width / z)
    persistLayout(null, Object.fromEntries(ids.map((c) => [c, w])))
  }

  /** 행 높이를 끌어서 바꾼다 — 여러 행을 골라 놓고 끌면 고른 행이 모두 같은 높이로 (팀장님 2026-12-22). 실행취소 됨. */
  const onRowResized = (rowId: Id, height: number, selected: Id[]) => {
    const canResize = new Set(sizedRows.map((r) => String(r.rowId)).filter((id) => !isLabelEndRow(id)))
    const ids = resizeTargets(String(rowId), selected.map(String), (r) => canResize.has(r))
    if (ids.length === 0) return
    const h = Math.max(MIN_ROW_PX, Math.round(height / z))
    const before = prefs.view ?? {}
    const was = { ...(before.rowHeights ?? {}) }
    const next = { ...was }
    for (const r of ids) next[r] = h
    void savePref('view', { ...before, rowHeights: next })
    pushHistory({
      label: ids.length > 1 ? `행 ${String(ids.length)}개 높이` : '행 높이',
      undo: async () => latest.current?.savePref('view', { ...(latest.current.prefs.view ?? {}), rowHeights: was }),
      redo: async () => latest.current?.savePref('view', { ...(latest.current.prefs.view ?? {}), rowHeights: next }),
    })
  }

  const onColumnsReordered = (targetColumnId: Id, columnIds: Id[], dropPosition: string) => {
    const moving = columnIds.map(String).filter((k) => k !== RH)
    if (moving.length === 0) return
    const all = buildColumns({ ...(prefs.columns ?? {}), hidden: [] }, mode).map((c) => c.key)
    const rest = all.filter((k) => !moving.includes(k))
    const target = String(targetColumnId) === RH ? 0 : rest.indexOf(String(targetColumnId))
    const at = String(targetColumnId) === RH ? 0 : target < 0 ? rest.length : dropPosition === 'before' ? target : target + 1
    persistLayout([...rest.slice(0, at), ...moving, ...rest.slice(at)], null)
  }

  /** 행 끌어 옮기기 — 정렬하지 않을 때만. 별도 관리 묶음 안으로 옮기는 방법이다. 빈 줄도 자리 하나로 센다. */
  const onRowsReordered = (targetRowId: Id, rowIds: Id[], dropPosition: string) => {
    const slots = entries.filter((e) => e.kind !== 'month').map((e) => (e.kind === 'data' ? e.row.jobId : e.id))
    let target = String(targetRowId)
    if (target === HEADER || target === LETTERS) return
    if (target.startsWith('m:')) {
      // 월별 머리행 위에 놓았으면 그 다음 행 자리.
      const idx = entries.findIndex((e) => e.kind === 'month' && e.id === target)
      const next = entries.slice(idx + 1).find((e) => e.kind !== 'month')
      target = next ? (next.kind === 'data' ? next.row.jobId : next.id) : ''
    }
    // 라벨의 행을 끌면 그 라벨 전체가 같이 움직인다 (팀장님 2026-11-30).
    const moving = expandToLabels(slots, rowIds.map(String).filter((id) => slots.includes(id)), spans)
    const movingLabel = spans.some((s) => moving.includes(s.start))
    const targetLabel = labelOf.get(target)
    if (movingLabel && targetLabel && !moving.includes(target) && !(targetLabel.role === 'start' && dropPosition === 'before') && !(targetLabel.role === 'end' && dropPosition !== 'before')) {
      return onError('라벨 안에 다른 라벨을 넣을 수 없습니다.')
    }
    const result = reorderSlots(slots, moving, target, dropPosition === 'before' || !target, freeRows)
    void (async () => {
      try {
        const changed = [...result.jobPos].filter(([jobId, pos]) => rowById.get(jobId)?.ordNo !== pos)
        await Promise.all(changed.map(([jobId, pos]) => patchPmRow({ staffId: ownerId, jobId, ordNo: pos })))
        if (JSON.stringify(result.freeRows) !== JSON.stringify(freeRows)) await savePref('view', { ...(prefs.view ?? {}), freeRows: result.freeRows })
        refresh()
      } catch (err) {
        onError(messageOf(err))
      }
    })()
  }

  /* ----------------------------------------------------------------------- */
  /* Rows to render                                                          */
  /* ----------------------------------------------------------------------- */

  const freezeCols = Math.min(prefs.view?.freezeCols ?? 0, columns.length - 1)
  const freezeRows = prefs.view?.freezeRows ?? 0

  /*
   * 표(ReactGrid)는 25px 보다 낮은 줄을 25px 로 늘린다 — 그래서 별도관리(끝) 띠가 반 높이가 되지 않았다
   * (팀장님 2026-12-01). 표의 하한은 4px 로 풀고(minRowHeight), 보통 줄은 여기서 전처럼 25px 아래로 내려가지 않게 한다.
   */
  const rowH = Math.max(ROW_H, Math.round(ROW_H * z))
  const gridColumns: Column[] = [
    { columnId: RH, width: Math.max(34, Math.round(46 * z)), resizable: false, reorderable: false },
    ...columns.map((c) => ({ columnId: c.key, width: Math.max(24, Math.round(c.width * z)), resizable: true, reorderable: true })),
  ]

  /** 엑셀식 열 머리(A·B·C) — 열 고르기·끌어 옮기기·너비 조정은 여기서. */
  const lettersRow: Row<GridCell> = {
    rowId: LETTERS,
    height: rowH,
    cells: [
      { type: 'sheetHeader', text: '', selectAll: true, style: { background: '#E8EAED' } } as SheetHeaderCell,
      ...columns.map(
        (c, i): SheetHeaderCell => ({
          type: 'sheetHeader',
          text: columnLetter(i),
          hint: `${c.label} 열`,
          onMenu: (x, y) => setColMenu({ key: c.key, x, y, jobId: null }),
          inner: { justifyContent: 'center', textAlign: 'center', color: '#5F6368' },
          style: { background: '#F1F3F4' },
        }),
      ),
    ],
  }

  const headerRow: Row<GridCell> = {
    rowId: HEADER,
    height: rowH,
    cells: [{ type: 'sheetHeader', text: '', style: { background: HEADER_BG } } as SheetHeaderCell, ...columns.map(
      (c): SheetHeaderCell => ({
        type: 'sheetHeader',
        text: c.label,
        hint: c.spec.hint,
        direction: sort?.key === c.key ? sort.dir : null,
        filtered: (filters[c.key]?.length ?? 0) > 0,
        // 정렬·필터는 우클릭 메뉴로 (팀장님 2026-11-25). 시간 열은 메뉴에 정렬이 없다.
        onMenu: (x, y) => setColMenu({ key: c.key, x, y, jobId: null }),
        onSettings: c.key === 'pmState' ? () => setModal('states') : undefined,
        // 추가한 열: 이름을 눌러 바로 바꾼다 (팀장님 2026-11-30).
        onRename: isCustomKey(c.key) ? (label: string) => void renameColumn(c.key, label) : undefined,
        // 머리행은 모든 사용자 기본 가운데 정렬 (팀장님 2026-11-25).
        // 글자 크기는 열 꾸밈과 상관없이 늘 12 (팀장님 2026-12-03).
        inner: innerStyle({ ...c.style, size: DEFAULT_SIZE, align: 'center' }),
        // 추가한 열은 회색 머리글 (팀장님 2026-11-30).
        style: { ...toCellStyle(c.style), background: isCustomKey(c.key) ? CUSTOM_HEADER_BG : HEADER_BG },
      }),
    )],
  }

  const today = todayYmd(now)

  const isLabelEndRow = (rowId: string) => labelOf.get(rowId)?.role === 'end' && isFreeRowId(rowId)
  /**
   * 칸 만들기 — 보이는 열·행으로 그리고, 엑셀 다운로드(팀장님 2026-12-09)는 숨긴 열까지 모든 열·필터 없는 행으로 한 번 더 부른다.
   */
  const paintRows = (columns: typeof visibleColumns, entries: typeof visibleEntries) => {
    /* 별도 관리 프로젝트 라벨 칸 (팀장님 2026-11-30) */
    const mFrom = columns.findIndex((c) => c.key === LABEL_MERGE_FROM)
    const mTo = columns.findIndex((c) => c.key === LABEL_MERGE_TO)
    const mergeOk = mFrom >= 0 && mTo >= mFrom
    const optionCol = mFrom >= 0 ? mFrom : mTo
    const spanById = new Map(spans.map((s) => [s.id, s]))
    /** 라벨 색 — ⚙ 에서 고른 색, 없으면 기본 (팀장님 2026-12-01). */
    const labelColorOf = (id: string | undefined): string => (id ? spanById.get(id)?.label.color : null) || GROUP_COLOR
    const whenText = (iso: string) => {
      const d = new Date(iso)
      if (Number.isNaN(d.getTime())) return ''
      return `${formatDate(iso)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    }
    /** 시작 행의 행ID — 추가 행 번호 앞에 붙는다 ('12-01'). */
    const startNoOf = (span: LabelSpan): string => {
      const e = entries.find((x): x is DataEntry => x.kind === 'data' && x.row.jobId === span.start)
      if (e) return String(e.rowNo)
      const f = entries.find((x): x is FreeEntry => x.kind === 'free' && x.id === span.start)
      return f?.rowNo !== undefined ? String(f.rowNo) : (freeAt(span.start)?.values.rowNo ?? '')
    }
    const itemIdOf = (span: LabelSpan, slot: string) =>
      `${startNoOf(span)}-${itemNo(span.members.filter((m) => labelOf.get(m)?.role === 'item').indexOf(slot))}`

    /** 라벨 시작 행의 칸 — 상태(대기·진행·완료·취소), 분량 합계, ⚙ 통합 칸. 해당 없는 칸이면 null. */
    const labelStartCell = (span: LabelSpan, key: string, ci: number): Partial<SheetCell> | null => {
      const st = labelStateOf.get(span.id)
      const plain = { person: undefined, onOpen: undefined, openLabel: undefined, openApproved: undefined, step: undefined, placeholder: undefined, choices: undefined, badge: undefined }
      if (key === 'pmState') {
        return {
          ...plain,
          text: st?.shown ?? '',
          raw: st?.shown ?? '',
          nonEditable: true,
          onQuickPick: (x: number, y: number) => setLabelStateMenu({ id: span.id, x, y }),
          tooltip: `라벨 진행 상태 — 자동: ${st?.auto ?? ''} (라벨 안 모든 행이 납품 완료면 완료, 아니면 진행). 눌러서 바꾸기`,
        }
      }
      if ((LABEL_SUM_KEYS as readonly string[]).includes(key)) {
        const t = sumText(span.members.map((m) => slotRaw(m, key)))
        return { ...plain, text: t, raw: t, nonEditable: true, tooltip: '라벨 안 행들의 합계' }
      }
      if (ci === optionCol) {
        // 완료 행 숨기기 — 통합 칸 오른쪽 끝의 펼치기·접기 (팀장님 2026-12-16).
        const doneCount = span.label.hideDone ? doneRowsOf(span).length : 0
        return {
          ...plain,
          ...(doneCount > 0
            ? {
                openLabel: `완료 행 ${span.label.doneOpen ? '접기' : '펼치기'} (${String(doneCount)})`,
                onOpen: () => void patchLabel(span.id, { doneOpen: !span.label.doneOpen }, '완료 행 펼치기·접기'),
              }
            : {}),
          text: "⚙",
          muted: labelOptionText(span.label, whenText),
          inner: { justifyContent: "flex-start", textAlign: "left" },
          raw: '',
          nonEditable: true,
          colspan: mergeOk ? mTo - mFrom + 1 : undefined,
          onQuickPick: (x: number, y: number) => setLabelOptions({ id: span.id, x, y }),
          tooltip: '눌러서 라벨 옵션 — 인계 건 배치 · 기존 행 취합 · 월별 정리',
        }
      }
      if (mergeOk && ci > mFrom && ci <= mTo) return { ...plain, text: '', raw: '', nonEditable: true }
      return null
    }

    const freeStyleAt = new Map(freeRows.map((f) => [f.pos, f.styles]))
    /** 글이나 꾸밈이 있는 빈 줄(= 직접 입력한 행)의 자리. */
    const freeLive = new Set(liveFreeRows(freeRows.map((f) => ({ ...f, rid: undefined }))).map((f) => f.pos))
    const renderRows: Row<GridCell>[] = entries.map((entry): Row<GridCell> => {
      if (entry.kind === 'free') {
        // 빈 줄(직접 입력한 행)도 조건부 서식을 계산한다 — 진행 상태를 바꾸면 다른 열까지 칠해지게 (팀장님 2026-12-03).
        const freeRead = (key: string) => {
          if (key === 'rowNo') return { raw: entry.rowNo !== undefined ? String(entry.rowNo) : '', shown: entry.rowNo !== undefined ? String(entry.rowNo) : '' }
          const given = entry.values[key] ?? ''
          const spec = columnOf(key)?.spec ?? FIXED_COLUMNS.find((f) => f.key === key)
          const kind = spec?.kind
          // 날짜 칸은 어떻게 적었든 mm/dd(ddd) (팀장님 2026-12-03). 추가 열은 저장된 날짜만.
          const ymd = kind === 'date' ? toYmd(given) : spec?.source === 'custom' && isYmd(given) ? given : null
          const raw = ymd ?? given
          const shown = ymd ? formatSheetDate(ymd, now) : kind === 'hour' ? formatHour(raw) || raw : raw
          return { raw, shown }
        }
        const freeDone = isClosedState(entry.values.pmState, stateDefs)
        const freeCf = (c: (typeof columns)[number]) => {
          const v = freeRead(c.key)
          let found: string | null = null
          if (c.spec.defaultCf === 'date') found = dayState(v.raw, now)
          else if (c.spec.defaultCf === 'hour') found = hourState(freeRead(c.spec.pairDate ?? '').raw, v.raw, now)
          else if (c.spec.source === 'custom') found = dayState(v.raw, now)
          const state = found === 'today' || found === 'past' || found === 'now' ? found : null
          const hit = conditionalStyle({
            rules,
            colKey: c.key,
            read: freeRead,
            defaultKind: c.spec.defaultCf ?? (c.spec.source === 'custom' ? 'date' : null),
            defaultState: freeDone ? null : state,
            defaults: defaultsOn,
            now,
            labels: condLabels,
          })
          // 진행 상태 칸의 상태 색은 조건부 서식이 덮지 못한다.
          return keepDropdownColor(hit, c.key === 'pmState' ? stateStyleFor(entry.values.pmState, c.key, columnOrder, stateDefs) : null)
        }
        return {
          rowId: entry.id,
          reorderable: !reordered,
          cells: columns.map(
            (c, ci): SheetCell => ({
              type: 'sheet',
              text: freeRead(c.key).shown,
              raw: freeRead(c.key).raw,
              nonEditable: false,
              person: c.spec.kind === 'picker' ? { jobId: null, which: c.spec.source === 'rv' ? 'rv' : 'tr' } : undefined,
              // PRCODE 를 적은 행은 [발행]·[보기] — 그 프로젝트의 PO 창, 작업은 창에서 고른다 (팀장님 2026-11-30).
              ...(c.spec.kind === 'picker' && (entry.values.prjCode ?? '').trim()
                ? {
                    onOpen: () => void openFreePo(entry.pos, c.spec.source === 'rv' ? 'rv' : 'tr'),
                    openLabel: entry.values[`po:${c.spec.source === 'rv' ? 'rv' : 'tr'}`] ? '보기' : '발행',
                  }
                : {}),
              onCopyText: c.key === 'path' && (entry.values.path ?? '').trim() ? () => copyText((entry.values.path ?? '').trim()) : undefined,
              // 진행 상태: 프로젝트 행과 같은 칸 — 한 번 눌러 목록, ‹ › 로 이전·다음, 상태 색 (팀장님 2026-11-30).
              ...(c.key === 'pmState'
                ? {
                    choices: stateNames,
                    onQuickPick: (x: number, y: number) => setStateMenu({ jobId: entry.id, x, y }),
                    step: {
                      title: '진행 상태',
                      faint: true,
                      prevTitle: '이전 상태로',
                      nextTitle: '다음 상태로',
                      onPrev: () => cycleFreeState(entry.pos, -1),
                      onNext: () => cycleFreeState(entry.pos, 1),
                    },
                    stepShown: cellAt?.rowId === entry.id && cellAt.colKey === 'pmState',
                  }
                : {}),
              // 영업 시트 진행 상태 칸: 한 번 눌러 목록 (팀장님 2026-12-15).
              ...(c.key === 'jobState' ? { onQuickPick: (x: number, y: number) => setJobStateMenu({ rowId: entry.id, x, y }) } : {}),
              // 청구 칸: PRCODE 를 적은 행은 그 프로젝트의 청구상태 + [청구] (팀장님 2026-12-15).
              ...(() => {
                if (c.key !== 'bill') return {}
                const prj = freeProjectOf(entry)
                if (!prj) return {}
                const text = prj.billState || '미청구'
                return {
                  text,
                  raw: text,
                  nonEditable: true,
                  tooltip: `${prj.prjCode} 청구상태 (자동) — 오른쪽 [청구] 로 경영지원부에 청구 요청`,
                  onOpen: () => setRequestOf({ projectId: prj.id, prjCode: prj.prjCode }),
                  openLabel: '청구',
                }
              })(),
              note: freeRows.find((f) => f.pos === entry.pos)?.notes?.[c.key] || undefined,
              ...(() => {
                // 상태 색 위에 칸 꾸밈 — 프로젝트 행과 같은 순서(상태 색이 먼저). 글 없는 줄에도 칠할 수 있다 (2026-11-30).
                const own = freeStyleAt.get(entry.pos)?.[c.key]
                // 열 꾸밈(가운데 정렬 등)도 프로젝트 행처럼 — 빠져 있어 진행 상태 칸이 왼쪽으로 붙었다 (팀장님 2026-11-30).
                const st = mergeStyle(freeCf(c), stateStyleFor(entry.values.pmState, c.key, columnOrder, stateDefs), own, c.style)
                const style = toCellStyle(st)
                // 직접 입력한 행(글·꾸밈이 있는 줄): 오른쪽 끝에 회색 띠 — 프로젝트 행과 구분 (팀장님 2026-11-30).
                if (ci === columns.length - 1 && freeLive.has(entry.pos)) {
                  ;(style as { border?: unknown }).border = { ...((style as { border?: object }).border ?? {}), right: FREE_BAND }
                }
                const who = c.spec.kind === 'picker' && !st.fg ? personColor(entry.values[c.key] ?? '', entry.values[`tid:${c.spec.source === 'rv' ? 'rv' : 'tr'}`]) : undefined
                if (who) (style as { color?: string }).color = who
                return Object.keys(st).length > 0 || ci === columns.length - 1 || who ? { style, inner: innerStyle(st) } : {}
              })(),
              // 직접 입력한 행의 PRCODE 도 그 프로젝트 화면으로 (팀장님 2026-11-26) — 누를 때 코드로 찾는다.
              ...(c.key === 'prjCode' && (entry.values.prjCode ?? '').trim()
                ? {
                    href: `/projects?q=${encodeURIComponent((entry.values.prjCode ?? '').trim())}`,
                    internal: true,
                    onNavigate: () => void openProjectByCode((entry.values.prjCode ?? '').trim()),
                  }
                : {}),
              onMenu: (x: number, y: number) => setColMenu({ key: c.key, x, y, jobId: null, rowId: entry.id }),
              // 임의 입력 행(업체명을 적은 줄): 행ID 자동 — 프로젝트 행과 한 줄 번호, 업체명을 지우면 사라진다 (팀장님 2026-11-30).
              ...(c.key === 'rowNo' && entry.rowNo !== undefined
                ? {
                    text: String(entry.rowNo),
                    raw: String(entry.rowNo),
                    nonEditable: true,
                    tooltip: '임의 입력 행 — 업체명을 적으면 행ID 가 자동으로 붙습니다',
                  }
                : {}),
            }),
          ),
        }
      }
      if (entry.kind === 'month') {
        /*
         * 월별 머리행 (팀장님 2026-12-07): 색은 라벨 ⚙ 에서, 행 통합은 하지 않되 세로 열 줄은 숨긴다(좌우 테두리를 바탕색으로).
         * 연월 글자는 늘 I열 가운데 — 정렬 명령은 이 행에 닿지 않는다(행 id 'm:' 는 꾸밈 대상이 아니고, 열 꾸밈도 쓰지 않음).
         */
        const bg = (entry.labelId ? spanById.get(entry.labelId)?.label.monthColor : null) || MONTH_COLOR
        const fg = textOn(bg)
        const hide = { color: bg, width: '1px', style: 'solid' }
        const at = Math.min(MONTH_LABEL_COL, columns.length - 1)
        return {
          rowId: entry.id,
          reorderable: false,
          cells: columns.map(
            (_c, i): SheetCell => ({
              type: 'sheet',
              text: i === at ? entry.label : '',
              nonEditable: true,
              ...(i === at && entry.month ? { fold: { open: entry.open !== false, onToggle: () => setFold(entry.month!, entry.open === false) } } : {}),
              style: { background: bg, color: fg, border: { left: hide, right: hide } } as CellStyle,
              inner: { fontWeight: 700, justifyContent: 'center', textAlign: 'center' },
            }),
          ),
        }
      }
      const { row } = entry
      const ctx = { columns, cells, merged: entry.merged, inGroup: entry.inGroup && entry.groupRole !== 'start', rowNo: entry.rowNo, overrides, names }
      const doneRow = isClosedState(row.pmState, stateDefs)
      const read = (key: string) => {
        const col = columnOf(key) ?? FIXED_COLUMNS.map((s) => ({ key: s.key, label: s.label, width: s.width, spec: s, style: {} })).find((c) => c.key === key)
        if (!col) return { raw: '', shown: '' }
        const v = cellValue(row, col, { ...ctx, cells: viewCells, overrides: viewOverrides }, null)
        return { raw: v.raw, shown: v.shown }
      }
      const isGroupMarker = entry.groupRole !== null
      const highlighted = flash === row.jobId
      const changed = changedSet(entry)

      return {
        rowId: row.jobId,
        reorderable: !reordered,
        cells: columns.map((column, ci): SheetCell => {
          const own = cells.get(cellKey(row.jobId, column.key))
          const manual = mergeStyle(own?.style, row.rowStyle, column.style)
          const v = cellValue(row, column, { ...ctx, cells: viewCells, overrides: viewOverrides }, null)
          let found: string | null = null
          if (column.spec.defaultCf === 'date') found = dayState(v.raw, now)
          else if (column.spec.defaultCf === 'hour') found = hourState(read(column.spec.pairDate ?? '').raw, v.raw, now)
          else if (column.spec.source === 'custom') found = dayState(v.raw, now)
          const state = found === 'today' || found === 'past' || found === 'now' ? found : null
          const cf = conditionalStyle({
            rules,
            colKey: column.key,
            read,
            defaultKind: column.spec.defaultCf ?? (column.spec.source === 'custom' ? 'date' : null),
            defaultState: doneRow ? null : state,
            defaults: defaultsOn,
            now,
            labels: condLabels,
          })
          const stateStyle = stateStyleFor(row.pmState, column.key, columnOrder, stateDefs)
          let style = mergeStyle(column.key === 'pmState' ? keepDropdownColor(cf, stateStyle) : cf, stateStyle, manual)
          const groupColor = labelColorOf(entry.label?.id)
          if (isGroupMarker) style = mergeStyle({ bg: groupColor, fg: textOn(groupColor), bold: true }, style)
          const appendable = APPEND_KEYS.has(column.key)
          const extra = appendable ? extraOf(row.jobId, column.key) : ''
          const editable = appendable || isEditable(column, row)
          const po = column.spec.source === 'tr' ? row.tr : column.spec.source === 'rv' ? row.rv : null
          const cellStyle = toCellStyle(style, {
            groupEdge: entry.inGroup ? (ci === 0 ? 'l' : ci === columns.length - 1 ? 'r' : null) : null,
            groupTop: entry.groupRole === 'start',
            groupBottom: entry.groupRole === 'end',
            color: groupColor,
          })
          if (highlighted) cellStyle.background = '#fff59d'
          if (column.spec.kind === 'picker' && !style.fg) {
            const g = column.spec.source === 'rv' ? 'rv' : 'tr'
            const tid = sheetOverride(row, `${g}Tid`) ?? (po && v.raw.trim() === (po.tranName ?? '').trim() ? po.translatorId : null)
            const who = personColor(v.raw, tid)
            if (who) (cellStyle as { color?: string }).color = who
          }
          const isChanged = changed.has(column.key)
          if (isChanged) {
            cellStyle.background = CHANGED_BG
            ;(cellStyle as { border?: unknown }).border = { left: CHANGED_BORDER, right: CHANGED_BORDER, top: CHANGED_BORDER, bottom: CHANGED_BORDER }
          }
          const baseInner = innerStyle(style)
          // 프로젝트와 연동된 행: 행ID 글자를 파란색으로 — 직접 입력한 행과 구별 (팀장님 2026-12-01).
          if (column.key === 'rowNo') baseInner.color = '#1a73e8'
          const inner = isChanged
            ? {
                ...baseInner,
                fontWeight: 700,
                textDecoration: 'underline',
                fontSize: `calc(${String((style.size ?? DEFAULT_SIZE) + 3)}px * var(--pm-zoom, 1))`,
              }
            : baseInner
          return {
            type: 'sheet',
            text: v.shown,
            // 덧붙일 수 있는 열은 입력기에 덧붙인 글만 띄운다 — 원래 글자는 고칠 수 없다.
            raw: appendable ? extra : v.raw,
            // 입력할 때 원래 글자를 입력란 앞에 보인다 (팀장님 2026-11-30).
            prefix: appendable && v.shown ? v.shown : undefined,
            extra: extra || undefined,
            onCopyText: column.key === 'path' && v.shown.trim() ? () => copyText(v.shown.trim()) : undefined,
            // 영업 정산 칸: 선결제 소진이면 '선결제 소진·코드' — 코드를 누르면 장부 (팀장님 2026-12-03).
            prepay:
              column.key === 'settle' && row.prepays?.length
                ? { codes: row.prepays, onOpen: setLedgerOf, partial: prepayUse(row) === 'partial' }
                : undefined,
            href: v.href,
            internal: v.internal,
            onNavigate: (href) => void navigate(href),
            note: own?.note ?? undefined,
            tooltip: isChanged
              ? '다른 사람이 바꾼 칸입니다 — 눌러서 확인'
              : appendable
                ? `${v.shown}${extra ? `\n덧붙인 글(시트에만): ${extra}` : ''}\n(글을 쳐서 덧붙일 수 있습니다 — 프로젝트에는 반영되지 않습니다)`
                : v.tooltip,
            nonEditable: !editable,
            choices:
              column.key === 'pmState'
                ? stateNames
                : column.key === 'jobState'
                  ? JOB_STATES.map((o) => o.value)
                  : column.key === 'prjPmName'
                    ? pmChoices
                    : undefined,
            // 진행 상태·업무는 한 번 눌러 바로 목록을 연다 (팀장님 2026-11-25, 업무 2026-11-26). 업무를 더블클릭하면 직접 입력.
            onQuickPick:
              column.key === 'pmState' && editable
                ? (x: number, y: number) => setStateMenu({ jobId: row.jobId, x, y })
                : column.key === 'jobState' && editable
                  ? // 영업 시트 진행 상태: 한 번 눌러 바로 목록 (팀장님 2026-12-15 — 더블클릭 뒤 목록을 또 누르던 것 대신).
                    (x: number, y: number) => setJobStateMenu({ rowId: row.jobId, x, y })
                : column.key === 'task' && editable
                  ? (x: number, y: number) => setTaskMenu({ jobId: row.jobId, x, y })
                  : column.key === 'settle'
                    ? () => setBillingOf(row.projectId)
                    : undefined,
            placeholder: column.spec.kind === 'picker' && po ? '미지정' : undefined,
            // 번역가·감수자: 더블클릭하면 찾기 입력기, 오른쪽 단추는 발행 / 보기 / 변경 (팀장님 2026-11-26).
            person: column.spec.kind === 'picker' ? { jobId: row.jobId, which: column.spec.source === 'rv' ? 'rv' : 'tr' } : undefined,
            // 청구 칸 오른쪽 [청구] — 프로젝트 상세의 [청구] 와 같은 창 (팀장님 2026-12-04 2차).
            onOpen:
              column.spec.kind === 'picker'
                ? isOtherIssued(row, column.spec.source === 'rv' ? 'rv' : 'tr')
                  ? () => onNotice('다른 행에서 PO 를 발행한 칸입니다. 해제하려면 칸을 우클릭해 \'타 발행 해제\' 를 누르세요.')
                  : () => openPoFor(row, column.spec.source === 'rv' ? 'rv' : 'tr')
                : column.key === 'bill' && row.projectId
                  ? () => setRequestOf({ projectId: row.projectId, prjCode: row.prjCode ?? null })
                  : undefined,
            openLabel:
              column.spec.kind === 'picker'
                ? isOtherIssued(row, column.spec.source === 'rv' ? 'rv' : 'tr')
                  ? '타 발행'
                  : { issue: '발행', change: '변경', view: '보기' }[personAction(row, column.spec.source === 'rv' ? 'rv' : 'tr')]
                : column.key === 'bill'
                  ? '청구'
                  : undefined,
            openMuted: column.spec.kind === 'picker' && isOtherIssued(row, column.spec.source === 'rv' ? 'rv' : 'tr'),
            // 승인된 PO 의 [보기] 는 옅은 파랑 (팀장님 2026-12-02).
            openApproved:
              column.spec.kind === 'picker' &&
              personAction(row, column.spec.source === 'rv' ? 'rv' : 'tr') === 'view' &&
              poOfGroup(row, column.spec.source === 'rv' ? 'rv' : 'tr')?.approved === true,
            style: cellStyle,
            inner,
            wrap: style.wrap === 'wrap' || style.wrap === 'clip' ? style.wrap : null,
            onMenu: (x: number, y: number) => setColMenu({ key: column.key, x, y, jobId: row.jobId, rowId: row.jobId }),
            // 통합 행: 행ID 숫자 뒤 'M' — 누르면 통합 해제 (팀장님 2026-11-25).
            badge:
              column.key === 'rowNo' && entry.merged.length > 0
                ? {
                    text: 'M',
                    title: `통합 행 — ${[row, ...entry.merged].map((r) => names.name(r.elang)).filter(Boolean).join('·')} (누르면 통합 해제)`,
                    onClick: () => void unmergeHeads([row.jobId]),
                  }
                : undefined,
            // 납품일: 마우스를 올리면 ‹ › — 실제 작업 납기를 하루씩 옮긴다.
            step:
              column.key === 'jobEday' && editable && v.raw
                ? { title: '납품일', faint: true, onPrev: () => void shiftDay(row, entry.merged, column, -1), onNext: () => void shiftDay(row, entry.merged, column, 1) }
                : column.key === 'pmState' && editable
                  ? { title: '진행 상태', faint: true, prevTitle: '이전 상태로', nextTitle: '다음 상태로', onPrev: () => cycleState(row, -1), onNext: () => cycleState(row, 1) }
                : (column.key === 'trEday' || column.key === 'rvEday') && editable
                  ? // 번역본·감수본 도착일도 ‹ › (팀장님 2026-11-26). 비어 있으면 오늘을 기준으로 하루 앞·뒤.
                    { title: column.label, faint: true, onPrev: () => void shiftDay(row, [], column, -1, today), onNext: () => void shiftDay(row, [], column, 1, today) }
                  : undefined,
            stepShown: focus?.jobId === row.jobId && focus.colKey === column.key,
          }
        }),
      }
    })

    /* 자동 줄바꿈 칸이 있는 행은 글자가 다 보이도록 높인다 (글자 폭은 대략 — 한글 12px, 그 밖 7px). */
    /* 라벨 행 꾸밈 (팀장님 2026-11-30): 테두리, 시작·끝 행 색, 추가 행 ID 와 +, 시작 행의 상태·합계·⚙ 칸. */
    const labeledRows: Row<GridCell>[] = renderRows.map((r, i) => {
      const entry = entries[i]
      const l = entry && (entry.kind === 'data' || entry.kind === 'free') ? entry.label : undefined
      const span = l ? spanById.get(l.id) : undefined
      if (!entry || !l || !span) return r
      const free = entry.kind === 'free'
      const slot = entry.kind === 'free' ? entry.id : entry.kind === 'data' ? entry.row.jobId : ''
      return {
        ...r,
        cells: r.cells.map((cell, ci) => {
          let out = cell as SheetCell
          const key = columns[ci]?.key ?? ''
          if (free) {
            // 작업 행은 이미 묶음 테두리·색이 있다 — 직접 입력한 행에만 더한다.
            const lc = labelColorOf(l.id)
            out = { ...out, style: withGroupEdges(out.style, { l: ci === 0, r: ci === columns.length - 1, t: l.role === 'start', b: l.role === 'end' }, lc) }
            if (l.role === 'start' || l.role === 'end') {
              out = { ...out, style: { ...(out.style ?? {}), background: lc, color: textOn(lc) }, inner: { ...(out.inner ?? {}), fontWeight: 700 } }
            }
            if (l.role === 'end') {
              out = {
                ...out,
                // 글 없이 띠만 — 반 높이 경계선 (팀장님 2026-12-01). 이름은 마우스를 올리면.
                text: '',
                tooltip: '별도관리 프로젝트(끝)',
                raw: '',
                nonEditable: true,
                person: undefined,
                onOpen: undefined,
                openLabel: undefined,
                step: undefined,
                onQuickPick: undefined,
                choices: undefined,
              }
            }
            if (l.role === 'item' && key === 'rowNo') {
              const id = itemIdOf(span, slot)
              out = {
                ...out,
                text: id,
                raw: id,
                nonEditable: true,
                badge: { text: '+', title: '아래에 행 추가 (이 행을 복사 — 업체명은 작업명)', onClick: () => void addItemBelow(slot), hover: true },
              }
            }
          }
          if (l.role === 'start') {
            const o = labelStartCell(span, key, ci)
            if (o) out = { ...out, ...o }
            if (ci === 0 && !out.tooltip) out = { ...out, tooltip: '별도관리 프로젝트(시작)' }
          }
          return out
        }),
      }
    })

    const sizedRows: Row<GridCell>[] = labeledRows.map((r) => {
      let lines = 1
      r.cells.forEach((cell, ci) => {
        const c = cell as SheetCell
        // 여러 줄 칸 (정산 칸은 2026-12-04 2차부터 한 줄 — [선]·정산상태).
        if (c.multiline) lines = Math.max(lines, c.text ? c.text.split('\n').length : 1)
        if (!c.text) return
        // 줄바꿈(\n)이 든 칸은 서식과 상관없이, 자동 줄바꿈 칸은 칸 폭에 접히는 줄까지 센다 (팀장님 2026-12-22).
        const width = Math.max(20, (columns[ci]?.width ?? 100) - 12)
        lines = Math.max(lines, visualLines(c.text, width, c.wrap === 'wrap'))
      })
      // 끌어서 정한 높이(view.rowHeights)는 글이 다 보이는 높이 아래로 못 내려간다 (자동 높이 우선).
      const h = finalRowHeight(rowH, lines, prefs.view?.rowHeights?.[String(r.rowId)], z)
      // 별도관리 프로젝트(끝) 줄은 행이 아니라 경계선처럼 — 보통 행의 1/4 높이(반에서 다시 반, 팀장님 2026-12-01), 글 없이 띠만.
      if (isLabelEndRow(String(r.rowId))) return { ...r, height: Math.max(4, Math.round(rowH / 4)) }
      // 구분선 줄은 선 높이만큼 높인다 — 선은 그 줄 위 가장자리에 (팀장님 2026-11-30).
      return { ...r, resizable: true, height: dividerAt.has(String(r.rowId)) ? h + Math.round(DIVIDER_H * z) : h }
    })
    return { renderRows, sizedRows }
  }
  const visibleColumns = columns
  const visibleEntries = shownEntries
  const { renderRows, sizedRows } = paintRows(columns, visibleEntries)
  /** 행 머리 번호 — 끝 경계선 줄은 행이 아니므로 세지 않는다. */
  const headNos: (number | null)[] = (() => {
    let n = 0
    return sizedRows.map((r) => (isLabelEndRow(String(r.rowId)) ? null : ++n))
  })()

  /** 완료 업무에서 온 행 — 행 전체를 굵은 분홍 테두리로 두른다 (팀장님 2026-12-15). 행 머리 칸(0)은 빼고. */
  const markLanded = (rows: Row<GridCell>[]): Row<GridCell>[] => {
    if (landedIds.size === 0) return rows
    return rows.map((r) => {
      if (!landedIds.has(String(r.rowId))) return r
      const last = r.cells.length - 1
      return {
        ...r,
        cells: r.cells.map((cell, ci) => {
          if (ci === 0) return cell
          const c = cell as SheetCell
          const st = (c.style ?? {}) as CellStyle & { border?: Record<string, unknown> }
          const border = { ...(st.border ?? {}), top: LANDED_BORDER, bottom: LANDED_BORDER, ...(ci === 1 ? { left: LANDED_BORDER } : {}), ...(ci === last ? { right: LANDED_BORDER } : {}) }
          return { ...c, style: { ...st, border } as CellStyle, tooltip: c.tooltip ?? '완료 업무에서 온 행 — 누르면 강조가 사라집니다' } as GridCell
        }),
      }
    })
  }

  /** 행 머리(1·2·3) — 화면 순서 번호. 행 고르기·끌어 옮기기, 우클릭으로 행 추가·삭제. */
  const baseRows: Row<GridCell>[] = sizedRows.map((r, i) => {
    const id = String(r.rowId)
    const data = rowById.get(id)
    const pending = data?.rehandoverId ? '재인계 확인 대기 — 바뀐 칸을 확인하면 재인계도 확인됩니다' : undefined
    if (headNos[i] === null) {
      const band: SheetCell = {
        type: 'sheet',
        text: '',
        nonEditable: true,
        tooltip: '별도관리 프로젝트(끝) — 우클릭: 라벨 메뉴',
        // 행 머리 칸은 칠하지 않는다 — 띠는 시트 칸에만 (팀장님 2026-12-01).
        style: { background: '#F8F9FA' },
      }
      return { ...r, cells: [band, ...r.cells] }
    }
    const head: SheetCell = {
      type: 'sheet',
      text: `${String(headNos[i])}${data?.rehandoverId ? ' ↻' : ''}`,
      nonEditable: true,
      tooltip: pending ?? '우클릭: 행 추가·삭제',
      style: { background: data?.rehandoverId ? '#FCE8E6' : '#F8F9FA', color: '#5F6368' },
      inner: { justifyContent: 'center', textAlign: 'center', fontSize: `calc(11px * var(--pm-zoom, 1))` },
      onMenu: id.startsWith('m:') ? undefined : (x: number, y: number) => setRowMenu({ rowId: id, x, y }),
    }
    const cells: GridCell[] = [head, ...r.cells]
    // 구분선: 칸마다 시트 왼쪽 끝부터의 거리만큼 밀어 그려 한 줄로 잇는다. 머리 칸에 ⚙ (구역 라벨 순서).
    const line = dividerAt.get(id)
    if (line) {
      const h = Math.round(DIVIDER_H * z)
      let x = 0
      return {
        ...r,
        cells: cells.map((cell, ci) => {
          const c = cell as SheetCell
          const bg = dividerBackground(line.style, x, z)
          x += gridColumns[ci]?.width ?? 0
          const out: SheetCell = { ...c, inner: { ...(c.inner ?? {}), ...bg, boxSizing: 'border-box', padding: `${String(h)}px 5px 0` } }
          if (ci > 0) return out
          return {
            ...out,
            tooltip: '구분선 — ⚙: 구분선 아래 별도 관리 프로젝트 순서 · 우클릭: 무늬 바꾸기·삭제',
            badge: { text: '⚙', title: '구분선 아래 별도 관리 프로젝트 순서', onClick: (px: number, py: number) => setZonePanel({ x: px, y: py, slot: id }) },
          }
        }),
      }
    }
    // 정렬·필터 중에는 선이 없으니 구역(구분선 아래) 행에 구분선 색 테두리 (팀장님 2026-11-30).
    const entry = visibleEntries[i]
    if (dividers.length > 0 && (sort || Object.values(filters).some((v) => v.length > 0)) && entry?.kind === 'data' && zoneSlots.has(entry.row.jobId)) {
      // 그 행이 들어 있는 구역(자리 위의 가장 가까운 구분선)의 색.
      const at = layout.posOf.get(entry.row.jobId) ?? 0
      const color = DIVIDER_COLOR[[...dividers].reverse().find((d) => d.row.pos < at)?.style ?? dividers[0]!.style]
      return {
        ...r,
        cells: cells.map((cell, ci) => {
          const c = cell as SheetCell
          return { ...c, style: withGroupEdges(c.style, { l: ci === 0, r: ci === cells.length - 1, t: true, b: true }, color, '2px') }
        }),
      }
    }
    return { ...r, cells }
  })
  // 남는 수식 — 저장한 글과, 화면 주소로 푼 글.
  const formulaOf = (rowId: string, colKey: string): string | null => {
    const stored = isFreeRowId(rowId)
      ? (freeRows.find((f) => f.pos === freePosOf(rowId))?.values[colKey] ?? '')
      : (overrides.get(cellKey(rowId, colKey)) ?? cells.get(cellKey(rowId, colKey))?.value ?? '')
    return isLive(stored) ? stored : null
  }
  const shownNo = new Map(baseRows.map((r, i) => [liveId(String(r.rowId)), headNos[i] ?? null]))
  const knownRows = new Set(liveOrder)
  const shownFormula = (stored: string): string =>
    decodeFormula(
      stored,
      (key) => {
        const i = columns.findIndex((c) => c.key === key)
        return i >= 0 ? i : allKeys.some((c) => c.key === key) ? 'hidden' : undefined
      },
      (id) => shownNo.get(id) ?? (knownRows.has(id) ? 'hidden' : undefined),
    )
  // 칸마다 주소(수식에서 눌러 넣기)와 링크 — 직접 추가한 열의 수식에서 같은 행은 [열 이름] (2026-12-08).
  const gridRows: Row<GridCell>[] = baseRows.map((r, i) => {
    const id = String(r.rowId)
    const no = headNos[i]
    if (no == null || (!rowById.has(id) && !isFreeRowId(id))) return r
    const sameRow = !!cellAt && cellAt.rowId === id && !isFreeRowId(id) && isCustomKey(cellAt.colKey)
    return {
      ...r,
      cells: r.cells.map((cell, ci) => {
        const column = columns[ci - 1]
        if (!column || cell.type !== 'sheet') return cell
        const own = ownStyleOf(id, column.key)
        const formula = formulaOf(id, column.key)
        return {
          ...(cell as SheetCell),
          ...(formula ? { raw: shownFormula(formula), tooltip: liveValue(liveId(id), column.key).error ?? (cell as SheetCell).tooltip } : {}),
          addrA1: `${columnLetter(ci - 1)}${String(no)}`,
          pos: `${id}|${column.key}`,
          addr: sameRow ? `[${column.label}]` : `${columnLetter(ci - 1)}${String(no)}`,
          linkStored: own.link ?? null,
          linkText: own.linkText ?? null,
          onLinkEdit: () => openCellLinkDialog(id, column.key),
          onLinkRemove: (url: string) => removeCellLink(id, column.key, url),
          // 수식이 든 칸은 편집창을 연다 — 달력으로 고르면 수식이 말없이 지워진다.
          onDatePick:
            column.spec.kind === 'date' && !formula
              ? () => {
                  const anchor = gridBox.current?.querySelector<HTMLElement>('.rg-cell-focus')
                  if (anchor) setDatePick({ rowId: id, colKey: column.key, anchor })
                }
              : undefined,
        } as GridCell
      }),
    }
  })

  /* 행·열 숨기기 (팀장님 2026-12-16, 내 화면에만). 작업 행은 view.hiddenRows, 빈 줄은 그 줄의 hide.
     행 번호·수식·합계는 숨긴 행까지 센 그대로이고 그리기에서만 뺀다. */
  const hiddenJobRows = new Set(prefs.view?.hiddenRows ?? [])
  const isHiddenRow = (id: string) => (isFreeRowId(id) ? !!freeAt(id)?.hide : hiddenJobRows.has(id))

  const saveHidden = async (label: string, ids: readonly string[], hide: boolean) => {
    const before = prefs.view ?? {}
    const jobs = new Set(before.hiddenRows ?? [])
    let free = freeRows.map((r) => ({ ...r }))
    for (const id of ids) {
      if (!isFreeRowId(id)) {
        if (hide) jobs.add(id)
        else jobs.delete(id)
        continue
      }
      const pos = freePosOf(id)
      let row = free.find((r) => r.pos === pos)
      if (!row) {
        if (!hide) continue
        row = { pos, values: {} }
        free.push(row)
      }
      if (hide) row.hide = true
      else delete row.hide
    }
    free = liveFreeRows(free).sort((a, b) => a.pos - b.pos)
    const next = { ...before, hiddenRows: [...jobs], freeRows: free }
    await savePref('view', next)
    const was = { hiddenRows: before.hiddenRows ?? [], freeRows }
    pushHistory({
      label,
      undo: async () => latest.current?.savePref('view', { ...(latest.current.prefs.view ?? {}), ...was }),
      redo: async () => latest.current?.savePref('view', { ...(latest.current.prefs.view ?? {}), hiddenRows: next.hiddenRows, freeRows: next.freeRows }),
    })
  }
  const showRows = (ids: readonly string[]) => void saveHidden('숨긴 행 보이기', ids, false)
  const hideFromView = async (ids: readonly string[]) => {
    const list = ids.filter((id) => !isLabelEndRow(id))
    if (list.length === 0) return
    if (gridRows.every((r) => isHiddenRow(String(r.rowId)) || list.includes(String(r.rowId)))) return onError('모든 행을 숨길 수는 없습니다.')
    await saveHidden(list.length > 1 ? `행 ${String(list.length)}개 숨기기` : '행 숨기기', list, true)
    onNotice(`행 ${String(list.length)}개를 숨겼습니다. 행 번호의 화살표를 누르면 다시 보입니다.`)
  }

  /* 셀 합치기 (팀장님 2026-12-16) — 정렬·필터 중에는 풀어서 보인다. */
  const merged = !reordered && !Object.values(filters).some((v) => v.length > 0)
  const mergeAt = (rowId: string, key: string) =>
    merged ? readMerge(isFreeRowId(rowId) ? freeAt(rowId)?.merges?.[key] : prefs.view?.merges?.[`${rowId}|${key}`]) : null

  /** 합친 것을 바꿔 저장 — `clear` 칸들에서 시작하던 합치기는 지우고 `set` 을 적는다. */
  const saveMerges = async (label: string, clear: { rows: readonly string[]; cols: readonly string[] }, set: { row: string; col: string; value: string } | null) => {
    const before = prefs.view ?? {}
    const jobs = { ...(before.merges ?? {}) }
    const free = freeRows.map((r) => ({ ...r, merges: { ...(r.merges ?? {}) } }))
    const freeRow = (id: string) => {
      const pos = freePosOf(id)
      let row = free.find((r) => r.pos === pos)
      if (!row) {
        row = { pos, values: {}, merges: {} }
        free.push(row)
      }
      return row
    }
    for (const r of clear.rows) {
      for (const c of clear.cols) {
        if (isFreeRowId(r)) delete free.find((f) => f.pos === freePosOf(r))?.merges[c]
        else delete jobs[`${r}|${c}`]
      }
    }
    if (set) {
      if (isFreeRowId(set.row)) freeRow(set.row).merges[set.col] = set.value
      else jobs[`${set.row}|${set.col}`] = set.value
    }
    const next = { merges: jobs, freeRows: liveFreeRows(free).sort((a, b) => a.pos - b.pos) }
    const was = { merges: before.merges ?? {}, freeRows }
    await savePref('view', { ...before, ...next })
    pushHistory({
      label,
      undo: async () => latest.current?.savePref('view', { ...(latest.current.prefs.view ?? {}), ...was }),
      redo: async () => latest.current?.savePref('view', { ...(latest.current.prefs.view ?? {}), ...next }),
    })
  }

  /** 지금 고른 범위를 합치는 동작 — 누른 칸이 그 범위 안이고 두 칸 이상일 때만. */
  const mergeTarget = (rowId: string, key: string) => {
    if (!merged) return null
    for (const range of selection.ranges) {
      const rows = range.rows.map((r) => String(r.rowId))
      const cols = range.columns.map((c) => String(c.columnId))
      if (!rows.includes(rowId) || !cols.includes(key)) continue
      const m = mergeOfSelection(gridRows.map((r) => String(r.rowId)), columns.map((c) => c.key), rows, cols)
      if (m && !m.rows.some(isLabelEndRow)) return m
    }
    return null
  }

  const hiddenSet = new Set(gridRows.map((r) => String(r.rowId)).filter(isHiddenRow))
  const spanRows = applyMerges(gridRows, [RH, ...columns.map((c) => c.key)], mergeAt, { rows: freezeRows, cols: freezeCols })
  const foldedDone = new Set(spans.filter((sp) => sp.label.hideDone && !sp.label.doneOpen).flatMap(doneRowsOf))
  const viewRows: Row<GridCell>[] = applyRowHide(spanRows, hiddenSet, showRows, foldedDone)
  const gridIndex = new Map(viewRows.map((r, i) => [String(r.rowId), i]))

  /* 숨긴 열 화살표 — 열 글자 줄에. */
  const everyColumn = buildColumns({ ...(prefs.columns ?? {}), hidden: [] }, mode).map((c) => c.key)
  const shownKeys = new Set(columns.map((c) => c.key))
  const colGaps = hiddenGaps(everyColumn, (k) => !shownKeys.has(k))
  const showCols = (keys: readonly string[]) => {
    const pref = prefs.columns ?? {}
    const next = { ...pref, hidden: (pref.hidden ?? []).filter((k) => !keys.includes(k)) }
    void savePref('columns', next).then(() =>
      pushHistory({
        label: '숨긴 열 보이기',
        undo: async () => latest.current?.savePref('columns', pref),
        redo: async () => latest.current?.savePref('columns', next),
      }),
    )
  }
  const lettersShown: Row<GridCell> = {
    ...lettersRow,
    cells: lettersRow.cells.map((cell, i) => {
      const key = columns[i - 1]?.key
      const left = key ? colGaps.before.get(key) : undefined
      const right = key ? colGaps.after.get(key) : undefined
      if (!left && !right) return cell
      return { ...(cell as SheetHeaderCell), gapLeft: left ? () => showCols(left) : undefined, gapRight: right ? () => showCols(right) : undefined }
    }),
  }

  /**
   * 엑셀 다운로드 (팀장님 2026-12-09) — 지금 시트 한 장: 숨긴 열·필터로 가린 행까지 모두 넣고 엑셀에서도 숨긴 채로,
   * 서식·열 폭·행 높이·틀 고정 그대로, 조건부 서식은 칠해진 결과 색. 구분선은 그 행 위 굵은 선으로.
   */
  const downloadXlsx = async () => {
    const { downloadSheetXlsx } = await import('@/shared/sheetXlsx')
    const allColumns = buildColumns({ ...(prefs.columns ?? {}), hidden: [] }, mode)
    const hiddenKeys = new Set(columns.length === allColumns.length ? [] : allColumns.filter((c) => !columns.some((v) => v.key === c.key)).map((c) => c.key))
    const filtering = Object.values(filters).some((v) => v.length > 0)
    const allEntries = arrange(buildEntries({
      rows: sheet.rows,
      columns: allColumns,
      cells: viewCells,
      sort,
      filters: {},
      overrides: viewOverrides,
      decimalsOf,
      names,
      posOf: layout.posOf,
      freeRows: viewFree,
      blankTail: BLANK_TAIL,
      labelOf,
      monthlyLabels,
      unsorted: zoneSlots,
    }))
    const shownIds = new Set(sizedRows.map((r) => String(r.rowId)))
    const painted = applyMerges(paintRows(allColumns, allEntries).sizedRows, allColumns.map((c) => c.key), mergeAt)
    const head = allColumns.map(
      (c): SheetHeaderCell => ({
        type: 'sheetHeader',
        text: c.label,
        inner: innerStyle({ ...c.style, size: DEFAULT_SIZE, align: 'center' }),
        style: { ...toCellStyle(c.style), background: isCustomKey(c.key) ? CUSTOM_HEADER_BG : HEADER_BG },
      }),
    )
    const rows = [
      { height: rowH, cells: head as XCellIn[] },
      ...painted.map((r) => {
        const id = String(r.rowId)
        let cells = r.cells as XCellIn[]
        const line = dividerAt.get(id)
        if (line) {
          const divider = DIVIDER_COLOR[line.style]
          cells = cells.map((c) => ({ ...c, style: { ...(c.style ?? {}), border: { ...((c.style?.border as Record<string, unknown>) ?? {}), top: { color: divider, width: '3px', style: 'solid' } } } }))
        }
        return { height: r.height, hidden: (filtering && !shownIds.has(id)) || isHiddenRow(id) || foldedDone.has(id), cells }
      }),
    ]
    await downloadSheetXlsx(xlsxFileName([mode === 'sales' ? '영업 업무 워크시트' : 'PM 업무 워크시트', sheet.staff.name]), {
      name: sheet.staff.name || (mode === 'sales' ? '영업 업무' : 'PM 업무'),
      zoom: z,
      origin: window.location.origin,
      columns: allColumns.map((c) => ({ width: Math.max(24, Math.round(c.width * z)), hidden: hiddenKeys.has(c.key) })),
      rows,
      freezeRows: 1 + Math.min(freezeRows, painted.length),
      freezeCols: Math.min(prefs.view?.freezeCols ?? 0, allColumns.length - 1),
    })
  }

  /*
   * 순간이동 버튼 (팀장님 2026-12-03) — 별도관리 프로젝트(라벨)의 시작 행이 화면 위에서 30% 지점(위쪽 70%)에 오게 굴린다.
   * 필터·정렬에 가려진 묶음이면 필터·정렬을 풀고 다시 그린 뒤에 굴린다(그때의 줄 위치로 — jumpNow 는 매번 새로 둔다).
   */
  /** 순간이동 목록 이름 — 시작 행의 PRCODE · 업체명 · 업체 담당 (담당이 비면 앞의 둘, 팀장님 2026-12-03). */
  const portalName = (sp: LabelSpan): string => {
    const r = rowById.get(sp.start)
    const v = r ? { prjCode: r.prjCode, cusCodeName: r.cusCodeName, cusMgrName: r.cusMgrName } : (freeAt(sp.start)?.values ?? {})
    return [v.prjCode, v.cusCodeName, v.cusMgrName].map((x) => (x ?? '').trim()).filter(Boolean).join(' · ') || labelName(sp)
  }
  const portalTargets: PortalTarget[] = spans.map((sp) => ({
    id: sp.id,
    name: portalName(sp),
    color: sp.label.color || GROUP_COLOR,
    hidden: !gridIndex.has(sp.start),
  }))
  const scrollToSlot = (slot: string): boolean => {
    const box = gridBox.current
    const at = gridIndex.get(slot)
    if (!box || at === undefined) return false
    const head = (lettersRow.height ?? rowH) + (headerRow.height ?? rowH)
    const top = head + viewRows.slice(0, at).reduce((n, r) => n + (r.height ?? rowH), 0)
    box.scrollTo({ top: Math.max(0, top - box.clientHeight * 0.3), behavior: 'smooth' })
    return true
  }
  const jumpNow = useRef<(slot: string) => boolean>(() => false)
  useEffect(() => {
    jumpNow.current = scrollToSlot
  })
  const jumpToLabel = (id: string) => {
    const span = spans.find((sp) => sp.id === id)
    if (!span) return
    if (isHiddenRow(span.start)) return showRows([span.start])
    if (scrollToSlot(span.start)) return
    setFilters({})
    setSort(null)
    onNotice('필터에 가려진 별도관리 프로젝트라 필터·정렬을 풀었습니다.')
    window.setTimeout(() => jumpNow.current(span.start), 80)
  }

  const highlights: Highlight[] = focus && flash ? [{ rowId: flash, columnId: focus.colKey, borderColor: '#FF6D01' }] : []

  /* ----------------------------------------------------------------------- */
  /* Today                                                                   */
  /* ----------------------------------------------------------------------- */

  const todayItems = sheet.rows
    .filter((r) => !r.mergedInto && !isClosedState(r.pmState, stateDefs))
    .flatMap((r) => {
      const items: { row: PmSheetRow; colKey: string; what: string }[] = []
      if (r.tr?.eday === today) items.push({ row: r, colKey: 'trEday', what: '번역본 도착' })
      if (r.rv?.eday === today) items.push({ row: r, colKey: 'rvEday', what: '감수본 도착' })
      if (r.jobEday === today) items.push({ row: r, colKey: 'jobEday', what: '납품' })
      return items
    })

  const goTo = (jobId: string, colKey: string) => {
    if (isHiddenRow(jobId)) showRows([jobId])
    if (!entries.some((e) => e.kind === 'data' && e.row.jobId === jobId)) {
      setFilters({})
      onNotice('필터에 가려진 행이라 필터를 풀었습니다.')
    }
    setFocusLocation({ rowId: jobId, columnId: colKey })
    setFocus({ jobId, colKey })
    setFlash(jobId)
    window.setTimeout(() => setFlash((f) => (f === jobId ? null : f)), 3000)
  }

  /* ----------------------------------------------------------------------- */
  /* Row operations                                                          */
  /* ----------------------------------------------------------------------- */

  const selectedRowIds = (): string[] => {
    const ids = new Set<string>(selection.rows)
    for (const c of selection.cells) ids.add(c.jobId)
    if (ids.size === 0 && focus) ids.add(focus.jobId)
    return [...ids]
  }

  /** [아카이빙] — PM 시트는 '납품 완료' 행, 영업 시트는 진행 상태 '완료' + 청구 '전체 청구 요청' 이상 (팀장님 2026-12-15). */
  const askArchive = () => {
    if (archiveCount > 0) {
      setArchiveAsk('cond')
      return
    }
    onNotice(
      mode === 'sales'
        ? "진행 상태가 '완료' 이고 청구가 '전체 청구 요청' 이상(전체 청구 요청 · 일부 발행 · 전체 발행)인 행이 없습니다."
        : "진행 상태가 '납품 완료' 인 행(별도관리 프로젝트는 시작 행이 '완료' 인 묶음)이 없습니다.",
    )
  }

  /** 일괄 완료 (팀장님 2026-12-23) — 인계일이 범위 안인 행을 '납품 완료' 로. 실행취소는 한 번에. */
  const runBulkDone = async (from: string, to: string) => {
    setBulkDoneOpen(false)
    const column = columnOf('pmState')
    if (!column) return
    const rows = [
      ...topJobs
        .filter((r) => isEditable(column, r))
        .map((r) => ({ id: r.jobId, day: isoToYmd(r.handoverAt), state: currentRaw(r, column), pos: null as number | null })),
      // 수식이 든 인계일은 계산한 값(viewFree)으로 본다.
      ...viewFree.map((f) => ({ id: freeRowId(f.pos), day: toYmd(f.values.handoverAt ?? '') ?? '', state: f.values.pmState ?? '', pos: f.pos as number | null })),
    ]
    const targets = bulkDoneTargets(rows, from, to, new Set(spans.flatMap((sp) => [sp.start, sp.end])))
    if (targets.length === 0) return onNotice('그 기간에 인계일이 있고 완료로 바꿀 행이 없습니다.')
    const ok = await askConfirm({
      title: '일괄 완료',
      message: `${String(targets.length)}개 행의 진행 상태를 '${BULK_DONE_STATE}' 로 바꿀까요?`,
      detail: `인계일 ${from} ~ ${to}. 작업 행은 프로젝트에도 반영됩니다. 바꾼 뒤 Ctrl+Z 로 되돌릴 수 있습니다.`,
      confirmLabel: '바꾸기',
      tone: 'warn',
    })
    if (!ok) return
    // 확인을 기다리는 동안 바뀌었을 수 있으므로 최신 화면의 함수로 쓴다.
    const cur = latest.current
    if (!cur) return
    setBulkDoneBusy(true)
    try {
      const free = targets.flatMap((t) => (t.pos === null ? [] : [{ pos: t.pos, before: t.state }]))
      const freeAfter = free.map((f) => ({ pos: f.pos, colKey: 'pmState', text: BULK_DONE_STATE }))
      if (free.length > 0) await cur.writeFree(freeAfter, false)
      const jobs = targets.flatMap((t) => {
        const row = t.pos === null ? cur.rowById.get(t.id) : undefined
        return row ? [{ row, column, text: BULK_DONE_STATE }] : []
      })
      const done = jobs.length > 0 ? await cur.applyValues(jobs, false) : []
      if (free.length + done.length === 0) return
      const freeBefore = free.map((f) => ({ pos: f.pos, colKey: 'pmState', text: f.before }))
      pushHistory({
        label: `일괄 완료 ${String(free.length + done.length)}행`,
        undo: async () => {
          if (freeBefore.length > 0) await latest.current?.writeFree(freeBefore, false)
          await replay(done.map((d) => ({ jobId: d.jobId, colKey: d.colKey, text: d.before })))
        },
        redo: async () => {
          if (freeAfter.length > 0) await latest.current?.writeFree(freeAfter, false)
          await replay(done.map((d) => ({ jobId: d.jobId, colKey: d.colKey, text: d.after })))
        },
      })
      onNotice(`${String(free.length + done.length)}개 행을 '${BULK_DONE_STATE}' 로 바꿨습니다.`)
    } finally {
      setBulkDoneBusy(false)
    }
  }

  const mergeRows = async () => {
    const ids = selectedRowIds()
    const ordered = entries.filter((e): e is DataEntry => e.kind === 'data' && ids.includes(e.row.jobId)).map((e) => e.row)
    const problem = mergeProblem(ordered)
    // 통합 조건 안내는 2초 뒤 저절로 사라진다 (팀장님 2026-12-02).
    if (problem) return onError(problem, 2000)
    const [head, ...rest] = ordered
    const before = slotsOf(layout.posOf, freeRows)
    const baseFree = freeRows
    // 통합하면 합쳐진 행의 자리를 지우고 아래 행을 끌어올린다 — 빈 줄이 남지 않게 (팀장님 2026-11-25).
    const merge = async () => {
      for (const r of rest) await patchPmRow({ staffId: ownerId, jobId: r.jobId, mergedInto: head!.jobId })
      await saveSlots(removeSlots(before, rest.map((r) => r.jobId)), baseFree, true)
      refresh()
    }
    try {
      await merge()
      onNotice(`${String(ordered.length)}개 행을 한 행으로 통합했습니다. (번역어: ${ordered.map((r) => names.name(r.elang)).join('·')})`)
      pushHistory({
        label: '행 통합',
        undo: async () => {
          for (const r of rest) await patchPmRow({ staffId: ownerId, jobId: r.jobId, mergedInto: null })
          await saveSlots(before, baseFree, true)
          refresh()
        },
        redo: merge,
      })
    } catch (err) {
      onError(messageOf(err))
    }
  }

  /** 라벨 수정을 저장하고 실행취소에 올린다 — 되돌리기는 그 전의 자리·빈 줄·라벨 전체로. */
  const commitLabels = async (name: string, next: { jobPos: Map<string, number>; freeRows: PmFreeRow[] }, nextLabels: PmLabel[]) => {
    const before = applySlots(slotsOf(layout.posOf, freeRows), freeRows)
    const beforeLabels = labels
    try {
      await saveLayout(next.jobPos, next.freeRows, nextLabels)
      refresh()
      pushHistory({
        label: name,
        undo: async () => latest.current?.saveLayout(before.jobPos, before.freeRows, beforeLabels, true).then(refresh),
        redo: async () => latest.current?.saveLayout(next.jobPos, next.freeRows, nextLabels, true).then(refresh),
      })
    } catch (err) {
      onError(messageOf(err))
    }
  }

  /** 추가 행의 + — 바로 아래에 그 행을 복사한 행 (업체명은 작업명, PO 연결은 빼고). */
  const addItemBelow = async (slot: string) => {
    if (slotEditBlocked()) return
    const span = spanContaining(spans, slot)
    const src = freeAt(slot)
    if (!span || !src) return
    const startJob = rowById.get(span.start)
    const values: Record<string, string> = { ...src.values }
    delete values['po:tr']
    delete values['po:rv']
    if (startJob?.jobName) values.cusCodeName = startJob.jobName
    const order = orderWith(slot)
    const at = order.indexOf(slot) + 1
    const added = { 'n:new': { values, ...(src.styles ? { styles: src.styles } : {}), label: { id: span.id, role: 'item' as const } } }
    await commitLabels('라벨 행 추가', layoutWith([...order.slice(0, at), 'n:new', ...order.slice(at)], freeRows, added), labels)
  }

  /** 통합 해제 — 풀린 행은 통합 행 바로 아래에 새 줄로 끼워 넣는다 (아래 행은 밀려 내려갈 뿐). */
  const unmergeHeads = async (headIds: string[]) => {
    const heads = headIds.filter((id) => sheet.rows.some((r) => r.mergedInto === id))
    if (heads.length === 0) return onError('통합된 행을 골라 주세요.')
    const before = slotsOf(layout.posOf, freeRows)
    const baseFree = freeRows
    const groups = heads.map((head) => ({ head, members: sheet.rows.filter((r) => r.mergedInto === head).map((r) => r.jobId) }))
    let order = before
    for (const g of groups) order = placeAfter(order, g.head, g.members)
    const after = order
    const unmerge = async () => {
      for (const g of groups) for (const id of g.members) await patchPmRow({ staffId: ownerId, jobId: id, mergedInto: null })
      await saveSlots(after, baseFree, true)
      refresh()
    }
    try {
      await unmerge()
      onNotice('통합을 풀었습니다. 풀린 행은 통합 행 바로 아래에 들어갔습니다.')
      // 통합 해제도 실행취소 (팀장님 2026-11-26) — 다시 통합하고 자리를 풀기 전으로.
      pushHistory({
        label: '통합 해제',
        undo: async () => {
          for (const g of groups) for (const id of g.members) await patchPmRow({ staffId: ownerId, jobId: id, mergedInto: g.head })
          await saveSlots(before, baseFree, true)
          refresh()
        },
        redo: unmerge,
      })
    } catch (err) {
      onError(messageOf(err))
    }
  }
  const unmergeRows = () => unmergeHeads(selectedRowIds())

  /* 행 머리 메뉴 — 행 추가·삭제. 작업(프로젝트 연결) 행은 지울 수 없다. */
  const slotOfRow = (rowId: string): number | null =>
    isFreeRowId(rowId) ? freePosOf(rowId) : (layout.posOf.get(rowId) ?? null)

  /** 행 머리에서 고른 행들 (우클릭한 행이 그 안에 있으면 고른 행 모두, 아니면 그 행만). */
  const rowsForMenu = (rowId: string): string[] => {
    const picked = new Set<string>()
    for (const range of selection.ranges) {
      const cols = range.columns.map((c) => String(c.columnId))
      if (!cols.includes(RH) && cols.length < columns.length) continue
      for (const r of range.rows) picked.add(String(r.rowId))
    }
    return picked.has(rowId) ? [...picked].filter((id) => id !== HEADER && id !== LETTERS && !id.startsWith('m:')) : [rowId]
  }

  /**
   * 행 추가가 몇 개를 넣을지 — 구글 스프레드시트처럼 고른 행 수만큼 (팀장님 2026-11-30). 행 머리로 고른 행이
   * 없으면 우클릭한 행을 품은 칸 범위의 행들도 센다.
   */
  const rowsForInsert = (rowId: string): string[] => {
    const base = rowsForMenu(rowId)
    if (base.length > 1) return base
    for (const range of selection.ranges) {
      const ids = range.rows.map((row) => String(row.rowId))
      if (ids.length < 2 || !ids.includes(rowId)) continue
      return ids.filter((id) => id !== HEADER && id !== LETTERS && !id.startsWith('m:'))
    }
    return base
  }

  /* [편집업무 등록] (팀장님 2026-12-29) — 내 업무의 작업 행·직접 입력 행. 구분선·라벨 시작/끝 줄은 뺀다. */
  /** 비고가 실제로 보이는 행 — 세로로 합친 칸에 가려졌으면 그 첫 행, 다른 열에 가려 비고가 안 보이면 null. */
  const remarkRowOf = (rowId: string): string | null => {
    const ids = gridRows.map((r) => String(r.rowId))
    const at = ids.indexOf(rowId)
    for (let i = at; i >= 0; i -= 1) {
      for (const column of columns) {
        const m = mergeAt(ids[i]!, column.key)
        if (m && i + m.h > at && m.cols.includes('remark')) return column.key === 'remark' ? ids[i]! : null
      }
    }
    return rowId
  }
  const canEditTask = (clicked: string): boolean => {
    const rowId = remarkRowOf(clicked)
    if (mode !== 'pm' || ownerId || !rowId) return false
    if (rowById.has(rowId)) return true
    const role = labelOf.get(rowId)?.role
    return isFreeRowId(rowId) && !dividerAt.has(rowId) && role !== 'start' && role !== 'end'
  }
  const openEditTask = (rowId: string) => {
    setRowMenu(null)
    setColMenu(null)
    setEditTaskRow(remarkRowOf(rowId))
  }
  /** 저장하는 순간의 비고를 다시 읽어 끼워 넣는다 — 진행 상태까지 한 번의 실행취소로 되돌아간다. */
  const addEditTask = (rowId: string, line: string, state: string | null) => {
    setEditTaskRow(null)
    if (isFreeRowId(rowId)) {
      const pos = freePosOf(rowId)
      const remark = insertEditTask(freeAt(rowId)?.values.remark ?? '', line)
      void writeFree([{ pos, colKey: 'remark', text: remark }, ...(state ? [{ pos, colKey: 'pmState', text: state }] : [])])
      return
    }
    const row = rowById.get(rowId)
    if (!row) return
    // 열을 숨겼어도 저장할 수 있게 전체 열에서 찾는다.
    const all = buildColumns({ ...(prefs.columns ?? {}), hidden: [] }, mode)
    const changes = [
      { key: 'remark', text: (column: SheetColumn) => insertEditTask(currentRaw(row, column), line) },
      ...(state ? [{ key: 'pmState', text: () => state }] : []),
    ].flatMap((c) => {
      const column = all.find((x) => x.key === c.key)
      return column ? [{ row, column, text: c.text(column) }] : []
    })
    void applyValues(changes)
  }

  const insertRows = async (rowId: string, below: boolean) => {
    setRowMenu(null)
    if (slotEditBlocked()) return
    const ids = rowsForInsert(rowId)
    const positions = ids.map(slotOfRow).filter((n): n is number => n !== null)
    if (positions.length === 0) return
    const at = below ? Math.max(...positions) + 1 : Math.min(...positions)
    const before = slotsOf(layout.posOf, freeRows)
    const baseFree = freeRows
    try {
      await saveSlots(insertSlots(before, at, ids.length), baseFree)
      refresh()
      pushHistory({
        label: '행 추가',
        undo: async () => {
          await saveSlots(before, baseFree, true)
          refresh()
        },
        redo: async () => {
          await saveSlots(insertSlots(before, at, ids.length), baseFree, true)
          refresh()
        },
      })
    } catch (err) {
      onError(messageOf(err))
    }
  }

  const deleteRows = async (rowId: string) => {
    setRowMenu(null)
    if (slotEditBlocked()) return
    const ids = rowsForMenu(rowId)
    if (ids.some((id) => labelOf.get(id)?.role === 'start' || labelOf.get(id)?.role === 'end')) {
      return onError("라벨의 시작·끝 행은 '라벨링 해제' 로 풀어 주세요.")
    }
    if (ids.some((id) => rowById.has(id))) {
      return onError('프로젝트(작업)에 연결된 행은 지울 수 없습니다. 시트에서 빼려면 "행 빼기" 를 써 주세요.')
    }
    const before = slotsOf(layout.posOf, freeRows)
    const baseFree = freeRows
    try {
      await saveSlots(removeSlots(before, ids), baseFree)
      refresh()
      pushHistory({
        label: '행 삭제',
        undo: async () => {
          await saveSlots(before, baseFree, true)
          refresh()
        },
        redo: async () => {
          await saveSlots(removeSlots(before, ids), baseFree, true)
          refresh()
        },
      })
    } catch (err) {
      onError(messageOf(err))
    }
  }

  /** 납품일 ‹ › — 실제 작업 납기를 하루씩 (통합 행이면 합쳐진 작업도 같이 — 통합은 납기가 같아야 하므로). */
  const shiftDay = async (row: PmSheetRow, merged: PmSheetRow[], column: SheetColumn, days: number, emptyBase?: string) => {
    const cur = currentRaw(row, column)
    const next = shiftYmd(cur || emptyBase || '', days)
    if (!next) return
    await applyValues([row, ...merged].map((r) => ({ row: r, column, text: next })))
  }

  /** 우클릭한 칸의 보이는 값 (빈 칸은 '(빈 칸)'). 머리글에서 열었으면 null. */
  const menuValue = (m: { key: string; jobId: string | null }): string | null => {
    if (!m.jobId) return null
    const row = rowById.get(m.jobId)
    const column = columnOf(m.key)
    if (!row || !column) return null
    const shown = cellValue(row, column, { columns, cells, merged: [], inGroup: false, rowNo: 0, overrides, names }, decimalsOf(row, column)).shown
    return shown === '' ? BLANK : shown
  }


  const hideRows = async () => {
    const ids = selectedRowIds()
    if (ids.length === 0) return
    if (
      !(await askConfirm({
        title: '행 빼기',
        message: `고른 ${String(ids.length)}개 행을 이 시트에서 뺄까요?`,
        detail: 'TMS 의 작업은 그대로이고, 다시 인계 받으면 돌아옵니다. Ctrl+Z 로 되돌릴 수 있습니다.',
        confirmLabel: '행 빼기',
        tone: 'warn',
      }))
    )
      return
    try {
      for (const jobId of ids) await patchPmRow({ staffId: ownerId, jobId, hidden: true })
      refresh()
      pushHistory({
        label: '행 빼기',
        undo: async () => {
          for (const jobId of ids) await patchPmRow({ staffId: ownerId, jobId, hidden: false })
          refresh()
        },
        redo: async () => {
          for (const jobId of ids) await patchPmRow({ staffId: ownerId, jobId, hidden: true })
          refresh()
        },
      })
    } catch (err) {
      onError(messageOf(err))
    }
  }

  /* ----------------------------------------------------------------------- */
  /* Filter favourites                                                       */
  /* ----------------------------------------------------------------------- */

  const favorites = prefs.filters?.favorites ?? []
  const activeFav = favorites.find((f) => JSON.stringify(f.filters) === JSON.stringify(filters))
  const saveFavorite = async () => {
    if (Object.values(filters).every((v) => v.length === 0)) return onError('먼저 필터를 걸어 주세요.')
    if (favorites.length >= 3) return onError('필터 즐겨찾기는 3개까지입니다. 하나를 지우고 다시 해 주세요.')
    const label = (await askText({ title: '필터 즐겨찾기', message: '즐겨찾기 버튼 이름을 적어 주세요.', initial: `필터 ${String(favorites.length + 1)}`, confirmLabel: '저장' }))?.trim()
    if (!label) return
    void savePref('filters', { favorites: [...favorites, { id: String(Date.now()), label: label.slice(0, 20), filters }] })
  }

  /* ----------------------------------------------------------------------- */
  /* Render                                                                  */
  /* ----------------------------------------------------------------------- */

  /* 데이터 줄 */
  const fxColumn = cellAt ? columnOf(cellAt.colKey) : null
  const fxColIndex = fxColumn ? columns.indexOf(fxColumn) : -1
  const fxRowIndex = cellAt ? (gridIndex.get(cellAt.rowId) ?? -1) : -1
  const fxAddress = fxColIndex >= 0 && fxRowIndex >= 0 ? `${columnLetter(fxColIndex)}${String(fxRowIndex + 1)}` : ''
  const fxKey = cellAt ? `${cellAt.rowId}|${cellAt.colKey}` : ''
  const fxEntry = cellAt ? entries.find((e) => (e.kind === 'data' ? e.row.jobId : e.id) === cellAt.rowId) : undefined
  let fxValue = ''
  let fxEditable = false
  if (fxEntry && fxColumn) {
    if (fxEntry.kind === 'data') {
      const formula = formulaOf(fxEntry.row.jobId, fxColumn.key)
      fxValue = formula ? shownFormula(formula) : currentRaw(fxEntry.row, fxColumn)
      fxEditable = isEditable(fxColumn, fxEntry.row)
    } else if (fxEntry.kind === 'free') {
      const formula = formulaOf(`f:${String(fxEntry.pos)}`, fxColumn.key)
      fxValue = formula ? shownFormula(formula) : (fxEntry.values[fxColumn.key] ?? '')
      fxEditable = true
    } else fxValue = fxEntry.label
  }
  const commitFx = (typed: string) => {
    setFxDraft(null)
    if (!fxEntry || !fxColumn || !fxEditable || !cellAt || typed === fxValue) return
    const text = computed(cellAt.rowId, fxColumn.key, typed)
    if (text === null) return
    if (fxEntry.kind === 'data') flushRids()
    if (fxEntry.kind === 'data') void applyValues([{ row: fxEntry.row, column: fxColumn, text }])
    else if (fxEntry.kind === 'free') writeFree([{ pos: fxEntry.pos, colKey: fxColumn.key, text }])
  }

  const can = { undo: histSize.undo > 0, redo: histSize.redo > 0 }
  const focusColumn = focus ? columnOf(focus.colKey) : null
  // 고른 칸 정보 — 탭 줄 오른쪽 끝 (팀장님 2026-12-14).
  useSelectionStat([lettersRow, headerRow, ...viewRows], gridColumns.map((c) => c.columnId), selection.ranges)

  return (
    <div onKeyDownCapture={onKeyDownCapture} onMouseMove={(e) => (mouse.current = { x: e.clientX, y: e.clientY })}>
      {/* 도구막대 */}
      <div className={css.toolbar}>
        {toolbarStart ? <span className={css.group}>{toolbarStart}</span> : null}
        <span className={css.group}>
          <button type="button" className={css.tool} disabled={!can.undo} title={`실행취소 (${shortcuts.undo ?? ''})`} onClick={() => void undo()}>↶</button>
          <button type="button" className={css.tool} disabled={!can.redo} title={`재실행 (${shortcuts.redo ?? ''})`} onClick={() => void redo()}>↷</button>
        </span>
        <span className={css.group}>
          <Stepper
            title="글자 크기"
            value={focusStyle.size ?? DEFAULT_SIZE}
            min={6}
            max={40}
            step={1}
            // 기본값(12)이라도 숫자로 넣는다 — null 로 지우면 행·열에 걸린 크기(예: 10)로 돌아가 '안 먹는' 것처럼 보였다 (2026-12-03).
            onChange={(n) => void applyStyle({ size: n }, '글자 크기')}
          />
          <button type="button" className={`${css.tool} ${focusStyle.bold ? css.toolOn : ''}`} title={`굵게 (${shortcuts.bold ?? ''})`} onClick={() => toggle('bold', '굵게')}><b>B</b></button>
          <button type="button" className={`${css.tool} ${focusStyle.italic ? css.toolOn : ''}`} title={`기울임 (${shortcuts.italic ?? ''})`} onClick={() => toggle('italic', '기울임')}><i>I</i></button>
          <button type="button" className={`${css.tool} ${focusStyle.underline ? css.toolOn : ''}`} title={`밑줄 (${shortcuts.underline ?? ''})`} onClick={() => toggle('underline', '밑줄')}><u>U</u></button>
          <button type="button" className={`${css.tool} ${focusStyle.strike ? css.toolOn : ''}`} title={`취소선 (${shortcuts.strike ?? ''})`} onClick={() => toggle('strike', '취소선')}><s>S</s></button>
        </span>
        <span className={css.group}>
          <ColorPalette
            title="글자색"
            value={focusStyle.fg}
            noneLabel="자동 (색 지우기)"
            button={<span className={css.inkBar}><b>가</b><i style={{ background: focusStyle.fg ?? '#000000' }} /></span>}
            onPick={(c) => void applyStyle({ fg: c }, c ? '글자색' : '글자색 지우기')}
          />
          <ColorPalette
            title="칸 색"
            value={focusStyle.bg}
            noneLabel="채우기 없음"
            button={<span className={css.inkBar}><span aria-hidden="true">🪣</span><i style={{ background: focusStyle.bg ?? '#FFFFFF', border: '1px solid #d0d0d0' }} /></span>}
            onPick={(c) => void applyStyle({ bg: c }, c ? '칸 색' : '칸 색 지우기')}
          />
        </span>
        <span className={css.group}>
          {/* 테두리 — 구글 시트처럼 아이콘 판 (팀장님 2026-11-25) */}
          <BorderMenu color={borderColor} weight={borderWeight} onColor={setBorderColor} onWeight={setBorderWeight} onPick={applyBorder} />
          <IconMenu title="가로 정렬" icons={ALIGN_ICONS} value={focusStyle.align ?? 'left'} onPick={(k) => void applyStyle({ align: k }, '가로 정렬')} />
          <IconMenu title="세로 정렬" icons={VALIGN_ICONS} value={focusStyle.valign ?? 'middle'} onPick={(k) => void applyStyle({ valign: k }, '세로 정렬')} />
          <IconMenu title="텍스트 줄바꿈" icons={WRAP_ICONS} value={focusStyle.wrap ?? 'overflow'} onPick={(k) => void applyStyle({ wrap: k === 'overflow' ? null : k }, '텍스트 줄바꿈')} />
          <button type="button" className={css.iconTool} title={`메모 (${shortcuts.note ?? ''})`} onClick={() => runAction('note')}>{TOOL_ICONS.note}메모</button>
          <button type="button" className={css.iconTool} title="서식 지우기" onClick={() => runAction('clearFormat')}>{TOOL_ICONS.clearFormat}서식 지우기</button>
        </span>
        <span className={css.group}>
          <button type="button" className={css.iconTool} onClick={() => setModal('cf')}>{TOOL_ICONS.cf}조건부 서식</button>
          <button type="button" className={css.iconTool} onClick={() => setModal('columns')}>{TOOL_ICONS.columns}열 관리</button>
          <button type="button" className={css.iconTool} onClick={() => setModal('shortcuts')}>{TOOL_ICONS.shortcuts}단축키</button>
          <FreezeMenu
            icon={TOOL_ICONS.freeze}
            cols={freezeCols}
            rows={freezeRows}
            onCols={(n) => void savePref('view', { ...(prefs.view ?? {}), freezeCols: n })}
            onRows={(n) => void savePref('view', { ...(prefs.view ?? {}), freezeRows: n })}
          />
        </span>
        <span className={css.group}>
          <button type="button" className={css.iconTool} title="고른 행(같은 프로젝트·같은 납기)을 한 행으로 — 경로 등은 맨 위 행의 값" onClick={() => void mergeRows()}>{TOOL_ICONS.merge}행 통합</button>
          <button type="button" className={css.iconTool} title="풀린 행은 통합 행 바로 아래에 새 줄로 들어갑니다" onClick={() => void unmergeRows()}>{TOOL_ICONS.unmerge}통합 해제</button>
          <button type="button" className={css.iconTool} title="고른 행을 이 시트에서 뺍니다" onClick={() => void hideRows()}>{TOOL_ICONS.hide}행 빼기</button>
          <button
            type="button"
            className={css.iconTool}
            title={mode === 'sales' ? "진행 상태 '완료' 이고 청구가 '전체 청구 요청' 이상인 행을 '완료 업무' 시트로 옮깁니다 (고른 행만은 행 우클릭 '선택 행 아카이빙')" : "진행 상태가 '납품 완료' 인 행을 모두 '완료 업무' 시트로 옮깁니다"}
            onClick={askArchive}
          >
            {TOOL_ICONS.archive}아카이빙
          </button>
          {mode === 'pm' && !ownerId ? (
            <button type="button" className={css.iconTool} disabled={bulkDoneBusy} title="인계일 범위를 정해 그 행들의 진행 상태를 '납품 완료' 로 바꿉니다" onClick={() => setBulkDoneOpen(true)}>
              {TOOL_ICONS.bulkDone}일괄 완료
            </button>
          ) : null}
        </span>
        <span className={css.group}>
          {favorites.map((f) => (
            <span key={f.id} className={css.fav}>
              <button type="button" className={`${css.favBtn} ${activeFav?.id === f.id ? css.favOn : ''}`} onClick={() => setFilters(activeFav?.id === f.id ? {} : f.filters)}>{f.label}</button>
              <button type="button" className={css.favX} title="즐겨찾기 지우기" onClick={() => void savePref('filters', { favorites: favorites.filter((x) => x.id !== f.id) })}>×</button>
            </span>
          ))}
          <button type="button" className={css.iconTool} title="지금 걸린 필터를 버튼으로 저장 (최대 3개)" onClick={saveFavorite}>{TOOL_ICONS.favSave}필터 저장</button>
          {Object.values(filters).some((v) => v.length > 0) ? (
            <button type="button" className={css.iconTool} onClick={() => setFilters({})}>{TOOL_ICONS.filterClear}필터 해제</button>
          ) : null}
        </span>
        {ownerId ? null : (
          <span className={css.group}>
            <button
              type="button"
              className={`${css.iconTool} ${prefs.view?.monthView ? css.favOn : ''}`}
              aria-pressed={!!prefs.view?.monthView}
              title={`${mode === 'sales' ? '착수일' : '인계일'} 기준으로 월별로 묶어 봅니다. 저장된 행 자리는 바뀌지 않습니다.${sort ? ' (머리글 정렬 중에는 잠시 풀립니다)' : ''}`}
              onClick={() => void savePref('view', { ...(prefs.view ?? {}), monthView: !prefs.view?.monthView })}
            >
              {TOOL_ICONS.collapseAll}
              {prefs.view?.monthView ? '월별 라벨링 해제' : '월별 라벨링 표시'}
            </button>
          </span>
        )}
        <span className={css.group}>
          <XlsxDownloadButton make={downloadXlsx} onError={(m) => onError(m)} />
        </span>
        <span className={css.group} title="시트 배율 (5% 단위, 이 시트에 저장)">
          {TOOL_ICONS.zoom}
          <Stepper
            title="시트 배율"
            value={zoom}
            min={50}
            max={200}
            step={5}
            suffix="%"
            wide
            onChange={(n) => void savePref('view', { ...(prefs.view ?? {}), zoom: n })}
          />
        </span>
        {changedCount > 0 ? (
          <span className={css.group}>
            <button
              type="button"
              className={`${css.iconTool} ${css.iconToolAlert}`}
              title="다른 사람이 프로젝트·작업 창에서 바꾼 칸을 모두 확인합니다 (기다리는 재인계도 함께 확인)"
              onClick={() => void confirmChanges(changedRows.map((r) => r.jobId))}
            >
              {TOOL_ICONS.confirm}바뀐 칸 {changedCount}개 · 모두 확인
            </button>
          </span>
        ) : null}
        <span className={css.scope}>{scopeLabel}{focusColumn ? ` · ${focusColumn.label}` : ''}</span>
      </div>

      {/* 오늘 할 일 */}
      <div className={css.today}>
        <button type="button" className={css.todayHead} onClick={() => setTodayOpen((o) => !o)}>
          <span>{todayOpen ? '▾' : '▸'}</span>
          <b>오늘 할 일</b>
          {todayItems.length > 0 ? <span className={css.badge}>{todayItems.length}</span> : <span className={css.small}>없음</span>}
          <span className={css.small} style={{ marginLeft: 'auto' }}>{formatDate(today)}</span>
        </button>
        {todayOpen && todayItems.length > 0 ? (
          <div className={css.todayList}>
            {todayItems.map((item) => (
              <button key={`${item.row.jobId}-${item.colKey}`} type="button" className={css.todayItem} onClick={() => goTo(item.row.jobId, item.colKey)}>
                <span className={css.todayWhat}>{item.what}</span>
                <span>{item.row.cusCodeName ?? ''}</span>
                <span>{item.row.jobName ?? ''}</span>
                <span>{names.pair(item.row.slang, item.row.elang, { arrow: '→', missing: '' })}</span>
                <span className={css.small}>{item.row.prjCode}</span>
                <span className={css.small}>{item.row.pmState ?? ''}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {/* 데이터 줄 — 고른 칸의 주소(A1)와 전체 내용. 고칠 수 있는 칸이면 여기서 고치고 Enter. */}
      <FormulaBar
        address={fxAddress}
        value={fxValue}
        editable={fxEditable}
        draft={fxDraft && fxDraft.key === fxKey ? fxDraft.text : null}
        onDraft={(text) => setFxDraft({ key: fxKey, text })}
        onCancel={() => setFxDraft(null)}
        onCommit={commitFx}
      />

      {/* 시트 — 순간이동 버튼이 그 위에 떠 있다 (sheetStage 기준 왼쪽 아래). */}
      <div className={css.sheetStage}>
      <div
        className={css.gridWrap}
        ref={gridBox}
        onContextMenuCapture={forwardHeaderContextMenu}
        onClick={(e) => {
          // 왼쪽 위 모서리 칸 → 시트 전체 선택 (팀장님 2026-12-03). 클릭은 표의 바깥 칸(rg-cell)에서 일어나므로 여기서 받는다.
          const cell = (e.target as HTMLElement).closest('.rg-cell')
          if (cell?.querySelector('[data-select-all]')) selectWholeSheet(cell as HTMLElement)
        }}
        style={{ ...(gridHeight ? { height: gridHeight, maxHeight: 'none' } : {}), ['--pm-zoom' as string]: String(z) } as CSSProperties}
      >
        {dataCount === 0 ? (
          <p style={{ padding: 16 }}>
            {sheet.rows.length === 0
              ? mode === 'sales'
                ? '이 시트에 아직 작업이 없습니다. 내가 영업 담당인 프로젝트에 작업을 등록하면 여기에 들어옵니다.'
                : '이 시트에 아직 작업이 없습니다. "인계" 탭에서 인계를 받으면 여기에 들어옵니다.'
              : '필터에 맞는 행이 없습니다.'}
          </p>
        ) : null}
        <ReactGrid
          rows={[lettersShown, headerRow, ...markLanded(viewRows)]}
          columns={gridColumns}
          minRowHeight={4}
          customCellTemplates={{ sheet: new SheetCellTemplate(), sheetHeader: new SheetHeaderTemplate() }}
          onCellsChanged={onCellsChanged as unknown as (changes: CellChange[]) => void}
          onSelectionChanged={onSelectionChanged}
          onFocusLocationChanged={onFocusLocationChanged}
          onColumnResized={onColumnResized}
          onRowResized={onRowResized}
          onColumnsReordered={onColumnsReordered}
          onRowsReordered={onRowsReordered}
          canReorderRows={(target) => !reordered && (rowById.has(String(target)) || String(target).startsWith('m:') || isFreeRowId(String(target)))}
          focusLocation={focusLocation}
          highlights={highlights}
          stickyTopRows={2 + Math.min(freezeRows, renderRows.length)}
          stickyLeftColumns={freezeCols + 1}
          enableRangeSelection
          enableRowSelection
          enableColumnSelection
          enableFillHandle
          enableColumnResizeOnAllHeaders
        />
        <CopyMarquee />
        <SheetPresence sheet={`pm:${mode}:${ownerId}`} />
      </div>
      <PortalJump targets={portalTargets} onJump={jumpToLabel} />
      </div>

      {filterPop ? (
        <FilterPopover
          key={filterPop.key}
          x={filterPop.x}
          y={filterPop.y}
          label={columnOf(filterPop.key)?.label ?? ''}
          values={distinctValues(sheet.rows.filter((r) => !r.mergedInto), columnOf(filterPop.key)!, columns, cells, overrides, names)}
          selected={filters[filterPop.key] ?? []}
          onApply={(vals) => {
            setFilters((f) => ({ ...f, [filterPop.key]: vals }))
            setFilterPop(null)
          }}
          sortable={columnOf(filterPop.key)?.spec.kind !== 'hour'}
          onSort={(dir) => {
            setSort(dir ? { key: filterPop.key, dir } : null)
            setFilterPop(null)
          }}
          onClose={() => setFilterPop(null)}
        />
      ) : null}

      {taskMenu ? (
        <TaskMenu
          x={taskMenu.x}
          y={taskMenu.y}
          options={workOptions.map((o) => ({ value: o.value, label: o.label }))}
          current={rowById.get(taskMenu.jobId) ? fixedRaw(rowById.get(taskMenu.jobId)!, 'task', { merged: [], inGroup: false, rowNo: 0, names }) : ''}
          onClose={() => setTaskMenu(null)}
          onPick={(code) => {
            const row = rowById.get(taskMenu.jobId)
            setTaskMenu(null)
            if (row) void pickTask(row, code)
          }}
          onFree={(text) => {
            const row = rowById.get(taskMenu.jobId)
            const column = columnOf('task')
            setTaskMenu(null)
            if (row && column) void applyValues([{ row, column, text }])
          }}
        />
      ) : null}
      {sheetApproval ? (
        <PoApprovalModal poIds={[sheetApproval]} onClose={() => setSheetApproval(null)} onDone={(message) => onNotice(message)} />
      ) : null}
      {sheetMail ? (
        <PoRequestMailFlow poId={sheetMail.poId} projectId={sheetMail.projectId} onClose={() => setSheetMail(null)} onSent={onNotice} />
      ) : null}
      {ledgerOf ? <LedgerModal id={ledgerOf} onClose={() => setLedgerOf(null)} /> : null}
      {requestOf ? (
        <BillingRequestModal
          projectId={requestOf.projectId}
          prjCode={requestOf.prjCode}
          onClose={() => setRequestOf(null)}
          onDone={(m) => {
            onNotice(m)
            refresh()
            void qc.invalidateQueries({ queryKey: FREE_PROJECT_KEY })
          }}
        />
      ) : null}
      {billingOf ? (
        <BillingOpener
          projectId={billingOf}
          onClose={() => setBillingOf(null)}
          onSaved={(m) => {
            onNotice(m)
            refresh()
          }}
        />
      ) : null}
      {datePick
        ? (() => {
            const cell = shownCell(datePick.rowId, datePick.colKey)
            if (!cell) return null
            return (
              <SheetDatePicker
                key={`${datePick.rowId}|${datePick.colKey}`}
                anchor={datePick.anchor}
                scroller={gridBox}
                value={toYmd(cell.raw ?? cell.text) ?? ''}
                onClose={closeDatePick}
                onPick={(next) => {
                  setDatePick(null)
                  // 직접 친 것과 같은 길로 저장한다 (작업 저장·빈 줄·실행취소).
                  onCellsChanged([
                    { type: 'sheet', rowId: datePick.rowId, columnId: datePick.colKey, previousCell: cell, newCell: { ...cell, text: next, raw: next } } as unknown as CellChange<GridCell>,
                  ])
                }}
              />
            )
          })()
        : null}
      <PersonTypingHost showRef={typingShow} controlRef={typingControl} onPick={(name, id) => typingPick.current?.(name, id)} />
      {sheetPo ? (
        <SheetPoModal
          action={sheetPo.action}
          projectId={sheetPo.projectId}
          siblingsOf={sheetPo.siblingsOf}
          onClose={() => setSheetPo(null)}
          onSaved={(message, saved) => {
            onNotice(message)
            // 직접 입력한 행에서 발행한 PO 는 그 행에 적어 둔다 — 다음부터 [보기] (2026-11-30).
            const free = sheetPo.free
            if (free && saved) writeFree([{ pos: free.pos, colKey: `po:${free.group}`, text: saved.id }], false)
            refresh()
          }}
        />
      ) : null}

      {bulkDoneOpen ? <BulkDoneModal onClose={() => setBulkDoneOpen(false)} onConfirm={(from, to) => void runBulkDone(from, to)} /> : null}
      {archiveAsk ? (
        <ConfirmDialog
          title={pickedMode ? '선택 행 아카이빙' : '아카이빙'}
          message={
            pickedMode
              ? `고른 ${String(archiveCount)}행을 완료 업무 시트로 보낼까요?`
              : mode === 'sales'
                ? `조건에 맞는 ${String(archiveCount)}행을 완료 업무 시트로 보낼까요?`
                : '완료된 업무를 완료 업무 시트로 보내시겠습니까?'
          }
          disabled={archiveCount === 0}
          detail={
            pickedMode
              ? archiveCount > 0
                ? `고른 행이 조건과 상관없이 '완료 업무' 시트로 옮겨지고, 이 시트에서는 빠집니다. Ctrl+Z 로 되돌릴 수 있습니다.${archivePicked.some((id) => inLabel.has(id)) ? ' 별도관리 프로젝트에 속한 행을 고르면 그 묶음 전체가 옮겨집니다.' : ''}`
                : '옮길 수 있는 행이 없습니다 (별도관리 프로젝트에 속한 행은 낱개로 옮기지 않습니다).'
              : mode === 'sales'
                ? `진행 상태가 '완료' 이고 청구가 '전체 청구 요청' 이상(전체 청구 요청 · 일부 발행 · 전체 발행)인 ${String(archiveHeads.length + archiveFrees.length)}행(프로젝트 행 ${String(archiveHeads.length)} · 임의 입력 행 ${String(archiveFrees.length)})${archiveSpansNow.length > 0 ? `과 완료된 별도관리 프로젝트 ${String(archiveSpansNow.length)}묶음(${String(archiveGroupRows)}행)` : ''}이 '완료 업무' 시트로 옮겨지고, 이 시트에서는 빠집니다. Ctrl+Z 로 되돌릴 수 있습니다.`
                : `진행 상태가 '납품 완료' 인 ${String(archiveHeads.length + archiveFrees.length)}행(프로젝트 행 ${String(archiveHeads.length)} · 직접 만든 행 ${String(archiveFrees.length)})${archiveSpansNow.length > 0 ? `과 완료된 별도관리 프로젝트 ${String(archiveSpansNow.length)}묶음(${String(archiveGroupRows)}행 — 묶음 통째로, 시작 행 인계일의 달에)` : ''}이 '완료 업무' 시트로 옮겨지고, 이 시트에서는 빠집니다. 별도관리 프로젝트에 속한 행은 낱개로 옮기지 않습니다.`
          }
          confirmLabel="보내기"
          pending={archiving}
          onConfirm={() => void runArchive()}
          onCancel={() => setArchiveAsk(null)}
        />
      ) : null}

      {modal === 'cf' ? (
        <CondFormatModal
          mode={mode}
          columns={columns}
          rules={rules}
          defaults={defaultsOn}
          onClose={() => setModal(null)}
          onSave={(next, defaults) => {
            void savePref('cf', { rules: next, defaults })
            setModal(null)
            onNotice('조건부 서식을 저장했습니다.')
          }}
        />
      ) : null}
      {modal === 'shortcuts' ? (
        <ShortcutsModal
          current={shortcuts}
          onClose={() => setModal(null)}
          onSave={(map) => {
            void savePref('shortcuts', { map })
            setModal(null)
            onNotice('단축키를 저장했습니다.')
          }}
        />
      ) : null}
      {modal === 'states' ? (
        <StatesModal
          states={stateDefs}
          columns={columns}
          onClose={() => setModal(null)}
          onSave={(states) => {
            void savePref('columns', { ...(prefs.columns ?? {}), states })
            setModal(null)
            onNotice('진행 상태 설정을 저장했습니다. (내 시트에만 적용)')
          }}
        />
      ) : null}
      {colMenu ? (
        <ColumnMenu
          x={colMenu.x}
          y={colMenu.y}
          label={columnOf(colMenu.key)?.label ?? ''}
          sortable={columnOf(colMenu.key)?.spec.kind !== 'hour'}
          dateFormat={isCustomKey(colMenu.key) ? columnOf(colMenu.key)?.spec.kind === 'date' : null}
          onDateFormat={(on) => {
            void setColumnFormat(colMenu.key, on)
            setColMenu(null)
          }}
          sort={sort?.key === colMenu.key ? sort.dir : null}
          filtered={(filters[colMenu.key]?.length ?? 0) > 0}
          anyFilter={Object.values(filters).some((v) => v.length > 0)}
          value={menuValue(colMenu)}
          onClose={() => setColMenu(null)}
          onEditTask={colMenu.key === 'remark' && colMenu.rowId && canEditTask(colMenu.rowId) ? () => openEditTask(colMenu.rowId!) : undefined}
          onSort={(dir) => {
            setSort(dir ? { key: colMenu.key, dir } : null)
            setColMenu(null)
          }}
          onFilterDialog={() => {
            setFilterPop({ key: colMenu.key, x: colMenu.x, y: colMenu.y })
            setColMenu(null)
          }}
          onOnly={(value) => {
            setFilters((f) => ({ ...f, [colMenu.key]: [value] }))
            setColMenu(null)
          }}
          onExcept={(value) => {
            const column = columnOf(colMenu.key)
            if (column) {
              const all = distinctValues(sheet.rows.filter((r) => !r.mergedInto), column, columns, viewCells, viewOverrides, names)
              const current = filters[colMenu.key]?.length ? filters[colMenu.key]! : all
              const next = current.filter((v) => v !== value)
              setFilters((f) => ({ ...f, [colMenu.key]: next.length > 0 ? next : ['\u0000'] }))
            }
            setColMenu(null)
          }}
          onClearThis={() => {
            setFilters((f) => ({ ...f, [colMenu.key]: [] }))
            setColMenu(null)
          }}
          onClearAll={() => {
            setFilters({})
            setColMenu(null)
          }}
          onMerge={(() => {
            const m = colMenu.rowId ? mergeTarget(colMenu.rowId, colMenu.key) : null
            return m
              ? () => {
                  setColMenu(null)
                  void saveMerges('셀 합치기', m, { row: m.row, col: m.col, value: m.value })
                }
              : undefined
          })()}
          onUnmerge={
            colMenu.rowId && mergeAt(colMenu.rowId, colMenu.key)
              ? () => {
                  const at = { rows: [colMenu.rowId!], cols: [colMenu.key] }
                  setColMenu(null)
                  void saveMerges('셀 합치기 해제', at, null)
                }
              : undefined
          }
          colCount={menuCols(colMenu.key).length}
          deletable={menuCols(colMenu.key).some(isCustomKey)}
          hiddenCount={(prefs.columns?.hidden ?? []).length}
          onHide={() => {
            void hideColumns(menuCols(colMenu.key))
            setColMenu(null)
          }}
          addCount={addColsFor(colMenu.key, colMenu.jobId).length}
          onAdd={(side) => {
            void addColumnBeside(addColsFor(colMenu.key, colMenu.jobId), side)
            setColMenu(null)
          }}
          onDelete={() => {
            void deleteColumns(menuCols(colMenu.key))
            setColMenu(null)
          }}
          cellTools={(() => {
            const rowId = colMenu.rowId
            if (!rowId) return undefined
            const cell = shownCell(rowId, colMenu.key)
            const link = cell ? cellLink(cell.text, cell.linkStored, false, cell.linkText) : null
            const run = (fn: () => void) => () => {
              setColMenu(null)
              fn()
            }
            return {
              hasNote: !!noteOf(rowId, colMenu.key),
              onNote: run(() => openCellNote(rowId, colMenu.key, true)),
              onNoteDelete: run(() => void saveNote(rowId, colMenu.key, '', noteOf(rowId, colMenu.key))),
              hasLink: !!link,
              onLink: run(() => openCellLinkDialog(rowId, colMenu.key, true)),
              onLinkRemove: run(() => link && removeCellLink(rowId, colMenu.key, link.url)),
            }
          })()}
          onHistory={
            colMenu.jobId
              ? () => {
                  setHistoryAt({ jobId: colMenu.jobId!, colKey: colMenu.key })
                  setColMenu(null)
                }
              : undefined
          }
          onOtherIssue={
            otherTargets(colMenu).some((t) => !poOfGroup(t.row, t.group) && !isOtherIssued(t.row, t.group))
              ? () => {
                  void setOtherIssued(otherTargets(colMenu), true)
                  setColMenu(null)
                }
              : undefined
          }
          onOtherRelease={
            otherTargets(colMenu).some((t) => t.row.fields?.[`${t.group}Other`] === '1')
              ? () => {
                  void setOtherIssued(otherTargets(colMenu), false)
                  setColMenu(null)
                }
              : undefined
          }
          onAddPo={
            menuAddPo(colMenu)
              ? () => {
                  menuAddPo(colMenu)?.()
                  setColMenu(null)
                }
              : undefined
          }
          onRequestMail={
            menuPo(colMenu)
              ? () => {
                  setSheetMail(menuPo(colMenu))
                  setColMenu(null)
                }
              : undefined
          }
          onApproval={
            menuPo(colMenu)
              ? () => {
                  setSheetApproval(menuPo(colMenu)?.poId ?? null)
                  setColMenu(null)
                }
              : undefined
          }
          copyPath={colMenu.key === 'path' && colMenu.jobId && menuValue(colMenu) !== BLANK ? menuValue(colMenu) : null}
          onCopyPath={() => {
            const v = menuValue(colMenu)
            if (v && v !== BLANK) {
              void navigator.clipboard.writeText(v).then(
                () => onNotice('경로를 복사했습니다. 탐색기 주소창에 붙여 넣으세요.'),
                () => onError('복사하지 못했습니다. 칸을 고르고 Ctrl+C 를 눌러 주세요.'),
              )
            }
            setColMenu(null)
          }}
          onShowHidden={() => {
            const pref = prefs.columns ?? {}
            const next = { ...pref, hidden: [] }
            void savePref('columns', next).then(() =>
              pushHistory({
                label: '숨긴 열 모두 보이기',
                undo: async () => latest.current?.savePref('columns', pref),
                redo: async () => latest.current?.savePref('columns', next),
              }),
            )
            setColMenu(null)
          }}
        />
      ) : null}
      {stateMenu ? (
        <StateMenu
          x={stateMenu.x}
          y={stateMenu.y}
          defs={stateDefs.filter((d) => !d.hidden && !d.name.startsWith('별도 관리'))}
          current={isFreeRowId(stateMenu.jobId) ? freeState(freePosOf(stateMenu.jobId)) || null : (rowById.get(stateMenu.jobId)?.pmState ?? null)}
          onClose={() => setStateMenu(null)}
          onPick={(name) => {
            if (isFreeRowId(stateMenu.jobId)) {
              // 직접 입력한 행 (팀장님 2026-11-30).
              const pos = freePosOf(stateMenu.jobId)
              setStateMenu(null)
              if (freeState(pos) !== name) writeFree([{ pos, colKey: 'pmState', text: name }])
              return
            }
            const row = rowById.get(stateMenu.jobId)
            const column = columnOf('pmState')
            setStateMenu(null)
            if (row && column) void applyValues([{ row, column, text: name }])
          }}
        />
      ) : null}
      {jobStateMenu ? (
        <StateMenu
          x={jobStateMenu.x}
          y={jobStateMenu.y}
          defs={JOB_STATES.map((o) => ({ name: o.value }))}
          noClear={!isFreeRowId(jobStateMenu.rowId)}
          current={
            isFreeRowId(jobStateMenu.rowId)
              ? (freeAt(jobStateMenu.rowId)?.values.jobState ?? '').trim() || null
              : (rowById.get(jobStateMenu.rowId)?.jobState ?? null)
          }
          onClose={() => setJobStateMenu(null)}
          onPick={(name) => {
            const id = jobStateMenu.rowId
            setJobStateMenu(null)
            if (isFreeRowId(id)) {
              const pos = freePosOf(id)
              if ((freeAt(id)?.values.jobState ?? '').trim() !== name) writeFree([{ pos, colKey: 'jobState', text: name }])
              return
            }
            const row = rowById.get(id)
            const column = columnOf('jobState')
            if (row && column && (row.jobState ?? '') !== name) void applyValues([{ row, column, text: name }])
          }}
        />
      ) : null}
      {editTaskRow ? (
        <EditTaskModal
          times={prefs.view?.editTimes}
          onTimes={(editTimes) => void savePref('view', { ...(prefs.view ?? {}), editTimes })}
          persons={prefs.view?.editPersons}
          onPersons={(editPersons) => void savePref('view', { ...(prefs.view ?? {}), editPersons })}
          onClose={() => setEditTaskRow(null)}
          onSave={(line, state) => addEditTask(editTaskRow, line, state)}
        />
      ) : null}
      {rowMenu ? (
        <RowMenu
          x={rowMenu.x}
          y={rowMenu.y}
          linked={rowsForMenu(rowMenu.rowId).some((id) => rowById.has(id))}
          count={rowsForMenu(rowMenu.rowId).length}
          insertCount={rowsForInsert(rowMenu.rowId).length}
          onClose={() => setRowMenu(null)}
          onEditTask={canEditTask(rowMenu.rowId) ? () => openEditTask(rowMenu.rowId) : undefined}
          onInsert={(below) => void insertRows(rowMenu.rowId, below)}
          onDelete={() => void deleteRows(rowMenu.rowId)}
          onHide={() => {
            void hideFromView(rowsForMenu(rowMenu.rowId))
            setRowMenu(null)
          }}
          hiddenRowCount={gridRows.filter((r) => isHiddenRow(String(r.rowId))).length}
          onShowRows={() => {
            showRows(gridRows.map((r) => String(r.rowId)).filter(isHiddenRow))
            setRowMenu(null)
          }}
          labelRole={labelOf.get(rowMenu.rowId)?.role ?? null}
          labelTargets={reordered || Object.values(filters).some((v) => v.length > 0) ? [] : spans.map((s) => ({ id: s.id, name: labelName(s) }))}
          onLabel={() => void labelRow(rowMenu.rowId)}
          onUnlabel={() => {
            const id = labelOf.get(rowMenu.rowId)?.id
            if (id) void unlabel(id)
          }}
          onPullOut={() => void pullOut(rowMenu.rowId)}
          onMoveInto={(id) => void moveIntoLabel(rowMenu.rowId, id)}
          onOptions={() => {
            const id = labelOf.get(rowMenu.rowId)?.id
            setRowMenu(null)
            if (id) setLabelOptions({ id, x: rowMenu.x, y: rowMenu.y })
          }}
          divider={dividerAt.get(rowMenu.rowId)?.style ?? null}
          usedDividers={dividers.filter((d) => d.slot !== rowMenu.rowId).map((d) => d.style)}
          onDivider={(style) => void addDivider(rowMenu.rowId, style)}
          onRemoveDivider={() => void removeDivider(rowMenu.rowId)}
          moveTargets={(() => {
            const sp = spans.find((x) => x.id === labelOf.get(rowMenu.rowId)?.id)
            if (!sp) return []
            return dividers.filter((d) => !zoneSpans(d.slot).some((x) => x.id === sp.id)).map((d) => ({ slot: d.slot, name: dividerName(d.slot) }))
          })()}
          onMoveBelow={(slot) => void moveLabelBelow(rowMenu.rowId, slot)}
          onArchive={() => {
            setArchivePicked(rowsForMenu(rowMenu.rowId))
            setRowMenu(null)
            setArchiveAsk('picked')
          }}
        />
      ) : null}
      {zonePanel && dividerAt.has(zonePanel.slot) ? (
        <ZonePanel
          x={zonePanel.x}
          y={zonePanel.y}
          title={dividers.length > 1 ? `구분선 ${dividerName(zonePanel.slot)} 아래` : '구분선 아래'}
          style={dividerAt.get(zonePanel.slot)!.style}
          usedDividers={dividers.filter((d) => d.slot !== zonePanel.slot).map((d) => d.style)}
          below={zoneSpans(zonePanel.slot).map((sp) => ({ id: sp.id, name: labelName(sp) }))}
          above={spans.filter((sp) => !zoneSpans(zonePanel.slot).some((x) => x.id === sp.id)).map((sp) => ({ id: sp.id, name: labelName(sp) }))}
          onClose={() => setZonePanel(null)}
          onArrange={(ids, name) => void arrangeZone(zonePanel.slot, ids, name)}
          onStyle={(style) => void addDivider(zonePanel.slot, style)}
          onRemove={() => void removeDivider(zonePanel.slot)}
        />
      ) : null}
      {labelOptions ? (
        <LabelOptions
          x={labelOptions.x}
          y={labelOptions.y}
          label={labels.find((l) => l.id === labelOptions.id) ?? null}
          onClose={() => setLabelOptions(null)}
          onPlace={(place) => void patchLabel(labelOptions.id, { place }, '라벨 배치')}
          onMonthly={(monthly) => void patchLabel(labelOptions.id, { monthly }, '라벨 월별 정리')}
          onHideDone={(hideDone) => void patchLabel(labelOptions.id, { hideDone, doneOpen: false }, '완료 행 숨기기')}
          onColor={(color) => void patchLabel(labelOptions.id, { color }, '라벨 색')}
          onMonthColor={(monthColor) => void patchLabel(labelOptions.id, { monthColor }, '라벨 월 머리행 색')}
          onGather={(kind) => void gatherInto(labelOptions.id, kind)}
        />
      ) : null}
      {labelStateMenu ? (
        <StateMenu
          x={labelStateMenu.x}
          y={labelStateMenu.y}
          defs={LABEL_STATES.map((name) => ({ name }))}
          current={labelStateOf.get(labelStateMenu.id)?.shown ?? null}
          onClose={() => setLabelStateMenu(null)}
          onPick={(name) => {
            const id = labelStateMenu.id
            setLabelStateMenu(null)
            const auto = labelStateOf.get(id)?.auto ?? '진행'
            // 자동 상태와 같은 것을 고르면 손으로 고른 값을 지운다.
            void patchLabel(id, name === auto ? { state: null, stateAuto: null } : { state: name as PmLabelState, stateAuto: auto }, '라벨 상태')
          }}
        />
      ) : null}
      {confirmAt ? (
        <ConfirmPop
          x={confirmAt.x}
          y={confirmAt.y}
          rowCount={(() => {
            const e = entries.find((x): x is DataEntry => x.kind === 'data' && x.row.jobId === confirmAt.jobId)
            return e ? changedSet(e).size : 0
          })()}
          onCell={() => {
            const e = entries.find((x): x is DataEntry => x.kind === 'data' && x.row.jobId === confirmAt.jobId)
            const ids = e ? [e.row, ...e.merged].filter((r) => r.changedKeys.includes(confirmAt.colKey)).map((r) => r.jobId) : [confirmAt.jobId]
            void confirmChanges(ids, [confirmAt.colKey])
          }}
          onRow={() => {
            const e = entries.find((x): x is DataEntry => x.kind === 'data' && x.row.jobId === confirmAt.jobId)
            void confirmChanges(e ? [e.row, ...e.merged].map((r) => r.jobId) : [confirmAt.jobId])
          }}
          onClose={() => setConfirmAt(null)}
        />
      ) : null}
      {historyAt ? (
        <CellHistoryModal
          title={`${columnOf(historyAt.colKey)?.label ?? historyAt.colKey} · ${rowById.get(historyAt.jobId)?.jobName ?? ''}`}
          jobId={historyAt.jobId}
          colKeys={APPEND_KEYS.has(historyAt.colKey) ? [historyAt.colKey, appendKey(historyAt.colKey)] : [historyAt.colKey]}
          onClose={() => setHistoryAt(null)}
        />
      ) : null}
      {modal === 'columns' ? (
        <ColumnsModal
          mode={mode}
          pref={prefs.columns ?? {}}
          onClose={() => setModal(null)}
          onSave={(next) => {
            void savePref('columns', next)
            setModal(null)
            onNotice('열 구성을 저장했습니다.')
          }}
        />
      ) : null}
    </div>
  )

  function isEditable(column: SheetColumn, row: PmSheetRow): boolean {
    const src = column.spec.source
    // 영업 시트 금액 칸 — 외화 작업은 작업 창에서 (부가세 포함 단가·비언어는 저장할 때 알린다).
    if ((column.key === 'salesVolume' || column.key === 'salesPrice' || column.key === 'salesDis') && (row.jobCoin ?? 'KRW').toUpperCase() !== 'KRW') return false
    return src !== 'readonly'
  }
}

/* -------------------------------------------------------------------------- */
/* Small parts                                                                */
/* -------------------------------------------------------------------------- */

/** `− 13 +` — 눌러서 한 단계씩, 숫자를 쳐서 Enter 로 바로 (구글 시트의 글자 크기와 같은 모양). */
export function Stepper(props: {
  title: string
  value: number
  min: number
  max: number
  step: number
  suffix?: string
  wide?: boolean
  onChange: (value: number) => void
}) {
  const { value, min, max, step, suffix = '' } = props
  const [text, setText] = useState<string | null>(null)
  const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n / step) * step))
  const commit = () => {
    if (text === null) return
    const n = Number(text.replace(/[^\d.]/g, ''))
    setText(null)
    if (Number.isFinite(n) && n > 0 && clamp(n) !== value) props.onChange(clamp(n))
  }
  return (
    <span className={`${css.stepper} ${props.wide ? css.stepperWide : ''}`} title={props.title}>
      <button type="button" aria-label={`${props.title} 줄이기`} disabled={value <= min} onClick={() => props.onChange(clamp(value - step))}>−</button>
      <input
        aria-label={props.title}
        value={text ?? `${String(value)}${suffix}`}
        onFocus={(e) => {
          const el = e.currentTarget
          requestAnimationFrame(() => el.select())
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') setText(null)
        }}
      />
      <button type="button" aria-label={`${props.title} 키우기`} disabled={value >= max} onClick={() => props.onChange(clamp(value + step))}>+</button>
    </span>
  )
}

export function FormulaBar(props: {
  address: string
  value: string
  editable: boolean
  draft: string | null
  onDraft: (text: string) => void
  onCancel: () => void
  onCommit: (text: string) => void
}) {
  const shown = props.draft ?? props.value
  return (
    <div className={css.fxBar}>
      <span className={css.fxAddr} aria-label="칸 주소">{props.address}</span>
      <span className={css.fxMark} aria-hidden="true">fx</span>
      <input
        className={css.fxInput}
        aria-label="칸 내용"
        value={shown}
        data-self-addr={props.address}
        readOnly={!props.editable}
        placeholder={props.address ? (props.editable ? '' : '이 칸은 여기서 고칠 수 없습니다') : '칸을 고르면 내용이 여기에 보입니다'}
        onFocus={(e) => attachRefPicker(e.currentTarget)}
        onChange={(e) => props.onDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            props.onCommit(shown)
          }
          if (e.key === 'Escape') props.onCancel()
        }}
        onBlur={() => {
          if (props.draft !== null) props.onCommit(props.draft)
        }}
      />
    </div>
  )
}

function RowMenu(props: {
  x: number
  y: number
  linked: boolean
  count: number
  /** 행 추가로 넣을 행 수 — 고른 행 수 (팀장님 2026-11-30). */
  insertCount: number
  onClose: () => void
  onInsert: (below: boolean) => void
  /** PM 내 업무 [편집업무 등록] (팀장님 2026-12-29). */
  onEditTask?: () => void
  onDelete: () => void
  onHide: () => void
  hiddenRowCount: number
  onShowRows: () => void
  /** 별도 관리 프로젝트 라벨 (팀장님 2026-11-30). */
  labelRole: 'start' | 'item' | 'member' | 'end' | null
  labelTargets: { id: string; name: string }[]
  onLabel: () => void
  onUnlabel: () => void
  onPullOut: () => void
  onMoveInto: (labelId: string) => void
  onOptions: () => void
  /** 구분선 (팀장님 2026-11-30) — 지금 무늬(없으면 null). */
  /** 이 줄의 구분선 무늬 (구분선 줄이 아니면 null). */
  divider: DividerStyle | null
  usedDividers: readonly DividerStyle[]
  onDivider: (style: DividerStyle) => void
  onRemoveDivider: () => void
  moveTargets: readonly { slot: string; name: string }[]
  onMoveBelow: (slot: string) => void
  /** 영업 시트: 고른 행을 완료 업무 시트로 (팀장님 2026-12-15). */
  onArchive?: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [moving, setMoving] = useState(false)
  /** 구분선 무늬 고르기 — 마우스를 대면 옆에 미리보기 (메뉴는 넘치면 잘리므로 fixed 로 띄운다). */
  const [pick, setPick] = useState<{ x: number; y: number } | null>(null)
  const pickBox = useRef<HTMLDivElement>(null)
  useFitInView(box)
  useFitInView(pickBox)
  const openPick = (e: ReactMouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    // 화면 안으로 당기는 것은 useFitInView 가 실제 크기로 한다.
    setPick({ x: r.right + 2, y: r.top - 4 })
  }
  const { onClose } = props
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  const n = props.count > 1 ? `${String(props.count)}개 ` : ''
  const ins = props.insertCount > 1 ? `${String(props.insertCount)}개 ` : ''
  return (
    <div ref={box} className={css.stateMenu} style={{ left: Math.min(props.x, window.innerWidth - 220), top: Math.min(props.y + 2, window.innerHeight - 260), minWidth: 220 }}>
      {/* 아이콘: 열 메뉴의 ⇤ ⇥ 처럼 (팀장님 2026-11-30). */}
      <button type="button" className={css.stateItem} onClick={() => props.onInsert(false)}><MenuGlyph kind="add">⤒</MenuGlyph> 위에 행 {ins}추가</button>
      <button type="button" className={css.stateItem} onClick={() => props.onInsert(true)}><MenuGlyph kind="add">⤓</MenuGlyph> 아래에 행 {ins}추가</button>
      <button type="button" className={css.stateItem} onClick={props.onHide}><MenuGlyph kind="remove">👁</MenuGlyph> 행 {n}숨기기</button>
      {props.hiddenRowCount > 0 ? (
        <button type="button" className={css.stateItem} onClick={props.onShowRows}><MenuGlyph kind="add">👁</MenuGlyph> 숨긴 행 모두 보이기 ({String(props.hiddenRowCount)}개)</button>
      ) : null}
      <button
        type="button"
        className={css.stateItem}
        disabled={props.linked}
        style={props.linked ? { color: '#9aa3ae', cursor: 'default' } : { color: '#b3261e' }}
        title={props.linked ? '프로젝트(작업)에 연결된 행은 지울 수 없습니다' : undefined}
        onClick={props.onDelete}
      >
        🗑 행 {n}삭제{props.linked ? ' (작업 연결 행 — 불가)' : ''}
      </button>
      {props.onEditTask ? (
        <button type="button" className={css.stateItem} onClick={props.onEditTask}><MenuGlyph kind="add">✎</MenuGlyph> 편집업무 등록</button>
      ) : null}
      {props.onArchive ? (
        <button type="button" className={css.stateItem} onClick={props.onArchive} title="고른 행을 완료 업무 시트로 옮깁니다 (확인 창이 먼저 뜹니다)">
          <span aria-hidden="true" style={{ display: 'inline-flex', justifyContent: 'center', minWidth: '1.15em', verticalAlign: 'middle' }}>{TOOL_ICONS.archive}</span> 선택 행 {n}아카이빙
        </button>
      ) : null}
      <div style={{ borderTop: '1px solid #e3e6ea', margin: '4px 0' }} />
      {props.labelRole === null ? (
        <>
          {/* 옅은 빨간색 버튼 (팀장님 2026-11-30) — 메뉴에서 눈에 띄게. */}
          <button type="button" className={css.stateItem} onClick={props.onLabel}
            style={{ fontWeight: 700, color: '#a61b1b', background: '#fde4e4' }}>
            <TagIcon color="#d93025" /> 별도 관리 프로젝트 라벨링
          </button>
          {props.labelTargets.length > 0 ? (
            <button type="button" className={css.stateItem} onClick={() => setMoving((v) => !v)}><MenuGlyph kind="move">↘</MenuGlyph> 라벨링 이동 {moving ? '▴' : '▾'}</button>
          ) : null}
          {moving
            ? props.labelTargets.map((t) => (
                <button key={t.id} type="button" className={css.stateItem} style={{ paddingLeft: 24 }} onClick={() => props.onMoveInto(t.id)}>
                  <MenuGlyph kind="move">→</MenuGlyph> {t.name}
                </button>
              ))
            : null}
        </>
      ) : (
        <>
          {props.labelRole === 'start' ? <button type="button" className={css.stateItem} onClick={props.onOptions}><MenuGlyph kind="settings">⚙</MenuGlyph> 라벨 옵션 (배치·취합)</button> : null}
          {props.labelRole === 'item' || props.labelRole === 'member' ? (
            <button type="button" className={css.stateItem} onClick={props.onPullOut}><MenuGlyph kind="pullOut">↗</MenuGlyph> 라벨에서 빼기</button>
          ) : null}
          {props.moveTargets.map((t) => (
            <button key={t.slot} type="button" className={css.stateItem} onClick={() => props.onMoveBelow(t.slot)} style={{ fontWeight: 700 }}>
              <MenuGlyph kind="zone">⤵</MenuGlyph> 구분선 {props.moveTargets.length > 1 || !t.name.startsWith('1번') ? `${t.name} ` : ''}아래로 이동
            </button>
          ))}
          <button type="button" className={css.stateItem} onClick={props.onUnlabel}><MenuGlyph kind="remove">✖</MenuGlyph> 라벨링 해제</button>
        </>
      )}
      <div style={{ borderTop: '1px solid #e3e6ea', margin: '4px 0' }} />
      <button type="button" className={css.stateItem} onMouseEnter={openPick} onClick={openPick}>
        <MenuGlyph kind="divider">〰</MenuGlyph> {props.divider ? '구분선 무늬 바꾸기' : '구분선 추가'} ▸
      </button>
      {props.divider ? (
        <button type="button" className={css.stateItem} onMouseEnter={() => setPick(null)} onClick={props.onRemoveDivider}><MenuGlyph kind="remove">✖</MenuGlyph> 구분선 삭제</button>
      ) : null}
      {pick ? (
        <div ref={pickBox} className={css.stateMenu} style={{ left: pick.x, top: pick.y, minWidth: 190 }}>
          <DividerChoices current={props.divider} used={props.usedDividers} onPick={props.onDivider} />
        </div>
      ) : null}
    </div>
  )
}

/**
 * 구분선 무늬 — 이름과 미리보기 (팀장님 2026-11-30).
 * 무늬가 많아 위에 묶음 단추(자연·동물 친구들·패턴)를 두고, 고른(마우스를 올린) 묶음의 무늬만 보여 준다 (팀장님 2026-12-15).
 * 처음에는 지금 무늬의 묶음이 열린다.
 */
function DividerChoices(props: { current: DividerStyle | null; used: readonly DividerStyle[]; onPick: (style: DividerStyle) => void }) {
  const [group, setGroup] = useState<DividerGroup>(() => dividerGroupOf(props.current))
  return (
    <>
      <div style={{ display: 'flex', gap: 4, padding: '2px 4px 4px' }} role="tablist" aria-label="구분선 묶음">
        {DIVIDER_GROUPS.map((g) => (
          <button
            key={g}
            type="button"
            role="tab"
            aria-selected={group === g}
            onMouseEnter={() => setGroup(g)}
            onClick={() => setGroup(g)}
            style={{
              flex: 1,
              padding: '3px 8px',
              fontSize: 12,
              whiteSpace: 'nowrap',
              cursor: 'pointer',
              borderRadius: 4,
              border: `1px solid ${group === g ? '#EC9820' : '#d0d4d9'}`,
              background: group === g ? '#fdf1de' : '#fff',
              color: group === g ? '#8a5200' : '#444',
              fontWeight: group === g ? 700 : 400,
            }}
          >
            {g}
          </button>
        ))}
      </div>
      {DIVIDER_STYLES.filter((d) => d.group === group).map((d) => (
        <button
          key={d.value}
          type="button"
          className={css.stateItem}
          disabled={props.used.includes(d.value)}
          title={props.used.includes(d.value) ? '다른 구분선이 쓰는 무늬입니다' : undefined}
          onClick={() => props.onPick(d.value)}
          style={props.used.includes(d.value) ? { opacity: 0.35, cursor: 'default' } : props.current === d.value ? { boxShadow: 'inset 0 0 0 2px #EC9820' } : undefined}
        >
          <span style={{ display: 'inline-block', minWidth: 42, whiteSpace: 'nowrap', marginRight: 6 }}>{d.name}</span>
          <span style={{ display: 'inline-block', width: 120, height: Math.round(DIVIDER_H * 0.6), verticalAlign: 'middle', ...dividerBackground(d.value, 0, 0.6) }} />
        </button>
      ))}
    </>
  )
}

/**
 * 구분선 ⚙ (팀장님 2026-11-30): 구분선 아래 별도 관리 프로젝트(라벨)의 순서를 ▲▼ 로, 위쪽 라벨은 따로 보여 주고 아래로 옮긴다.
 * 바꿀 때마다 구역을 다시 놓는다 — 구분선 → 빈 행 → 라벨 → 빈 행 → 라벨 …
 */
function ZonePanel(props: {
  x: number
  y: number
  title: string
  style: DividerStyle
  usedDividers: readonly DividerStyle[]
  below: { id: string; name: string }[]
  above: { id: string; name: string }[]
  onClose: () => void
  onArrange: (ids: string[], name: string) => void
  onStyle: (style: DividerStyle) => void
  onRemove: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  useFitInView(box)
  const { onClose } = props
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  const ids = props.below.map((b) => b.id)
  const swap = (i: number, j: number) => {
    const next = [...ids]
    const t = next[i]!
    next[i] = next[j]!
    next[j] = t
    props.onArrange(next, '구분선 아래 순서')
  }
  const head = { fontWeight: 700, fontSize: 12, color: '#5F6368', padding: '6px 10px 2px' } as const
  const row = { display: 'flex', alignItems: 'center', gap: 4, padding: '2px 6px', fontSize: 12.5 } as const
  const btn = { border: '1px solid #c6cbd2', background: '#fff', borderRadius: 4, padding: '0 6px', cursor: 'pointer', fontSize: 11 } as const
  const name = { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const
  return (
    <div
      ref={box}
      className={css.stateMenu}
      style={{ left: Math.min(props.x, window.innerWidth - 340), top: Math.min(props.y + 6, window.innerHeight - 380), minWidth: 320 }}
    >
      <div style={head}>{props.title} — 별도 관리 프로젝트 순서</div>
      {props.below.length === 0 ? <div style={{ ...row, color: '#9aa3ae' }}>아직 없습니다. 아래 목록이나 라벨 행 우클릭으로 옮기세요.</div> : null}
      {props.below.map((b, i) => (
        <div key={b.id} style={row}>
          <span style={{ width: 18, color: '#5F6368' }}>{i + 1}</span>
          <span style={name} title={b.name}>{b.name}</span>
          <button type="button" style={btn} disabled={i === 0} title="위로" onClick={() => swap(i, i - 1)}>▲</button>
          <button type="button" style={btn} disabled={i === props.below.length - 1} title="아래로" onClick={() => swap(i, i + 1)}>▼</button>
        </div>
      ))}
      {props.above.length > 0 ? (
        <>
          <div style={{ ...head, borderTop: '1px solid #e3e6ea', marginTop: 4 }}>다른 곳의 별도 관리 프로젝트</div>
          {props.above.map((a) => (
            <div key={a.id} style={row}>
              <span style={name} title={a.name}>{a.name}</span>
              <button
                type="button"
                style={{ ...btn, borderColor: '#EC9820', color: '#b56a00' }}
                onClick={() => props.onArrange([...ids, a.id], '구분선 아래로 이동')}
              >
                ⤵ 아래로
              </button>
            </div>
          ))}
        </>
      ) : null}
      <div style={{ ...head, borderTop: '1px solid #e3e6ea', marginTop: 4 }}>무늬</div>
      <DividerChoices current={props.style} used={props.usedDividers} onPick={props.onStyle} />
      <button type="button" className={css.stateItem} style={{ color: '#b3261e' }} onClick={props.onRemove}><MenuGlyph kind="remove">✖</MenuGlyph> 구분선 삭제</button>
    </div>
  )
}

const RULE_HINT: Record<PmLabelRule, string> = {
  customer: '업체명이 같은 작업',
  contact: '업체명과 업체 담당이 같은 작업',
  project: 'PRCODE 가 같은 작업',
  group: '같은 프로젝트의 같은 작업 그룹',
}

/** 라벨 ⚙ 옵션 — 인계 건 배치(고르기), 기존 행 취합(누를 때 한 번), 월별 정리 (팀장님 2026-11-30). */
function LabelOptions(props: {
  x: number
  y: number
  label: PmLabel | null
  onClose: () => void
  onPlace: (place: PmLabelRule | null) => void
  onMonthly: (monthly: boolean) => void
  onHideDone: (hide: boolean) => void
  onGather: (kind: PmLabelRule) => void
  onColor: (color: string | null) => void
  onMonthColor: (color: string | null) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const { onClose } = props
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  useFitInView(box)
  const place = props.label?.place ?? null
  const head = { fontWeight: 700, fontSize: 12, color: '#5F6368', padding: '6px 10px 2px' } as const
  const gather = props.label?.gather
  return (
    <div ref={box} className={css.stateMenu} style={{ left: Math.min(props.x, window.innerWidth - 300), top: Math.min(props.y + 2, window.innerHeight - 330), minWidth: 280 }}>
      <div style={head}>인계 건 배치 — 앞으로 인계 받는 작업</div>
      {([null, ...LABEL_RULES] as const).map((value) => (
        <button key={value ?? 'none'} type="button" className={css.stateItem} title={value ? RULE_HINT[value] : '새 작업은 빈 자리에 들어갑니다'} onClick={() => props.onPlace(value)}>
          {place === value ? '●' : '○'} {value ? LABEL_RULE_NAMES[value] : '배치 안 함'}
        </button>
      ))}
      <div style={{ ...head, borderTop: '1px solid #e3e6ea', marginTop: 4 }}>기존 행 취합 — 누르면 한 번 옮깁니다</div>
      {LABEL_RULES.map((kind) => (
        <button key={kind} type="button" className={css.stateItem} title={`${RULE_HINT[kind]} — 라벨 밖의 행을 라벨 맨 아래로`} onClick={() => props.onGather(kind)}>
          ⇲ {LABEL_RULE_NAMES[kind]} 취합
        </button>
      ))}
      {gather ? (
        <div style={{ fontSize: 11, color: '#5F6368', padding: '2px 10px' }}>
          마지막 취합: {LABEL_RULE_NAMES[gather.kind]} · {new Date(gather.at).toLocaleString('ko-KR')}
        </div>
      ) : null}
      <label className={css.stateItem} style={{ display: 'flex', alignItems: 'center', gap: 6, borderTop: '1px solid #e3e6ea', marginTop: 4 }}>
        <input type="checkbox" checked={!!props.label?.monthly} onChange={(e) => props.onMonthly(e.target.checked)} />
        월별 정리 (인계일 기준 월별 머리행)
      </label>
      <label style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '2px 10px 4px', fontSize: 12.5 }}>
        <input type="checkbox" checked={!!props.label?.hideDone} onChange={(e) => props.onHideDone(e.target.checked)} />
        납품 완료·홀딩/캔슬 행 숨기기
      </label>
      {/* 행 색깔 — 시작·끝 행과 테두리 (팀장님 2026-12-01). 팔레트는 도구모음 것 그대로. */}
      <div className={css.stateItem} style={{ display: 'flex', alignItems: 'center', gap: 8, borderTop: '1px solid #e3e6ea', marginTop: 4, cursor: 'default' }}>
        <span>행 색깔</span>
        <ColorPalette
          title="별도관리 프로젝트 시작·끝 행과 테두리 색"
          value={props.label?.color ?? GROUP_COLOR}
          noneLabel="기본 색 (진한 빨강)"
          onPick={props.onColor}
          button={<span style={{ display: 'inline-block', width: 28, height: 14, borderRadius: 3, border: '1px solid #c4c7cc', background: props.label?.color || GROUP_COLOR, verticalAlign: 'middle' }} />}
        />
      </div>
      {/* 월별 머리행 색 (팀장님 2026-12-07). */}
      <div className={css.stateItem} style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'default' }}>
        <span>월 머리행 색깔</span>
        <ColorPalette
          title="월별 정리 머리행('26년 12월') 색"
          value={props.label?.monthColor ?? MONTH_COLOR}
          noneLabel="기본 색 (주황)"
          onPick={props.onMonthColor}
          button={<span style={{ display: 'inline-block', width: 28, height: 14, borderRadius: 3, border: '1px solid #c4c7cc', background: props.label?.monthColor || MONTH_COLOR, verticalAlign: 'middle' }} />}
        />
      </div>
    </div>
  )
}

function ConfirmPop(props: { x: number; y: number; rowCount: number; onCell: () => void; onRow: () => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useFitInView(box)
  const { onClose } = props
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div ref={box} className={css.confirmPop} style={{ left: Math.min(props.x, window.innerWidth - 220), top: Math.max(4, props.y) }} onMouseDown={(e) => e.stopPropagation()}>
      <button type="button" onClick={props.onCell} title="이 칸을 확인 — 서식이 원래대로 돌아갑니다">확인</button>
      {props.rowCount > 1 ? (
        <button type="button" onClick={props.onRow} title="이 행의 바뀐 칸을 모두 확인">행 전체 ({props.rowCount})</button>
      ) : null}
    </div>
  )
}

export function FilterPopover(props: {
  x: number
  y: number
  label: string
  values: string[]
  selected: string[]
  onApply: (values: string[]) => void
  sortable: boolean
  onSort: (dir: 'asc' | 'desc' | null) => void
  onClose: () => void
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set(props.selected.length > 0 ? props.selected : props.values))
  const [search, setSearch] = useState('')
  const shown = props.values.filter((v) => v.toLowerCase().includes(search.toLowerCase()))
  const left = Math.min(props.x, window.innerWidth - 270)
  return (
    <div ref={(el) => fitInView(el)} className={css.popover} style={{ left, top: props.y + 4 }} onMouseDown={(e) => e.stopPropagation()}>
      <div className={css.popHead}>
        <b>{props.label}</b>
        {props.sortable ? (
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            <button type="button" className={css.tool} onClick={() => props.onSort('asc')}>오름차순 ▲</button>
            <button type="button" className={css.tool} onClick={() => props.onSort('desc')}>내림차순 ▼</button>
            <button type="button" className={css.tool} onClick={() => props.onSort(null)}>원래대로</button>
          </div>
        ) : null}
        <input className={css.toolSelect} placeholder="값 검색" value={search} onChange={(e) => setSearch(e.target.value)} autoFocus />
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className={css.tool} onClick={() => setPicked(new Set(props.values))}>모두 선택</button>
          <button type="button" className={css.tool} onClick={() => setPicked(new Set())}>모두 해제</button>
        </div>
      </div>
      <div className={css.popList}>
        {shown.map((v) => (
          <label key={v} className={css.popItem}>
            <input
              type="checkbox"
              checked={picked.has(v)}
              onChange={() => {
                const next = new Set(picked)
                if (next.has(v)) next.delete(v)
                else next.add(v)
                setPicked(next)
              }}
            />
            <span>{v === BLANK ? <i>{v}</i> : v}</span>
          </label>
        ))}
      </div>
      <div className={css.popFoot}>
        <button type="button" className={css.tool} onClick={props.onClose}>닫기</button>
        <button type="button" className={css.tool} onClick={() => props.onApply([])}>필터 해제</button>
        <button
          type="button"
          className={`${css.tool} ${css.toolOn}`}
          onClick={() => props.onApply(picked.size === props.values.length ? [] : [...picked])}
        >
          적용
        </button>
      </div>
    </div>
  )
}

/** 우클릭 메뉴 — 정렬, 필터, (칸에서 열었으면) 이 값만 보기 / 이 값 빼고 보기. */
function ColumnMenu(props: {
  x: number
  y: number
  label: string
  sortable: boolean
  sort: 'asc' | 'desc' | null
  filtered: boolean
  anyFilter: boolean
  value: string | null
  onClose: () => void
  onSort: (dir: 'asc' | 'desc' | null) => void
  onFilterDialog: () => void
  onOnly: (value: string) => void
  onExcept: (value: string) => void
  onClearThis: () => void
  onClearAll: () => void
  /** 열 숨기기 · 추가 · 삭제 (팀장님 2026-11-25). count 는 고른 열 수. */
  colCount: number
  deletable: boolean
  onMerge?: () => void
  onUnmerge?: () => void
  hiddenCount: number
  onHide: () => void
  onAdd: (side: 'left' | 'right') => void
  /** 열 추가로 넣을 열 수 — 고른 열 수 (팀장님 2026-11-30). */
  addCount: number
  onDelete: () => void
  onShowHidden: () => void
  /** 경로 칸이면 그 경로 — [경로 복사] (팀장님 2026-11-25). */
  copyPath?: string | null
  onCopyPath?: () => void
  /** PO 가 발행된 번역가·감수자 칸이면 [의뢰메일 보내기] (팀장님 2026-12-01). */
  onRequestMail?: () => void
  /** PO 가 있는 번역가·감수자 칸이면 [품의 기안] — 의뢰메일 바로 밑 (팀장님 2026-12-14). */
  onApproval?: () => void
  /** PO 가 있는 번역가·감수자 칸이면 [PO 추가 발행] — 의뢰메일 보내기 바로 밑 (팀장님 2026-12-03). */
  onAddPo?: () => void
  /** 번역가·감수자 칸(들) 우클릭 [타 발행 처리] · [타 발행 해제] (팀장님 2026-12-18). */
  onOtherIssue?: () => void
  onOtherRelease?: () => void
  /** 칸 우클릭 — 메모·링크 (팀장님 2026-12-23). */
  cellTools?: { hasNote: boolean; onNote: () => void; onNoteDelete: () => void; hasLink: boolean; onLink: () => void; onLinkRemove: () => void }
  /** 작업 행의 칸이면 [수정 기록 보기] (팀장님 2026-12-02). */
  onHistory?: () => void
  onEditTask?: () => void
  /** 추가한 열의 서식 — true 날짜 / false 일반, 기본 열이면 null (메뉴 없음, 팀장님 2026-12-03). */
  dateFormat?: boolean | null
  onDateFormat?: (on: boolean) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const { onClose } = props
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  const left = Math.min(props.x, window.innerWidth - 240)
  const top = Math.min(props.y, window.innerHeight - 545)
  const short = (v: string) => (v.length > 16 ? `${v.slice(0, 16)}…` : v)
  return (
    <div ref={box} className={css.ctxMenu} style={{ left, top }} onContextMenu={(e) => e.preventDefault()}>
      <div className={css.ctxHead}>{props.label}</div>
      {props.onEditTask ? (
        <button type="button" className={css.ctxItem} onClick={props.onEditTask}>✎ 편집업무 등록</button>
      ) : null}
      {props.onMerge ? (
        <button type="button" className={css.ctxItem} onClick={props.onMerge}>⧉ 셀 합치기</button>
      ) : null}
      {props.onUnmerge ? (
        <button type="button" className={css.ctxItem} onClick={props.onUnmerge}>⧈ 셀 합치기 해제</button>
      ) : null}
      {props.cellTools ? (
        <>
          <button type="button" className={css.ctxItem} onClick={props.cellTools.onLink}>🔗 {props.cellTools.hasLink ? '링크 수정' : '링크 넣기'} (Ctrl+K)</button>
          {props.cellTools.hasLink ? (
            <button type="button" className={css.ctxItem} onClick={props.cellTools.onLinkRemove}>✖ 링크 제거</button>
          ) : null}
          <button type="button" className={css.ctxItem} onClick={props.cellTools.onNote}>✎ {props.cellTools.hasNote ? '메모 고치기' : '메모 달기'} (Shift+F2)</button>
          {props.cellTools.hasNote ? (
            <button type="button" className={css.ctxItem} onClick={props.cellTools.onNoteDelete}>✖ 메모 삭제</button>
          ) : null}
          <div className={css.ctxSep} />
        </>
      ) : null}
      {props.onHistory ? (
        <>
          <button type="button" className={css.ctxItem} onClick={props.onHistory} title="이 칸의 값이 언제·누가·어떻게 바뀌었는지">🕘 수정 기록 보기</button>
          <div className={css.ctxSep} />
        </>
      ) : null}
      {props.onRequestMail ? (
        <>
          <button type="button" className={css.ctxItem} onClick={props.onRequestMail}>✉ 의뢰메일 보내기</button>
          {props.onApproval ? (
            <button type="button" className={css.ctxItem} onClick={props.onApproval} title="이 칸의 PO 로 하이웍스 품의서를 올립니다">
              📝 품의 기안
            </button>
          ) : null}
          {props.onAddPo ? (
            <button type="button" className={css.ctxItem} onClick={props.onAddPo} title="이 칸의 값을 채운 새 PO 창을 엽니다">
              ＋ PO 추가 발행
            </button>
          ) : null}
          <div className={css.ctxSep} />
        </>
      ) : null}
      {props.onOtherIssue || props.onOtherRelease ? (
        <>
          {props.onOtherIssue ? (
            <button type="button" className={css.ctxItem} onClick={props.onOtherIssue} title="다른 행에서 이 칸 몫의 PO 까지 발행했을 때 — 칸 오른쪽 단추가 [타 발행] 으로 바뀝니다">
              🔀 타 발행 처리
            </button>
          ) : null}
          {props.onOtherRelease ? (
            <button type="button" className={css.ctxItem} onClick={props.onOtherRelease}>↩ 타 발행 해제</button>
          ) : null}
          <div className={css.ctxSep} />
        </>
      ) : null}
      {props.copyPath ? (
        <>
          <button type="button" className={css.ctxItem} onClick={props.onCopyPath} title="탐색기 주소창에 붙여 넣으세요">📋 경로 복사</button>
          <div className={css.ctxSep} />
        </>
      ) : null}
      {props.sortable ? (
        <>
          <button type="button" className={`${css.ctxItem} ${props.sort === 'asc' ? css.ctxOn : ''}`} onClick={() => props.onSort('asc')}><MenuGlyph kind="sort">▲</MenuGlyph> 오름차순 정렬</button>
          <button type="button" className={`${css.ctxItem} ${props.sort === 'desc' ? css.ctxOn : ''}`} onClick={() => props.onSort('desc')}><MenuGlyph kind="sort">▼</MenuGlyph> 내림차순 정렬</button>
          <button type="button" className={css.ctxItem} disabled={!props.sort} onClick={() => props.onSort(null)}><MenuGlyph kind="reset">↺</MenuGlyph> 원래 순서로</button>
          <div className={css.ctxSep} />
        </>
      ) : null}
      {props.value !== null ? (
        <>
          <button type="button" className={css.ctxItem} onClick={() => props.onOnly(props.value!)}>이 값만 보기: <b>{short(props.value)}</b></button>
          <button type="button" className={css.ctxItem} onClick={() => props.onExcept(props.value!)}>이 값 빼고 보기: <b>{short(props.value)}</b></button>
        </>
      ) : null}
      {props.dateFormat !== null && props.dateFormat !== undefined ? (
        <>
          <button
            type="button"
            className={`${css.ctxItem} ${props.dateFormat ? css.ctxOn : ''}`}
            onClick={() => props.onDateFormat?.(!props.dateFormat)}
            title="날짜 열: 1203, 12/3, 12월 3일 … 어떻게 적어도 12/03(목) 모양으로 보입니다 (올해가 아니면 25/12/03(수))"
          >
            📅 서식: 날짜{props.dateFormat ? ' ✓' : ''}
          </button>
          <div className={css.ctxSep} />
        </>
      ) : null}
      <button type="button" className={css.ctxItem} onClick={props.onFilterDialog}>필터…</button>
      <button type="button" className={css.ctxItem} disabled={!props.filtered} onClick={props.onClearThis}>이 열 필터 해제</button>
      <button type="button" className={css.ctxItem} disabled={!props.anyFilter} onClick={props.onClearAll}>모든 필터 해제</button>
      <div className={css.ctxSep} />
      <button type="button" className={css.ctxItem} onClick={() => props.onAdd('left')}><MenuGlyph kind="add">⇤</MenuGlyph> 왼쪽에 열 {props.addCount > 1 ? `${String(props.addCount)}개 ` : ''}추가</button>
      <button type="button" className={css.ctxItem} onClick={() => props.onAdd('right')}><MenuGlyph kind="add">⇥</MenuGlyph> 오른쪽에 열 {props.addCount > 1 ? `${String(props.addCount)}개 ` : ''}추가</button>
      <button type="button" className={css.ctxItem} onClick={props.onHide}>
        👁 열 숨기기{props.colCount > 1 ? ` (${String(props.colCount)}개)` : ''}
      </button>
      <button
        type="button"
        className={css.ctxItem}
        disabled={!props.deletable}
        title={props.deletable ? undefined : '기본 열은 삭제할 수 없습니다 — 숨기기를 쓰세요. 추가한 열만 삭제됩니다.'}
        onClick={props.onDelete}
      >
        🗑 열 삭제{props.colCount > 1 ? ` (${String(props.colCount)}개)` : ''}
      </button>
      {props.hiddenCount > 0 ? (
        <button type="button" className={css.ctxItem} onClick={props.onShowHidden}>
          숨긴 열 모두 보이기 ({String(props.hiddenCount)}개)
        </button>
      ) : null}
    </div>
  )
}

/** 진행 상태 — 한 번 누르면 펼쳐지는 목록. 상태마다 그 색으로 보인다. */
/** 영업 시트 아카이빙 — 청구상태가 이 중 하나여야 한다 (팀장님 2026-12-15: 전체 청구 요청 이상). */
const SALES_ARCHIVE_BILL: ReadonlySet<string> = new Set(['전체 청구 요청', '일부 발행', '전체 발행'])
/** 영업 시트 임의 입력 행의 PRCODE → 프로젝트 (청구 칸). */
const FREE_PROJECT_KEY = ['pmsheet', 'free-project'] as const

function StateMenu(props: {
  x: number
  y: number
  defs: PmStateDef[]
  current: string | null
  onPick: (name: string) => void
  onClose: () => void
  /** 맨 위 '(비우기)' 를 빼기 — 작업 진행상태는 비울 수 없다. */
  noClear?: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const { onClose } = props
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  useFitInView(box)
  const top = Math.min(props.y + 2, window.innerHeight - 370)
  const left = Math.min(props.x, window.innerWidth - 200)
  return (
    <div ref={box} className={css.stateMenu} style={{ left, top }}>
      {props.noClear ? null : (
        <button type="button" className={css.stateItem} style={{ background: '#fff', color: '#6b7280' }} onClick={() => props.onPick('')}>
          (비우기)
        </button>
      )}
      {props.defs.map((d) => (
        <button
          key={d.name}
          type="button"
          className={`${css.stateItem} ${d.name === props.current ? css.stateItemOn : ''}`}
          style={{ background: d.bg ?? '#fff', color: d.fg ?? undefined, fontWeight: d.bold ? 700 : undefined }}
          onClick={() => props.onPick(d.name)}
        >
          {d.name}
        </button>
      ))}
    </div>
  )
}

/** 업무 칸 목록 — 작업 등록창의 '작업 종류' 와 같은 목록, 맨 아래 '직접 입력' (팀장님 2026-11-26). */
function TaskMenu(props: {
  x: number
  y: number
  options: { value: string; label: string }[]
  current: string
  onPick: (code: string) => void
  onFree: (text: string) => void
  onClose: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  useFitInView(box)
  const [typing, setTyping] = useState(false)
  const [text, setText] = useState('')
  const { onClose } = props
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])
  const height = Math.min(360, props.options.length * 30 + 44)
  return (
    <div
      ref={box}
      className={css.stateMenu}
      style={{ left: Math.min(props.x, window.innerWidth - 220), top: Math.min(props.y + 2, window.innerHeight - height - 8), minWidth: 180, maxHeight: 360, overflow: 'auto' }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={`${css.stateItem} ${o.value === props.current ? css.stateItemOn : ''}`}
          onClick={() => props.onPick(o.value)}
          title="프로젝트의 작업에도 반영됩니다"
        >
          {o.label}
        </button>
      ))}
      {typing ? (
        <input
          className={css.taskFree}
          autoFocus
          placeholder="직접 입력 후 Enter (시트에만)"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && text.trim()) props.onFree(text.trim())
          }}
        />
      ) : (
        <button type="button" className={css.stateItem} style={{ color: '#1a73e8' }} onClick={() => setTyping(true)} title="시트에만 남고 프로젝트에는 반영되지 않습니다">
          ✎ 직접 입력…
        </button>
      )}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Style helpers                                                              */
/* -------------------------------------------------------------------------- */

function toCellStyle(
  style: PmStyle,
  group?: { groupEdge: 'l' | 'r' | null; groupTop: boolean; groupBottom: boolean; color?: string },
): CellStyle & { background?: string } {
  const out: Record<string, unknown> = {}
  if (style.bg) out.background = style.bg
  if (style.fg) out.color = style.fg
  if (style.border && style.border !== 'none' && style.borderSides) {
    const b = { color: style.borderColor ?? '#000000', width: style.border === 'thick' ? '2px' : '1px', style: 'solid' }
    const border: Record<string, unknown> = {}
    if (style.borderSides.includes('t')) border.top = b
    if (style.borderSides.includes('b')) border.bottom = b
    if (style.borderSides.includes('l')) border.left = b
    if (style.borderSides.includes('r')) border.right = b
    out.border = border
  }
  if (group && (group.groupEdge || group.groupTop || group.groupBottom)) {
    const g = { color: group.color ?? GROUP_COLOR, width: '3px', style: 'solid' }
    const border = { ...((out.border as Record<string, unknown>) ?? {}) }
    if (group.groupEdge === 'l') border.left = g
    if (group.groupEdge === 'r') border.right = g
    if (group.groupTop) border.top = g
    if (group.groupBottom) border.bottom = g
    out.border = border
  }
  return out as CellStyle & { background?: string }
}

/** 라벨 묶음의 굵은 테두리를 칸 꾸밈에 더한다 (직접 입력한 행용, 2026-11-30). */
function withGroupEdges(style: CellStyle | undefined, g: { l: boolean; r: boolean; t: boolean; b: boolean }, color = GROUP_COLOR, width = '3px'): CellStyle {
  const e = { color, width, style: 'solid' }
  const border: Record<string, unknown> = { ...((style as { border?: Record<string, unknown> } | undefined)?.border ?? {}) }
  if (g.l) border.left = e
  if (g.r) border.right = e
  if (g.t) border.top = e
  if (g.b) border.bottom = e
  return { ...(style ?? {}), border } as CellStyle
}

function innerStyle(style: PmStyle): CSSProperties {
  const out: CSSProperties = {}
  if (style.bold) out.fontWeight = 700
  if (style.italic) out.fontStyle = 'italic'
  const deco = [style.underline ? 'underline' : '', style.strike ? 'line-through' : ''].filter(Boolean).join(' ')
  if (deco) out.textDecoration = deco
  if (style.size) out.fontSize = `calc(${String(style.size)}px * var(--pm-zoom, 1))`
  if (style.align) out.justifyContent = style.align === 'left' ? 'flex-start' : style.align === 'center' ? 'center' : 'flex-end'
  if (style.align) out.textAlign = style.align
  if (style.valign) out.alignItems = style.valign === 'top' ? 'flex-start' : style.valign === 'middle' ? 'center' : 'flex-end'
  return out
}

function messageOf(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) return err.message
  return '저장하지 못했습니다.'
}

export { ACTIONS, GROUP_END }

/** 정산 칸에서 연 프로젝트 수정 창 — 프로젝트를 읽은 뒤 [청구·정산] 탭으로 (팀장님 2026-12-04). */
function BillingOpener({ projectId, onClose, onSaved }: { projectId: string; onClose: () => void; onSaved: (message: string) => void }) {
  const project = useProject(projectId)
  if (!project.data) return null
  return <ProjectFormModal project={project.data} initialTab="billing" onClose={onClose} onSaved={onSaved} />
}
