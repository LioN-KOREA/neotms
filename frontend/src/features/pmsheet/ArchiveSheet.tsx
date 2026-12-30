/**
 * '완료 업무' 시트 (팀장님 2026-11-26, db/016) — 내 업무에서 [아카이빙] 으로 보낸 납품 완료 행의 보관함.
 *
 * 열 구성은 내 업무와 같다(추가한 열·순서·폭·숨김 포함). 행은 인계일 순이고, 'yyyy년 mm월' 라벨 줄
 * (지난해는 그 위에 상·하반기 줄)로 묶여 [+]/[−] 로 접고 편다.
 *
 * 칸은 읽기만 한다. 행ID 왼쪽 '선택' 열로 고르고(하나·여럿, Shift 로 범위), 경로 오른쪽 '이동' 열 또는 위의
 * 단추로 [내 업무 이동]·[추가 업무] (팀장님 2026-12-02, archiveActions.ts).
 */
import { fitInView } from '@/shared/ui/fitInView'
import { LinkText } from './LinkText'
import { fetchProjects } from '@/apis/neotms.api'
import { useNavigate } from 'react-router'
import { useEffect, useState, type CSSProperties } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  fetchSheetOf,
  orderPmRows,
  pmKeys,
  prefKindFor,
  sheetKeyOf,
  undoArchivePmRows,
  usePmArchive,
  useSheetOf,
  writePmPref,
  type PmArchiveRow,
  type PmFreeRow,
  type PmLabel,
  type PmStyle,
} from '@/apis/pmsheet.api'
import { askConfirm } from '@/shared/ui/dialogs'
import { ErrorNotice } from '@/shared/ui/Feedback'
import { todayKst } from '@/shared/utils/format'
import { COPY_REMARK, COPY_STATE, freeRowOfArchive, planRestore } from './archiveActions'
import { PAST_UNITS, archiveLines, collapsedExceptMonth, defaultCollapsed, filterLines, visibleLines, type PastUnit } from './archiveModel'
import { FilterPopover } from './PmSheet'
import { BLANK, compareValues, type Filters } from './sheetModel'
import { TOOL_ICONS } from './menuIcons'
import { buildColumns, mergeStyle, type SheetMode } from './sheetColumns'
import css from './PmSheet.module.css'
import ui from '@/shared/ui/ui.module.css'
import { archiveLabelOf, withWholeGroups } from './archiveLabel'
import { labelSpans } from './labels'
import { layoutPositions, liveFreeRows, slotsOf } from './freeRows'
import { useTableHide } from './useTableHide'

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

const STORE = 'neotms.pmArchive.collapsed'
/** [전년 라벨링] 에서 고른 단위 — 이 브라우저에 기억. */
const UNIT_STORE = 'neotms.pmArchive.pastUnit'
function readUnit(): PastUnit | null {
  try {
    const v = window.localStorage.getItem(UNIT_STORE)
    return PAST_UNITS.find((u) => u.value === v)?.value ?? null
  } catch {
    return null
  }
}
const MONTH_COLOR = '#FF6D01'
/** 지난해의 월 라벨 — 올해 달과 다른 색 (팀장님 2026-11-26). */
const PAST_MONTH_COLOR = '#3D85C6'
const HALF_COLOR = '#5F6368'

function readStored(): string[] | null {
  try {
    const raw = window.localStorage.getItem(STORE)
    const v: unknown = raw ? JSON.parse(raw) : null
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null
  } catch {
    return null
  }
}

function cellCss(style: PmStyle): CSSProperties {
  const out: CSSProperties = {}
  if (style.bg) out.background = style.bg
  if (style.fg) out.color = style.fg
  if (style.bold) out.fontWeight = 700
  if (style.italic) out.fontStyle = 'italic'
  const deco = [style.underline ? 'underline' : '', style.strike ? 'line-through' : ''].filter(Boolean).join(' ')
  if (deco) out.textDecoration = deco
  if (style.align) out.textAlign = style.align
  return out
}

