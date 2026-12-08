/**
 * IMC 업무 워크시트 (팀장님 2026-12-08, db/033) — 프로젝트마다 시트 한 장.
 *
 * 왼쪽: 사람 고르기(IMC 직원) · 그 사람이 PM 인 IMC 프로젝트 · 펴고 접는 '종료 프로젝트' → 연도 → 프로젝트.
 * 오른쪽: 고른 프로젝트의 시트 — 제목, '프로젝트 수익 관리 현황'(세부작업) + 요약, '예산 사용내역'(IMC PO + PO 없는 줄).
 *
 * 고치기: 그 프로젝트의 PM 이거나 팀장 이상인 IMC 직원, 관리자 (서버가 mayEdit 로 알려 주고 쓰기마다 다시 본다).
 * 사용내역의 PO 없는 줄은 칸을 떠날 때 저장된다. [등록] = 그 줄 값을 채운 IMC PO 등록창, [PO 생성됨] = 그 PO 수정창.
 */
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router'
import { useProfile, usePurchaseOrder } from '@/apis/queries/neotms.query'
import { useUpdateJob } from '@/apis/queries/neotms.mutation'
import type { JobSubtask } from '@/apis/neotms.types'
import {
  useImcSheet,
  useImcSheetLineWrites,
  useImcSheetPeople,
  useImcSheetProjects,
  type ImcDeduct,
  type ImcSheetJob,
  type ImcSheetLineInput,
  type ImcSheetProject,
} from '@/apis/imcSheet.api'
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog'
import { CalendarGlyph, CalendarPopup } from '@/shared/ui/DateField'
import { ErrorNotice, SuccessNotice } from '@/shared/ui/Feedback'
import { Modal } from '@/shared/ui/Modal'
import ui from '@/shared/ui/ui.module.css'
import { formatMoney } from '@/shared/utils/money'
import { todayKst } from '@/shared/utils/format'
import { normalizeAmount, normalizeDay, parseClipboard } from '@/features/payment/settlePaste'
import { centsToText, DEDUCT_KINDS, isBlankSubtask } from '@/features/imc/imc'
import { ImcPoModal } from '@/features/imc/ImcPoModal'
import { SubtaskEditor } from '@/features/imc/SubtaskEditor'
import { dayLabel, lineIso, withDay, type Line } from '@/features/imc/poGrid'
import { useRowDeselect } from '@/features/imc/useRowDeselect'
import sub from '@/features/imc/SubtaskEditor.module.css'
import {
  afterCents,
  buildSpendRows,
  isBlankSpend,
  poStatus,
  spendCents,
  summary,
  topRows,
  topTotals,
  type SpendRow,
} from './imcSheetCalc'
import css from './ImcSheetView.module.css'

const ENDED = '종료'
const DEDUCT_BG: Record<ImcDeduct, string> = { vat: '#FFC8AA', wht: '#FFE5A0', none: '#E8EAED' }
const money = (c: bigint | null) => (c === null ? '' : formatMoney(centsToText(c)))

/* -------------------------------------------------------------------------- */
/* 화면 — 왼쪽 목록 + 시트                                                       */
/* -------------------------------------------------------------------------- */

export function ImcSheetView() {
  const { data: profile } = useProfile()
  const [params, setParams] = useSearchParams()
  const people = useImcSheetPeople()
  const staffId = params.get('s') || profile?.staffId || null
  const projects = useImcSheetProjects(staffId)
  const items = projects.data?.items ?? []
  const live = items.filter((p) => p.prjState !== ENDED)
  const ended = items.filter((p) => p.prjState === ENDED)
  const years = [...new Set(ended.map((p) => p.year))].sort((a, b) => b - a)
  const asked = params.get('p')
  const projectId = asked && items.some((p) => p.id === asked) ? asked : (live[0]?.id ?? null)
  const pickedEnded = ended.some((p) => p.id === projectId)
  const [endedOpen, setEndedOpen] = useState(false)
  const [yearOpen, setYearOpen] = useState<Set<number>>(new Set())

  const pick = (id: string) => {
    const next = new URLSearchParams(params)
    next.set('p', id)
    setParams(next, { replace: true })
  }
  const pickPerson = (id: string) => {
    const next = new URLSearchParams(params)
    next.set('s', id)
    next.delete('p')
    setParams(next, { replace: true })
  }
  const toggleYear = (y: number) => {
    const next = new Set(yearOpen)
    if (next.has(y)) next.delete(y)
    else next.add(y)
    setYearOpen(next)
  }

  const peopleList = people.data?.items ?? []
  const meListed = peopleList.some((p) => p.id === profile?.staffId)
  const projectButton = (p: ImcSheetProject) => (
    <button key={p.id} type="button" className={`${css.prj} ${p.id === projectId ? css.prjOn : ''}`} onClick={() => pick(p.id)} title={p.prjName ?? p.prjCode}>
      <span className={css.prjName}>{p.prjName || p.prjCode}</span>
      <span className={css.prjMeta}>
        {p.prjCode}
        {p.prjState ? <em>{p.prjState}</em> : null}
      </span>
    </button>
  )

  return (
    <div className={css.page}>
      <aside className={css.side}>
        <div className={css.sideHead}>IMC 업무 워크시트</div>
        <label className={css.personLabel} htmlFor="imc-sheet-person">
          사람
        </label>
        <select id="imc-sheet-person" className={ui.select} value={staffId ?? ''} onChange={(e) => pickPerson(e.target.value)}>
          {profile && !meListed ? <option value={profile.staffId}>나 ({profile.name})</option> : null}
          {peopleList.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name ?? p.id}
              {p.team || p.position ? ` — ${[p.team, p.position].filter(Boolean).join(' · ')}` : ''}
            </option>
          ))}
        </select>

        <div className={css.group}>진행 프로젝트</div>
        {projects.isLoading ? <p className={css.empty}>불러오는 중…</p> : null}
        {!projects.isLoading && live.length === 0 ? <p className={css.empty}>PM 으로 들어간 진행 중인 IMC 프로젝트가 없습니다.</p> : null}
        {live.map(projectButton)}

        <button type="button" className={css.folder} aria-expanded={endedOpen || pickedEnded} onClick={() => setEndedOpen(!(endedOpen || pickedEnded))}>
          {endedOpen || pickedEnded ? '▾' : '▸'} 종료 프로젝트 <span>{ended.length}</span>
        </button>
        {endedOpen || pickedEnded
          ? years.map((y) => {
              const inYear = ended.filter((p) => p.year === y)
              const open = yearOpen.has(y) || inYear.some((p) => p.id === projectId)
              return (
                <div key={y} className={css.year}>
                  <button type="button" className={css.yearBtn} aria-expanded={open} onClick={() => toggleYear(y)}>
                    {open ? '▾' : '▸'} {y > 0 ? `${String(y)}년` : '연도 없음'} <span>{inYear.length}</span>
                  </button>
                  {open ? inYear.map(projectButton) : null}
                </div>
              )
            })
          : null}
        {(endedOpen || pickedEnded) && ended.length === 0 ? <p className={css.empty}>종료된 프로젝트가 없습니다.</p> : null}
      </aside>

      <main className={css.main}>
        <ErrorNotice error={projects.error ?? people.error} sticky />
        {projectId ? <ImcProjectSheet key={projectId} projectId={projectId} /> : <p className={css.empty}>왼쪽에서 프로젝트를 골라 주세요.</p>}
      </main>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* 프로젝트 시트 한 장                                                           */
/* -------------------------------------------------------------------------- */

const BLANK_TAIL = 3
let seq = 0
const newKey = () => `new:${String(++seq)}`
const blankRow = (jobId: string): SpendRow => ({ key: newKey(), jobId, subtask: '', day: '', memo: '', amount: '', kind: 'vat' })
const COLS = ['subtask', 'day', 'memo', 'amount', 'kind'] as const
type Col = (typeof COLS)[number]