export function ArchiveSheet(props: {
  staffId: string | null
  onNotice?: (m: string) => void
  onError?: (m: string) => void
  /** 옮기거나 복사한 뒤 — 내 업무로 넘어가 놓인 자리(pos)를 강조한다 (팀장님 2026-12-15). */
  onLanded?: (positions: number[]) => void
  /** 영업 업무 워크시트의 완료 업무 (2026-12-03, db/025). */
  mode?: SheetMode
}) {
  const sheetMode: SheetMode = props.mode ?? 'pm'
  const sheet = useSheetOf(sheetMode, props.staffId)
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // 올해 — 반기 줄이 생기는 기준. 화면을 여는 동안 바뀌지 않는다.
  const [thisYear] = useState(() => new Date().getFullYear())
  const archive = usePmArchive(props.staffId, sheetMode)
  // 열 필터 — 이 화면에서만 (시트를 다시 열면 풀린다).
  const [filters, setFilters] = useState<Filters>({})
  const [pop, setPop] = useState<{ key: string; x: number; y: number } | null>(null)
  useEffect(() => {
    if (!pop) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return
      setPop(null)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', close)
    }
  }, [pop])
  const filtering = Object.values(filters).some((v) => v.length > 0)
  const hide = useTableHide(`neotms.archive.hide.${sheetMode}.${props.staffId ?? 'me'}`, (key, at, close) =>
    key === 'rowNo' ? null : (
      <>
        <button
          type="button"
          className={css.stateItem}
          onClick={() => {
            setPop({ key, ...at })
            close()
          }}
        >
          ▼ 필터…
        </button>
        {(filters[key]?.length ?? 0) > 0 ? (
          <button
            type="button"
            className={css.stateItem}
            onClick={() => {
              setFilters({ ...filters, [key]: [] })
              close()
            }}
          >
            ✕ 이 열 필터 해제
          </button>
        ) : null}
      </>
    ),
  )
  const [collapsed, setCollapsed] = useState<Set<string> | null>(() => {
    const stored = readStored()
    return stored ? new Set(stored) : null
  })

  const [pastUnit, setPastUnit] = useState<PastUnit | null>(readUnit)
  const [unitMenu, setUnitMenu] = useState<{ x: number; y: number } | null>(null)
  useEffect(() => {
    if (!unitMenu) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return
      setUnitMenu(null)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', close)
    }
  }, [unitMenu])

  /* PRCODE → 그 프로젝트 상세 (팀장님 2026-12-29). 보관 행에는 코드 글자만 있어 코드가 같은 프로젝트를 찾는다. 못 찾으면 목록 검색. */
  const openProject = async (code: string) => {
    try {
      const page = await fetchProjects({ q: code, limit: 20 })
      const hit = page.items.find((x) => x.prjCode.trim().toLowerCase() === code.toLowerCase())
      void navigate(hit ? `/projects/${encodeURIComponent(hit.id)}` : `/projects?q=${encodeURIComponent(code)}`)
    } catch (err) {
      props.onError?.(messageOf(err))
    }
  }

  if (archive.isLoading || sheet.isLoading) return <p style={{ padding: 16 }}>완료 업무를 불러오는 중…</p>
  if (archive.error) return <ErrorNotice error={archive.error} sticky />

  const allColumns = buildColumns(sheet.data?.prefs.columns, sheetMode)
  const columns = allColumns.filter((c) => !hide.cols.has(c.key))
  const rows: PmArchiveRow[] = archive.data ?? []
  const isBand = (r: PmArchiveRow) => archiveLabelOf(r.cells)?.role === 'end'
  const lines = archiveLines(rows, thisYear, isBand, pastUnit)
  const shut = collapsed ?? defaultCollapsed(lines)
  const textOf = (r: PmArchiveRow, key: string) => r.cells[key]?.t || BLANK
  // 필터 중에는 접기·행 숨기기와 상관없이 맞는 것을 모두 보여 준다.
  const opened = filtering
    ? filterLines(lines, filters, textOf, (r) => archiveLabelOf(r.cells)?.id ?? null, isBand)
    : visibleLines(lines, shut)
  const found = opened.filter((l) => l.kind === 'row' && !isBand(l.row)).length
  const valuesOf = (key: string) => [...new Set(rows.filter((r) => !isBand(r)).map((r) => textOf(r, key)))].sort((a, b) => (a === BLANK ? 1 : b === BLANK ? -1 : compareValues(a, b)))
  const rowIds = opened.flatMap((l) => (l.kind === 'row' ? [l.row.id] : []))
  const rowArrows = hide.arrows('rows', rowIds)
  const colArrows = hide.arrows('cols', allColumns.map((c) => c.key))
  const shown = filtering ? opened : opened.filter((l) => l.kind !== 'row' || !hide.rows.has(l.row.id))
  const save = (next: Set<string>) => {
    setCollapsed(next)
    try {
      window.localStorage.setItem(STORE, JSON.stringify([...next]))
    } catch {
      /* 저장이 막힌 브라우저 — 이번 화면에서만 기억한다. */
    }
  }
  const toggle = (id: string) => {
    const next = new Set(shut)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    save(next)
  }
  // 지난해 묶음을 다시 짠 뒤에는 처음 열 때처럼 접어 둔다.
  const relabel = (unit: PastUnit) => {
    setUnitMenu(null)
    setPastUnit(unit)
    try {
      window.localStorage.setItem(UNIT_STORE, unit)
    } catch {
      /* 저장이 막힌 브라우저 — 이번 화면에서만 기억한다. */
    }
    const past = archiveLines(rows, thisYear, isBand, unit).filter((l) => l.kind === 'half' || (l.kind === 'month' && l.past))
    save(new Set([...shut, ...past.map((l) => l.id)]))
  }
  const groupIds = lines.filter((l) => l.kind !== 'row').map((l) => l.id)
  const firstWidth = Math.max(columns[0]?.width ?? 56, 56)

  /* 선택 (팀장님 2026-12-02) — 하나·여럿, Shift+클릭은 범위. 없어진 행은 저절로 빠진다. */
  const shownRows = shown.flatMap((l) => (l.kind === 'row' && !isBand(l.row) ? [l.row] : []))
  const live = new Set(rows.map((r) => r.id))
  const selected = rows.filter((r) => picked.has(r.id))
  const allOn = shownRows.length > 0 && shownRows.every((r) => picked.has(r.id))
  const pick = (id: string, on: boolean, shift: boolean) => {
    const next = new Set([...picked].filter((x) => live.has(x)))
    const ids = shownRows.map((r) => r.id)
    const a = anchor ? ids.indexOf(anchor) : -1
    const b = ids.indexOf(id)
    const range = shift && a >= 0 && b >= 0 ? ids.slice(Math.min(a, b), Math.max(a, b) + 1) : [id]
    for (const x of range) {
      if (on) next.add(x)
      else next.delete(x)
    }
    setPicked(next)
    setAnchor(id)
  }
  const pickAll = (on: boolean) => setPicked(on ? new Set(shownRows.map((r) => r.id)) : new Set())

  /* [내 업무 이동]·[추가 업무] — 고른 행(줄 순서대로)을 내 업무의 비어 있는 첫 자리부터. */
  const owner = props.staffId ?? undefined
  const kinds = buildColumns({ ...(sheet.data?.prefs.columns ?? {}), hidden: [] }, sheetMode).map((c) => ({ key: c.key, kind: c.spec.kind, source: c.spec.source }))
  const inOrder = (list: readonly PmArchiveRow[]) => {
    const order = lines.flatMap((l) => (l.kind === 'row' ? [l.row.id] : []))
    return [...list].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
  }
  const run = async (mode: 'move' | 'copy', list: readonly PmArchiveRow[]) => {
    if (list.length === 0 || busy) return
    // 라벨 묶음의 행을 옮기면 묶음 전체가 라벨 그대로 (팀장님 2026-12-16). 추가 업무는 고른 행만 낱개로.
    const chosen = mode === 'move' ? withWholeGroups(rows, list) : list
    const n = String(chosen.filter((r) => !isBand(r)).length)
    const grouped = mode === 'move' && chosen.some((r) => !!archiveLabelOf(r.cells))
    const ok = await askConfirm(
      mode === 'move'
        ? {
            title: '내 업무 이동',
            message: `${n}건을 내 업무로 옮깁니다.`,
            detail: '완료 업무에서는 지워지고, 내 업무의 구분선 위 첫 빈 행(없으면 구분선 바로 위)에 놓입니다. 진행 상태는 그대로(납품 완료)입니다.' + (grouped ? ' 별도관리 프로젝트는 묶음 전체가 라벨 그대로 돌아옵니다.' : ''),
            confirmLabel: '옮기기',
          }
        : {
            title: '추가 업무',
            message: `${n}건을 내 업무에 복사합니다.`,
            detail: `완료 업무의 행은 그대로 남고, 내 업무의 구분선 위 첫 빈 행(없으면 구분선 바로 위)에 놓입니다. 인계일은 오늘, 업무·번역가 ~ D·시간은 빈칸, 진행 상태는 '${COPY_STATE}', 비고는 '${COPY_REMARK}' 로 복사됩니다 (작업과 연결되지 않은 빈 줄 — PRCODE 로 프로젝트·PO 발행은 됩니다).`,
            confirmLabel: '복사하기',
          },
    )
    if (!ok) return
    setBusy(true)
    try {
      const items = inOrder(chosen)
      const fresh = await fetchSheetOf(sheetMode, props.staffId)
      // 이동·추가 업무 모두 위에서부터 구분선 위의 첫 전체 공란 행 — 없으면 구분선 바로 위에 끼운다 (팀장님 2026-12-15).
      // 라벨 묶음은 이어진 자리가 필요하다.
      const groupOf = (r: PmArchiveRow) => (mode === 'move' ? (archiveLabelOf(r.cells)?.id ?? null) : null)
      const units: { group: string | null; rows: PmArchiveRow[] }[] = []
      for (const r of items) {
        const group = groupOf(r)
        const same = group ? units.find((u) => u.group === group) : undefined
        if (same) same.rows.push(r)
        else units.push({ group, rows: [r] })
      }
      const view = fresh.prefs.view ?? {}
      const liveFree = liveFreeRows(view.freeRows)
      const { posOf } = layoutPositions(fresh.rows.map((j) => ({ jobId: j.jobId, ordNo: j.ordNo })), liveFree)
      const insideLabel = new Set(labelSpans(slotsOf(posOf, liveFree), liveFree, view.labels).flatMap((sp) => sp.members))
      const plan = planRestore(fresh.rows, view.freeRows, units.map((u) => u.rows.length), (slot) => insideLabel.has(slot))
      const slots = plan.slots
      const today = todayKst()
      const made: PmFreeRow[] = []
      const jobs: { id: string; jobId: string; pos: number }[] = []
      const freeIds: string[] = []
      const restored: PmLabel[] = []
      units.flatMap((u) => u.rows).forEach((r, i) => {
        const pos = slots[i]!
        const mark = mode === 'move' ? archiveLabelOf(r.cells) : null
        if (mark?.role === 'start') restored.push({ ...(mark.label ?? { id: mark.id, color: mark.color }), jobId: r.jobId ?? null })
        if (mode === 'move' && r.jobId) {
          jobs.push({ id: r.id, jobId: r.jobId, pos })
          return
        }
        if (mode === 'move') freeIds.push(r.id)
        if (mark?.role === 'end') made.push({ pos, values: {}, label: { id: mark.id, role: 'end' } })
        else {
          // 시작 행의 색칠은 라벨이 다시 입힌다 — 칸 서식으로 남기지 않는다.
          const free = freeRowOfArchive(mark?.role === 'start' ? { ...r, rowStyle: {} } : r, kinds, pos, mode === 'copy' ? { today } : null)
          made.push(mark?.role === 'start' ? { ...free, label: { id: mark.id, role: 'start' } } : free)
        }
      })
      // 빈 줄을 먼저 쓰고 그다음 보관 행을 지운다 — 중간에 끊겨도 잃지 않게(두 군데 남을 뿐).
      // 구분선 위에 끼웠으면 아래 행(빈 줄·작업)이 한 줄씩 밀린 배치까지 함께 저장한다.
      const shifted = fresh.rows.filter((j) => plan.jobPos.has(j.jobId) && plan.jobPos.get(j.jobId) !== j.ordNo).map((j) => ({ jobId: j.jobId, ordNo: plan.jobPos.get(j.jobId)! }))
      const nextFree = [...plan.freeRows, ...made]
      if (made.length > 0 || restored.length > 0 || JSON.stringify(plan.freeRows) !== JSON.stringify(view.freeRows ?? [])) {
        const labels = [...(view.labels ?? []).filter((l) => !restored.some((x) => x.id === l.id)), ...restored]
        await writePmPref(owner, prefKindFor(sheetMode, 'view'), { ...view, freeRows: nextFree, ...(restored.length > 0 ? { labels } : {}) })
      }
      if (jobs.length > 0) await undoArchivePmRows(owner, jobs.map((j) => j.id), jobs.map((j) => j.jobId))
      const ordered = [...shifted, ...jobs.map((j) => ({ jobId: j.jobId, ordNo: j.pos }))]
      if (ordered.length > 0) await orderPmRows(owner, ordered)
      if (freeIds.length > 0) await undoArchivePmRows(owner, freeIds, [])
      if (mode === 'move') setPicked(new Set([...picked].filter((x) => !list.some((r) => r.id === x))))
      await Promise.all([
        qc.invalidateQueries({ queryKey: sheetKeyOf(sheetMode, props.staffId) }),
        qc.invalidateQueries({ queryKey: pmKeys.archive(props.staffId, sheetMode) }),
      ])
      props.onNotice?.(mode === 'move' ? `${n}건을 내 업무로 옮겼습니다.` : `${n}건을 내 업무에 복사했습니다.`)
      props.onLanded?.(slots)
    } catch (err) {
      props.onError?.(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  /* '이동' 열 — 경로 바로 오른쪽(경로가 숨겨져 있으면 맨 끝). */
  const pathAt = columns.findIndex((c) => c.key === 'path')
  const moveAfter = pathAt >= 0 ? pathAt : columns.length - 1
  const MOVE_W = 180
  const moveCell = (r: PmArchiveRow) => (
    <td key="__move" className={css.archiveMoveCell}>
      <button type="button" className={css.archiveMoveBtn} disabled={busy} onClick={() => void run('move', [r])} title="완료 업무에서 지우고 내 업무로 되돌립니다">
        {TOOL_ICONS.moveBack}내 업무 이동
      </button>
      <button type="button" className={css.archiveMoveBtn} disabled={busy} onClick={() => void run('copy', [r])} title="이 행을 내 업무에 복사합니다 (완료 업무에는 그대로)">
        {TOOL_ICONS.addCopy}추가 업무
      </button>
    </td>
  )

  return (
    <div className={css.archivePane}>
      <div className={css.archiveBar}>
        <b>완료 업무</b>
        <span className={css.small}>
          {rows.filter((r) => !isBand(r)).length}행 · 인계일 순 (내 업무의 [아카이빙] 으로 보낸 납품 완료 행)
        </span>
        <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 6, alignItems: 'center' }}>
          {filtering ? (
            <>
              <span className={css.small}>필터 결과 {found}행</span>
              <button type="button" className={css.iconTool} onClick={() => setFilters({})} title="모든 열의 필터를 풉니다">
                ✕ 필터 해제
              </button>
              <span className={css.archiveSep} />
            </>
          ) : null}
          {/* 고른 행에 — [모두 펼치기] 왼쪽 (팀장님 2026-12-02). */}
          <span className={css.small}>{selected.length > 0 ? `${String(selected.length)}건 선택` : '선택 없음'}</span>
          <button type="button" className={css.iconTool} disabled={busy || selected.length === 0} onClick={() => void run('move', selected)} title="고른 행을 완료 업무에서 지우고 내 업무로 되돌립니다">
            {TOOL_ICONS.moveBack}내 업무 이동
          </button>
          <button type="button" className={css.iconTool} disabled={busy || selected.length === 0} onClick={() => void run('copy', selected)} title="고른 행을 내 업무에 복사합니다 (완료 업무에는 그대로)">
            {TOOL_ICONS.addCopy}추가 업무
          </button>
          <span className={css.archiveSep} />
          <button
            type="button"
            className={css.iconTool}
            title="지난해의 묶음을 반기·분기·월 단위로 다시 만듭니다"
            onClick={(e) => setUnitMenu({ x: Math.min(e.clientX + 2, window.innerWidth - 130), y: e.clientY + 2 })}
          >
            {TOOL_ICONS.collapseAll}전년 라벨링
          </button>
          <span className={css.archiveSep} />
          <button type="button" className={css.iconTool} onClick={() => save(new Set())} title="모든 월 묶음을 펼칩니다">
            {TOOL_ICONS.expandAll}모두 펼치기
          </button>
          <button type="button" className={css.iconTool} onClick={() => save(new Set(groupIds))} title="모든 월 묶음을 접습니다">
            {TOOL_ICONS.collapseAll}모두 접기
          </button>
          <button type="button" className={css.iconTool} onClick={() => save(collapsedExceptMonth(lines, new Date()))} title="이번 달만 펼치고 다른 월 묶음은 접습니다">
            {TOOL_ICONS.collapseAll}당월 외 모두 접기
          </button>
        </span>
      </div>
      {rows.length === 0 ? (
        <p className={css.small} style={{ padding: 16 }}>
          아직 완료 업무가 없습니다. 내 업무에서 진행 상태를 &apos;납품 완료&apos; 로 바꾼 뒤 도구모음의 [아카이빙] 을 누르세요.
        </p>
      ) : (
        <div className={css.archiveScroll}>
          <table className={css.archiveTable}>
            <colgroup>
              <col style={{ width: 30 }} />
              {columns.map((c, i) => [
                <col key={c.key} style={{ width: i === 0 ? firstWidth : c.width }} />,
                i === moveAfter ? <col key="__move" style={{ width: MOVE_W }} /> : null,
              ])}
            </colgroup>
            <thead>
              <tr>
                <th title="모두 고르기 / 풀기 (펼쳐진 행)">
                  <input type="checkbox" aria-label="모두 선택" checked={allOn} onChange={(e) => pickAll(e.target.checked)} />
                </th>
                {columns.map((c, i) => [
                  <th key={c.key} title={c.spec.hint} onContextMenu={(e) => hide.open(e, 'cols', [c.key])}>
                    {colArrows(c.key)}
                    {c.label}
                    {(filters[c.key]?.length ?? 0) > 0 ? <span title="필터 적용 중"> ▼</span> : null}
                  </th>,
                  i === moveAfter ? <th key="__move">이동</th> : null,
                ])}
              </tr>
            </thead>
            <tbody>
              {shown.map((line) => {
                if (line.kind !== 'row') {
                  const open = filtering || !shut.has(line.id)
                  const isHalf = line.kind === 'half'
                  return (
                    <tr key={line.id} className={css.archiveLabel}>
                      <td colSpan={columns.length + 2} style={{ background: isHalf ? HALF_COLOR : line.kind === 'month' && line.past ? PAST_MONTH_COLOR : MONTH_COLOR }}>
                        <button
                          type="button"
                          className={css.archiveToggle}
                          style={{ marginLeft: line.depth === 1 ? 18 : 0 }}
                          title={open ? '접기' : '펼치기'}
                          disabled={filtering}
                          onClick={() => toggle(line.id)}
                        >
                          {open ? '−' : '+'}
                        </button>
                        <span>{line.label}</span>
                        <span className={css.archiveCount}>{line.count}건</span>
                      </td>
                    </tr>
                  )
                }
                const { row } = line
                const mark = archiveLabelOf(row.cells)
                const edge = mark ? `3px solid ${mark.color}` : undefined
                if (mark?.role === 'end') {
                  return (
                    <tr key={line.id}>
                      <td colSpan={columns.length + 2} style={{ height: 6, padding: 0, background: '#F8F9FA', borderTop: edge }} />
                    </tr>
                  )
                }
                return (
                  <tr
                    key={line.id}
                    className={picked.has(row.id) ? css.archivePicked : undefined}
                    onContextMenu={(e) => hide.open(e, 'rows', picked.has(row.id) ? selected.map((r) => r.id) : [row.id])}
                  >
                    <td className={css.archiveCheck} style={mark ? { borderLeft: edge, ...(mark.role === 'start' ? { borderTop: edge } : {}) } : undefined}>
                      {rowArrows(row.id)}
                      <input
                        type="checkbox"
                        aria-label={`${String(line.no)}행 선택`}
                        checked={picked.has(row.id)}
                        onChange={(e) => pick(row.id, e.target.checked, (e.nativeEvent as MouseEvent).shiftKey)}
                      />
                    </td>
                    {columns.flatMap((c, ci) => {
                      const cell = row.cells[c.key]
                      const style = mergeStyle(cell?.s, row.rowStyle, c.style)
                      const text = c.key === 'rowNo' ? String(line.no) : (cell?.t ?? '')
                      const td = (
                        <td
                          key={c.key}
                          style={{
                            ...cellCss(style),
                            ...(c.key === 'rowNo' ? { textAlign: 'center' } : {}),
                            ...(mark?.role === 'start' ? { borderTop: edge } : {}),
                            ...(ci === columns.length - 1 && mark && moveAfter !== ci ? { borderRight: edge } : {}),
                          }}
                          title={text.length > 12 ? text : undefined}
                        >
                          {c.key === 'prjCode' && text.trim() ? (
                            <button type="button" className={ui.btnLink} title="누르면 프로젝트 상세" onClick={() => void openProject(text.trim())}>
                              {text}
                            </button>
                          ) : (
                            <LinkText text={text} />
                          )}
                        </td>
                      )
                      return ci === moveAfter ? [td, moveCell(row)] : [td]
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {hide.menu}
      {unitMenu ? (
        <div ref={(el) => fitInView(el)} className={css.stateMenu} style={{ left: unitMenu.x, top: unitMenu.y, minWidth: 120 }} onMouseDown={(e) => e.stopPropagation()}>
          {PAST_UNITS.map((u) => (
            <button key={u.value} type="button" className={`${css.stateItem} ${pastUnit === u.value ? css.stateItemOn : ''}`} onClick={() => relabel(u.value)}>
              {u.label}
            </button>
          ))}
        </div>
      ) : null}
      {pop ? (
        <FilterPopover
          key={pop.key}
          x={pop.x}
          y={pop.y}
          label={columns.find((c) => c.key === pop.key)?.label ?? ''}
          values={valuesOf(pop.key)}
          selected={filters[pop.key] ?? []}
          sortable={false}
          onSort={() => {}}
          onApply={(v) => {
            setFilters({ ...filters, [pop.key]: v })
            setPop(null)
          }}
          onClose={() => setPop(null)}
        />
      ) : null}
    </div>
  )
}