function ImcProjectSheet({ projectId }: { projectId: string }) {
  const sheet = useImcSheet(projectId)
  const writes = useImcSheetLineWrites(projectId)
  const data = sheet.data
  const jobs = data?.jobs ?? []
  const fallbackJob = jobs[0]?.id ?? ''
  const mayEdit = data?.mayEdit === true
  const thisYear = Number(todayKst().slice(0, 4))
  const readDay = (t: string) => normalizeDay(t, thisYear)

  const [viewIncl, setViewIncl] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [rows, setRows] = useState<SpendRow[]>([])
  const [syncedAt, setSyncedAt] = useState(0)
  const rowsRef = useRef<SpendRow[]>([])
  const idByKey = useRef(new Map<string, string>())
  const chains = useRef(new Map<string, Promise<void>>())
  useEffect(() => {
    rowsRef.current = rows
  }, [rows])

  // 서버에서 새로 읽으면 줄을 다시 짠다 — 아직 저장 안 된(화면에만 있는) 줄은 끝에 남긴다.
  if (data && sheet.dataUpdatedAt !== syncedAt) {
    setSyncedAt(sheet.dataUpdatedAt)
    const built = buildSpendRows(data.lines, data.pos, fallbackJob)
    const local = rows.filter((r) => !r.po && !r.lineId && !isBlankSpend(r))
    const next = [...built, ...local]
    setRows(data.mayEdit ? [...next, ...Array.from({ length: BLANK_TAIL }, () => blankRow(fallbackJob))] : next)
  }

  const commit = (next: SpendRow[]) => {
    rowsRef.current = next
    setRows(next)
  }
  const patchRow = (key: string, p: Partial<SpendRow>) => commit(rowsRef.current.map((r) => (r.key === key ? { ...r, ...p } : r)))

  /** 저장할 값 — 날짜·금액을 못 읽으면 null(빨간 칸, 저장 안 함). */
  const payloadOf = (r: SpendRow): ImcSheetLineInput | null => {
    const iso = r.day.trim() ? lineIso(r as Line, readDay) : null
    if (r.day.trim() && !iso) return null
    const amount = r.amount.trim() ? normalizeAmount(r.amount) : null
    if (r.amount.trim() && amount === null) return null
    return { jobId: r.jobId || null, subtask: r.subtask.trim() || null, day: iso, memo: r.memo.trim() || null, amount, kind: r.kind }
  }
  const badDay = (r: SpendRow) => !r.po && !!r.day.trim() && !lineIso(r as Line, readDay)
  const badAmount = (r: SpendRow) => !r.po && !!r.amount.trim() && normalizeAmount(r.amount) === null

  /** 줄 저장 — 같은 줄의 저장은 차례로(두 번 만들지 않게). */
  const save = (key: string): Promise<void> => {
    const prev = chains.current.get(key) ?? Promise.resolve()
    const next = prev
      .then(async () => {
        const r = rowsRef.current.find((x) => x.key === key)
        if (!r || r.po) return
        const input = payloadOf(r)
        if (!input) return
        const id = idByKey.current.get(key) ?? r.lineId
        if (id) {
          await writes.update.mutateAsync({ id, input })
          return
        }
        if (isBlankSpend(r)) return
        const made = await writes.create.mutateAsync(input)
        idByKey.current.set(key, made.id)
        commit(rowsRef.current.map((x) => (x.key === key ? { ...x, lineId: made.id } : x)))
      })
      .catch((err: unknown) => setError(err))
    chains.current.set(key, next)
    return next
  }

  /* --- 세부작업 고르기 목록 (모든 작업의 소분류) --- */
  const subOptions = jobs.flatMap((j) =>
    j.subtasks.filter((s) => s.minor.trim()).map((s) => ({ jobId: j.id, minor: s.minor.trim(), label: jobs.length > 1 ? `${s.minor.trim()} (${j.jobName || j.jobCode || ''})` : s.minor.trim() })),
  )
  /** 소분류 칸 값 — 목록 항목은 '작업번호|소분류' 이고, 줄에는 소분류만 있다 (같은 작업 먼저). */
  const subValue = (r: SpendRow): string => {
    if (!r.subtask) return ''
    const hit = subOptions.find((o) => o.minor === r.subtask && o.jobId === r.jobId) ?? subOptions.find((o) => o.minor === r.subtask)
    return hit ? `${hit.jobId}|${hit.minor}` : r.subtask
  }

  /* --- 엑셀처럼: 방향키·Enter, 행 고르기·우클릭·끌어서 복사·붙여넣기 --- */
  const cellId = (r: number, c: number) => `imcsheet-${String(r)}-${String(c)}`
  const focusCell = (r: number, c: number) => document.getElementById(cellId(Math.max(0, Math.min(rowsRef.current.length - 1, r)), c))?.focus()
  const onKey = (r: number, c: number) => (e: KeyboardEvent<HTMLInputElement | HTMLSelectElement>) => {
    const el = e.currentTarget
    const text = el instanceof HTMLInputElement
    if ((e.key === 'Enter' && !e.shiftKey) || (text && e.key === 'ArrowDown')) {
      e.preventDefault()
      if (r === rowsRef.current.length - 1 && mayEdit) commit([...rowsRef.current, blankRow(fallbackJob)])
      setTimeout(() => focusCell(r + 1, c))
    } else if ((e.key === 'Enter' && e.shiftKey) || (text && e.key === 'ArrowUp')) {
      e.preventDefault()
      focusCell(r - 1, c)
    }
  }

  const applyCell = (r: SpendRow, col: Col, raw: string): SpendRow => {
    const t = raw.trim()
    if (col === 'subtask') {
      const hit = subOptions.find((o) => o.minor === t)
      return { ...r, subtask: t, jobId: hit?.jobId ?? r.jobId }
    }
    if (col === 'day') return { ...r, ...withDay(r as Line, t, readDay) }
    if (col === 'memo') return { ...r, memo: t }
    if (col === 'amount') return { ...r, amount: (normalizeAmount(t) ?? t).replace(/,/g, '') }
    const hit = DEDUCT_KINDS.find((d) => d.label === t || t.replace(/\s/g, '').includes(d.label.replace(/\s/g, '').replace('공제', '')))
    return hit ? { ...r, kind: hit.value } : r
  }

  const onPaste = (r: number, c: number) => (e: ClipboardEvent<HTMLInputElement>) => {
    const raw = e.clipboardData.getData('text/plain')
    if (!/[\t\n]/.test(raw.replace(/\n+$/, ''))) return
    e.preventDefault()
    const next = [...rowsRef.current]
    const touched = new Set<string>()
    parseClipboard(raw).forEach((cells, i) => {
      let at = r + i
      while (next[at]?.po) at++ // PO 줄은 건너뛴다 (PO 는 PO 창에서 고친다)
      while (next.length <= at) next.push(blankRow(fallbackJob))
      let row = next[at]!
      cells.forEach((v, k) => {
        const col = COLS[c + k]
        if (col) row = applyCell(row, col, v)
      })
      next[at] = row
      touched.add(row.key)
    })
    commit(next)
    touched.forEach((k) => void save(k))
  }

  const [selRows, setSelRows] = useState<Set<number>>(new Set())
  const [anchor, setAnchor] = useState<number | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [active, setActive] = useState<{ r: number; c: number }>({ r: 0, c: 0 })
  const [fill, setFill] = useState<{ from: { r: number; c: number }; toR: number } | null>(null)
  useRowDeselect(selRows.size > 0 && !menu, setSelRows)
  const rangeSet = (a: number, b: number) => new Set(Array.from({ length: Math.abs(a - b) + 1 }, (_, k) => Math.min(a, b) + k))
  const pickRow = (e: ReactMouseEvent, i: number) => {
    if (e.button !== 0) return
    e.preventDefault()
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
    }
  }
  const openMenu = (e: ReactMouseEvent, i: number) => {
    if (!mayEdit) return
    e.preventDefault()
    if (!selRows.has(i)) {
      setSelRows(new Set([i]))
      setAnchor(i)
    }
    setMenu({ x: Math.min(e.clientX, window.innerWidth - 200), y: Math.min(e.clientY, window.innerHeight - 120) })
  }
  const picked = [...selRows].sort((a, b) => a - b)
  const pickedLabel = picked.length === 1 ? `${String(picked[0]! + 1)}행` : `${String(picked.length)}개 행`
  const doInsert = (where: 'above' | 'below') => {
    const at = where === 'above' ? picked[0]! : picked[picked.length - 1]! + 1
    const add = Array.from({ length: picked.length }, () => blankRow(fallbackJob))
    commit([...rowsRef.current.slice(0, at), ...add, ...rowsRef.current.slice(at)])
    setSelRows(rangeSet(at, at + picked.length - 1))
    setAnchor(at)
    setMenu(null)
  }
  const [confirmDel, setConfirmDel] = useState<{ rows: SpendRow[]; saved: number } | null>(null)
  const doDelete = () => {
    setMenu(null)
    const chosen = picked.map((i) => rowsRef.current[i]).filter((r): r is SpendRow => !!r)
    const poCount = chosen.filter((r) => r.po).length
    const drafts = chosen.filter((r) => !r.po)
    if (poCount > 0) setNotice(`PO 줄 ${String(poCount)}개는 빼고 지웁니다 — PO 는 PO 화면에서 지워 주세요.`)
    const saved = drafts.filter((r) => idByKey.current.get(r.key) ?? r.lineId)
    if (saved.length > 0) setConfirmDel({ rows: drafts, saved: saved.length })
    else removeRows(drafts)
  }
  const removeRows = (drafts: SpendRow[]) => {
    const keys = new Set(drafts.map((r) => r.key))
    const ids = drafts.map((r) => idByKey.current.get(r.key) ?? r.lineId).filter((x): x is string => !!x)
    const left = rowsRef.current.filter((r) => !keys.has(r.key))
    commit(left.length > 0 ? left : [blankRow(fallbackJob)])
    setSelRows(new Set())
    setAnchor(null)
    void Promise.all(ids.map((id) => writes.remove.mutateAsync(id))).catch((err: unknown) => setError(err))
  }

  const fillMove = (ev: ReactPointerEvent<HTMLSpanElement>) => {
    if (!fill) return
    const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-sheet-pos]')
    if (!hit) return
    const r = Number((hit.dataset.sheetPos ?? '').split(':')[0])
    if (Number.isFinite(r) && r !== fill.toR) setFill({ from: fill.from, toR: r })
  }
  const fillEnd = () => {
    const f = fill
    setFill(null)
    if (!f || f.toR === f.from.r) return
    const src = rowsRef.current[f.from.r]
    const col = COLS[f.from.c]
    if (!src || !col) return
    const [a, b] = f.from.r <= f.toR ? [f.from.r, f.toR] : [f.toR, f.from.r]
    const touched: string[] = []
    const next = rowsRef.current.map((r, i) => {
      if (i < a || i > b || i === f.from.r || r.po) return r
      touched.push(r.key)
      if (col === 'subtask') return { ...r, subtask: src.subtask, jobId: src.jobId }
      if (col === 'day') return { ...r, day: src.day, iso: src.iso }
      return { ...r, [col]: src[col] }
    })
    commit(next)
    touched.forEach((k) => void save(k))
  }
  const inFill = (r: number, c: number) => !!fill && c === fill.from.c && r >= Math.min(fill.from.r, fill.toR) && r <= Math.max(fill.from.r, fill.toR)
  const handle = (r: number, c: number) =>
    mayEdit && !rows[r]?.po && ((fill && fill.from.r === r && fill.from.c === c) || (!fill && active.r === r && active.c === c)) ? (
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
  const tdProps = (r: number, c: number) => ({ 'data-sheet-pos': `${String(r)}:${String(c)}`, className: inFill(r, c) ? sub.fillRange : undefined })

  /* --- 달력 --- */
  const calAnchor = useRef<HTMLElement | null>(null)
  const [calKey, setCalKey] = useState<string | null>(null)
  const calRow = calKey ? rows.find((r) => r.key === calKey) : undefined

  /* --- [등록] / [PO 생성됨] --- */
  const [reg, setReg] = useState<{ key: string; line: Line; memo: string } | null>(null)
  const [editPoId, setEditPoId] = useState<string | null>(null)
  const editPo = usePurchaseOrder(editPoId)
  const openRegister = async (r: SpendRow) => {
    await save(r.key)
    const cur = rowsRef.current.find((x) => x.key === r.key) ?? r
    setReg({
      key: r.key,
      line: { jobId: cur.jobId || fallbackJob, subtask: cur.subtask, day: cur.day, iso: cur.iso, amount: cur.amount, kind: cur.kind },
      memo: cur.memo,
    })
  }
  const afterPoSaved = async (message: string, saved?: { id: string; poCode: string }) => {
    setNotice(message)
    if (reg && saved) {
      const id = idByKey.current.get(reg.key) ?? rowsRef.current.find((x) => x.key === reg.key)?.lineId
      try {
        if (id) await writes.update.mutateAsync({ id, input: { poId: saved.id } })
      } catch (err) {
        setError(err)
      }
    }
    await writes.refresh()
  }

  /* --- 세부작업 수정 --- */
  const [editJob, setEditJob] = useState<ImcSheetJob | null>(null)

  if (sheet.isLoading) return <p className={css.empty}>시트를 불러오는 중…</p>
  if (!data) return <ErrorNotice error={sheet.error} sticky />

  const top = topRows(jobs, viewIncl)
  const tt = topTotals(top)
  const sum = summary(jobs, rows)
  const spendTotal = rows.reduce((t, r) => t + (spendCents(r) ?? 0n), 0n)
  const afterTotal = rows.reduce((t, r) => t + (afterCents(r) ?? 0n), 0n)
  const p = data.project
  const period = [p.sday, p.eday].filter(Boolean).join(' ~ ')
  let seqNo = 0

  return (
    <div className={css.sheetWrap}>
      <div className={css.titleRow}>
        <h1 className={css.title}>{p.prjName || p.prjCode}</h1>
        <div className={css.titleMeta}>
          {p.prjCode}
          {p.prjState ? <em>{p.prjState}</em> : null}
          {period ? <span>{period}</span> : null}
          {p.pmNames.length > 0 ? <span>총괄PM {p.pmNames.join(', ')}</span> : null}
        </div>
      </div>
      {mayEdit ? null : (
        <div className={`${ui.alert} ${ui.alertInfo}`} role="note">
          보기 전용입니다 — 다른 사람의 IMC 업무 워크시트는 그 프로젝트의 PM 이나 팀장 이상만 고칠 수 있습니다.
        </div>
      )}
      {notice ? <SuccessNotice>{notice}</SuccessNotice> : null}
      <ErrorNotice error={error} />

      {/* 위쪽 — 프로젝트 수익 관리 현황 */}
      <div className={css.band}>
        <span>프로젝트 수익 관리 현황</span>
        <span className={css.bandTools}>
          <button type="button" className={`${css.basis} ${viewIncl ? '' : css.basisOn}`} onClick={() => setViewIncl(false)}>
            공급가
          </button>
          <button type="button" className={`${css.basis} ${viewIncl ? css.basisOn : ''}`} onClick={() => setViewIncl(true)}>
            부·포
          </button>
          {mayEdit
            ? jobs.map((j) => (
                <button key={j.id} type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => setEditJob(j)}>
                  세부작업 수정{jobs.length > 1 ? ` — ${j.jobName || j.jobCode || ''}` : ''}
                </button>
              ))
            : null}
        </span>
      </div>
      <div className={css.topRow}>
        <table className={css.topTable}>
          <colgroup>
            <col style={{ width: '18%' }} />
            <col style={{ width: '28%' }} />
            <col style={{ width: '18%' }} />
            <col style={{ width: '18%' }} />
            <col style={{ width: '18%' }} />
          </colgroup>
          <thead>
            <tr>
              <th>대분류</th>
              <th>소분류</th>
              <th>액면 예산</th>
              <th>실 예산</th>
              <th>잔액</th>
            </tr>
          </thead>
          <tbody>
            {top.length === 0 ? (
              <tr>
                <td colSpan={5} className={css.emptyCell}>
                  세부작업이 없습니다{mayEdit ? ' — [세부작업 수정]으로 넣어 주세요.' : '.'}
                </td>
              </tr>
            ) : null}
            {top.map((r) => (
              <tr key={r.key}>
                <td className={`${css.major} ${r.groupFirst ? '' : css.noTop} ${r.groupLast ? '' : css.noBottom}`}>{r.majorLabel ? r.major : ''}</td>
                <td>{r.minor}</td>
                <td className={css.num}>{money(r.face)}</td>
                <td className={css.num}>{money(r.real)}</td>
                <td className={`${css.num} ${r.rest !== null && r.rest < 0n ? css.neg : ''}`}>{money(r.rest)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2} className={css.sumLabel}>
                합계 ({viewIncl ? '부·포' : '공급가'})
              </td>
              <td className={css.num}>{money(tt.face)}</td>
              <td className={css.num}>{money(tt.real)}</td>
              <td className={`${css.num} ${tt.rest < 0n ? css.neg : ''}`}>{money(tt.rest)}</td>
            </tr>
          </tfoot>
        </table>
        <div className={css.summary}>
          <div>
            <span>총 예산</span>
            <b>{money(sum.budget)}</b>
          </div>
          <div>
            <span>누적 사용 금액</span>
            <b>{money(sum.used)}</b>
          </div>
          <div className={sum.left < 0n ? css.neg : ''}>
            <span>잔여 금액</span>
            <b>{money(sum.left)}</b>
          </div>
          <p>부·포 기준 · 총 예산 = 액면 예산 합계, 사용 금액 = 지출금액(공제 전) 합계</p>
        </div>
      </div>

      {/* 아래쪽 — 예산 사용내역 */}
      <div className={css.band}>
        <span>예산 사용내역</span>
        {mayEdit ? (
          <span className={css.bandTools}>
            {[1, 5, 10].map((n) => (
              <button key={n} type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={() => commit([...rowsRef.current, ...Array.from({ length: n }, () => blankRow(fallbackJob))])}>
                +{n}
              </button>
            ))}
          </span>
        ) : null}
      </div>
      <div className={`${sub.sheet} ${css.spendSheet}`}>
        <table className={sub.grid}>
          <colgroup>
            <col style={{ width: 44 }} />
            <col style={{ width: '16%' }} />
            <col style={{ width: 118 }} />
            <col />
            <col style={{ width: 120 }} />
            <col style={{ width: 112 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 104 }} />
            <col style={{ width: 72 }} />
          </colgroup>
          <thead>
            <tr>
              <th className={`${sub.corner} ${sub.letterHead}`} rowSpan={2} />
              {['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((l) => (
                <th key={l} className={`${sub.colHead} ${sub.letterHead}`}>
                  {l}
                </th>
              ))}
            </tr>
            <tr>
              {['소분류', '지출일자', '지출내역', '지출금액', '공제 분류', '공제 후 금액', 'TMS 등록', '상태'].map((n) => (
                <th key={n} className={`${sub.colHead} ${sub.nameHead}`}>
                  <span className={sub.name}>{n}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const isPo = !!r.po
              const ro = !mayEdit || isPo
              const blank = isBlankSpend(r)
              const no = blank ? '' : String(++seqNo)
              const after = afterCents(r)
              return (
                <tr key={r.key} className={`${selRows.has(i) ? sub.selRow : ''} ${isPo ? css.poRow : ''}`}>
                  <td
                    className={sub.rowHead}
                    data-row-head
                    title={no ? `순번 ${no}` : undefined}
                    onMouseDown={(e) => pickRow(e, i)}
                    onContextMenu={(e) => openMenu(e, i)}
                  >
                    {no || i + 1}
                  </td>
                  <td {...tdProps(i, 0)}>
                    <select
                      id={cellId(i, 0)}
                      className={sub.cell}
                      value={subValue(r)}
                      disabled={ro}
                      onFocus={() => setActive({ r: i, c: 0 })}
                      onKeyDown={onKey(i, 0)}
                      onChange={(e) => {
                        const hit = subOptions.find((o) => `${o.jobId}|${o.minor}` === e.target.value)
                        patchRow(r.key, hit ? { subtask: hit.minor, jobId: hit.jobId } : { subtask: '' })
                        void save(r.key)
                      }}
                      aria-label={`${String(i + 1)}행 소분류`}
                    >
                      <option value="">{subOptions.length > 0 ? '선택' : '세부작업 없음'}</option>
                      {r.subtask && !subOptions.some((o) => o.minor === r.subtask) ? <option value={r.subtask}>{r.subtask}</option> : null}
                      {subOptions.map((o) => (
                        <option key={`${o.jobId}|${o.minor}`} value={`${o.jobId}|${o.minor}`}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    {handle(i, 0)}
                  </td>
                  <td {...tdProps(i, 1)}>
                    <input
                      id={cellId(i, 1)}
                      autoComplete="off"
                      className={`${sub.cell} ${sub.cellWithPick} ${badDay(r) ? css.bad : ''}`}
                      value={r.day}
                      readOnly={ro}
                      onFocus={() => setActive({ r: i, c: 1 })}
                      onKeyDown={onKey(i, 1)}
                      onPaste={ro ? undefined : onPaste(i, 1)}
                      onChange={(e) => patchRow(r.key, { day: e.target.value, iso: undefined })}
                      onBlur={() => {
                        if (ro) return
                        // 칸을 떠나면 어떤 모양으로 넣었든 'mm월 dd일' 로 (시트 날짜 칸 규칙, 팀장님 2026-12-08).
                        const cur = rowsRef.current.find((x) => x.key === r.key) ?? r
                        const next = withDay(cur as Line, cur.day, readDay)
                        patchRow(r.key, { day: next.day, iso: next.iso })
                        void save(r.key)
                      }}
                      title={badDay(r) ? '날짜를 읽을 수 없습니다 (예: 1207, 2026-12-07)' : (r.iso ?? undefined)}
                      aria-label={`${String(i + 1)}행 지출일자`}
                    />
                    {ro ? null : (
                      <button
                        type="button"
                        className={ui.dateIcon}
                        style={{ width: 20, height: 20, right: 2 }}
                        tabIndex={-1}
                        aria-expanded={calKey === r.key}
                        aria-label={`${String(i + 1)}행 지출일자 달력`}
                        title="달력"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={(e) => {
                          calAnchor.current = e.currentTarget
                          setCalKey(calKey === r.key ? null : r.key)
                        }}
                      >
                        <CalendarGlyph />
                      </button>
                    )}
                    {handle(i, 1)}
                  </td>
                  <td {...tdProps(i, 2)}>
                    <input
                      id={cellId(i, 2)}
                      autoComplete="off"
                      className={sub.cell}
                      value={r.memo}
                      readOnly={ro}
                      onFocus={() => setActive({ r: i, c: 2 })}
                      onKeyDown={onKey(i, 2)}
                      onPaste={ro ? undefined : onPaste(i, 2)}
                      onChange={(e) => patchRow(r.key, { memo: e.target.value })}
                      onBlur={() => (ro ? undefined : void save(r.key))}
                      title={r.memo || undefined}
                      aria-label={`${String(i + 1)}행 지출내역`}
                    />
                    {handle(i, 2)}
                  </td>
                  <td {...tdProps(i, 3)}>
                    <input
                      id={cellId(i, 3)}
                      autoComplete="off"
                      inputMode="decimal"
                      className={`${sub.cell} ${sub.num} ${badAmount(r) ? css.bad : ''}`}
                      value={r.amount === '' ? '' : normalizeAmount(r.amount) ? formatMoney(normalizeAmount(r.amount)) : r.amount}
                      readOnly={ro}
                      onFocus={() => setActive({ r: i, c: 3 })}
                      onKeyDown={onKey(i, 3)}
                      onPaste={ro ? undefined : onPaste(i, 3)}
                      onChange={(e) => patchRow(r.key, { amount: e.target.value.replace(/,/g, '') })}
                      onBlur={() => (ro ? undefined : void save(r.key))}
                      aria-label={`${String(i + 1)}행 지출금액`}
                    />
                    {handle(i, 3)}
                  </td>
                  <td {...tdProps(i, 4)}>
                    <select
                      id={cellId(i, 4)}
                      className={sub.cell}
                      value={r.kind}
                      disabled={ro}
                      onFocus={() => setActive({ r: i, c: 4 })}
                      onKeyDown={onKey(i, 4)}
                      onChange={(e) => {
                        patchRow(r.key, { kind: e.target.value as ImcDeduct })
                        void save(r.key)
                      }}
                      style={{ background: blank ? undefined : DEDUCT_BG[r.kind] }}
                      aria-label={`${String(i + 1)}행 공제 분류`}
                    >
                      {DEDUCT_KINDS.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                    {handle(i, 4)}
                  </td>
                  <td className={sub.calc}>{blank ? '' : money(after)}</td>
                  <td className={css.regCell}>
                    {isPo ? (
                      <button
                        type="button"
                        className={`${css.regBtn} ${css.regDone}`}
                        disabled={!mayEdit}
                        title={mayEdit ? `${r.po!.poCode} — 눌러서 수정` : r.po!.poCode}
                        onClick={() => setEditPoId(r.po!.id)}
                      >
                        PO 생성됨
                      </button>
                    ) : blank || !mayEdit ? null : (
                      <button
                        type="button"
                        className={css.regBtn}
                        disabled={badDay(r) || badAmount(r)}
                        title="이 줄 값으로 IMC PO 등록창을 엽니다"
                        onClick={() => void openRegister(r)}
                      >
                        등록
                      </button>
                    )}
                  </td>
                  <td className={css.stateCell}>{isPo ? poStatus(r.po!) : blank ? '' : '미등록'}</td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className={sub.sumRow}>
              <td className={sub.rowHead}>∑</td>
              <td colSpan={3} className={sub.sumLabel}>
                합계
              </td>
              <td className={sub.sumCell}>{money(spendTotal)}</td>
              <td />
              <td className={sub.sumCell}>{money(afterTotal)}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>

      {menu && picked.length > 0
        ? createPortal(
            <div className={sub.menu} style={{ left: menu.x, top: menu.y }} role="menu" onMouseDown={(e) => e.stopPropagation()}>
              <button type="button" role="menuitem" onClick={() => doInsert('above')}>
                위에 {picked.length}행 삽입
              </button>
              <button type="button" role="menuitem" onClick={() => doInsert('below')}>
                아래에 {picked.length}행 삽입
              </button>
              <hr />
              <button type="button" role="menuitem" className={sub.menuDanger} onClick={doDelete}>
                {pickedLabel} 삭제
              </button>
              <hr />
              <button type="button" role="menuitem" onClick={() => setMenu(null)}>
                닫기
              </button>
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
            patchRow(calRow.key, { day: dayLabel(next), iso: next })
            setCalKey(null)
            void save(calRow.key)
          }}
          onClose={() => setCalKey(null)}
        />
      ) : null}

      {confirmDel ? (
        <ConfirmDialog
          title="줄 지우기"
          message={`저장된 줄 ${String(confirmDel.saved)}개를 지울까요?`}
          detail="PO 가 없는 시트 줄만 지웁니다. 되돌릴 수 없습니다."
          confirmLabel="지우기"
          onConfirm={() => {
            removeRows(confirmDel.rows)
            setConfirmDel(null)
          }}
          onCancel={() => setConfirmDel(null)}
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

      {editPoId && editPo.data ? (
        <ImcPoModal
          purchaseOrder={editPo.data}
          fixedJob={null}
          jobScopeProjectId={projectId}
          onKindChange={() => undefined}
          onClose={() => setEditPoId(null)}
          onSaved={(m) => void afterPoSaved(m)}
        />
      ) : null}

      {editJob ? (
        <SubtaskEditModal
          job={editJob}
          onClose={() => setEditJob(null)}
          onSaved={(m) => {
            setNotice(m)
            void writes.refresh()
          }}
        />
      ) : null}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* 세부작업 수정 — 작업 등록창과 같은 엑셀 표                                      */
/* -------------------------------------------------------------------------- */

function SubtaskEditModal({ job, onClose, onSaved }: { job: ImcSheetJob; onClose: () => void; onSaved: (message: string) => void }) {
  const updateJob = useUpdateJob()
  const [rows, setRows] = useState<JobSubtask[]>(() => job.subtasks.map((s) => ({ ...s })))
  const [dirty, setDirty] = useState(false)
  const save = async () => {
    await updateJob.mutateAsync({ id: job.id, input: { jobSubtasks: rows.filter((r) => !isBlankSubtask(r)) } })
    onSaved(`${job.jobName || job.jobCode || '작업'} 세부작업을 저장했습니다.`)
    onClose()
  }
  return (
    <Modal
      title={`세부작업 수정 — ${job.jobName || job.jobCode || ''}`}
      onClose={onClose}
      isDirty={dirty && !updateJob.isPending}
      width={980}
      footer={
        <>
          <button type="button" className={ui.btn} onClick={onClose} disabled={updateJob.isPending}>
            취소
          </button>
          <button type="button" className={`${ui.btn} ${ui.btnPrimary}`} onClick={() => void save()} disabled={updateJob.isPending}>
            {updateJob.isPending ? '저장 중…' : '저장'}
          </button>
        </>
      }
    >
      <ErrorNotice error={updateJob.error} />
      <SubtaskEditor
        rows={rows}
        onChange={(next) => {
          setRows(next)
          setDirty(true)
        }}
        salesSupply={null}
        faceDefault
        realDefault
        diffDefault
      />
    </Modal>
  )
}
