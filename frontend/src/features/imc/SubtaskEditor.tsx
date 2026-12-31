/**
 * IMC 작업의 세부작업 등록란 (팀장님 2026-12-07, db/031 job.job_subtasks).
 *
 * 세부작업은 작업을 여러 개 만드는 것이 아니라 **이 작업 한 건의 예산을 나눠 적는 것**이다.
 *   열: 대분류 / 소분류 / 액면 예산 / 실 예산 (두 칸 모두 머리 칸 단추로 공급가 ⇄ 부가세 포함가) / 차액(액면 − 실, 공급가, 자동)
 *   위: 액면 예산 합계 · 실 예산 합계 · 작업 매출액 합계 — 공급가 기준 (합계 보기 토글은 없앰, 팀장님 2026-12-08).
 * 대분류·소분류는 자유 입력이고, 같은 창에서 쓴 값은 자동완성된다. 금액 칸은 쉼표 숫자 칸.
 */
import { fitInView } from '@/shared/ui/fitInView'
import { useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useRowDeselect } from './useRowDeselect'
import { useCellPick } from '@/shared/ui/useCellPick'
import { useSheetUndo } from '@/shared/ui/useSheetUndo'
import { revealCell, sheetScrollPad } from '@/shared/ui/sheetReveal'
import type { JobSubtask } from '@/apis/neotms.types'
import { NumberInput } from '@/shared/ui/NumberInput'
import ui from '@/shared/ui/ui.module.css'
import { formatMoney } from '@/shared/utils/money'
import { centsToText, faceSupply, realSupply, subtaskDiff, toCents, withVat } from './imc'
import css from './SubtaskEditor.module.css'
import { blankSubtask, cellText, deleteSubtaskRows, insertSubtaskRows, fillSubtasks, fillTarget, isMultiCellPaste, pasteSubtasks, SUBTASK_COLS } from './subtaskGrid'

type Pos = { r: number; c: number }
/**
 * 편집 중인 칸 (팀장님 2026-12-09, 엑셀 방식). 편집 중이 아니면 칸은 '선택 상태' — 치면 내용이 통째로 바뀐다.
 *  - type: 선택 상태에서 바로 쳐서 들어옴 → 방향키는 칸 이동
 *  - edit: 더블클릭·F2 로 들어옴 → ←→ 는 글자 안 커서 이동
 * orig 는 Esc 로 되돌릴 원래 값.
 */
type Editing = Pos & { mode: 'type' | 'edit'; orig: string }

/** 합계 줄의 '합계' 칸이 덮는 열 수 (A·B). */
const SUM_LABEL_COLS = 2
const mapNull = (v: bigint | null, f: (x: bigint) => bigint): bigint | null => (v === null ? null : f(v))
const won = (c: bigint | null) => (c === null ? '-' : `${formatMoney(centsToText(c))}원`)

/** 머리 칸의 [⇄ 공급가 | 부가세 포함] 단추 — 글자 왼쪽에 둔다 (팀장님 2026-12-08). */
function BasisToggle({ on, disabled, onToggle, title }: { on: boolean; disabled: boolean; onToggle: () => void; title?: string }) {
  return (
    <button
      type="button"
      className={`${ui.vatBasisBtn} ${on ? ui.vatIncl : ui.vatSupply}`}
      aria-pressed={on}
      title={title ?? `지금: ${on ? '부가세 포함가로 입력 — 차액·합계는 공급가로 바꿔 계산합니다' : '공급가로 입력'} · 누르면 바뀝니다`}
      disabled={disabled}
      onClick={onToggle}
    >
      <span className={ui.vatBasisIcon}>⇄</span>
      {on ? '부·포' : '공급가'}
    </button>
  )
}

interface Props {
  rows: readonly JobSubtask[]
  onChange: (rows: JobSubtask[]) => void
  /** 이 작업의 매출액(공급가, 센트). 모르면 null. */
  salesSupply: bigint | null
  /** 이 작업의 매출액(부가세 포함, 센트) — 위 설명 줄 '매출액(부포 기준)'. 모르면 null. */
  salesIncl?: bigint | null
  disabled?: boolean
  /**
   * 사용자별 기억 (팀장님 2026-12-08, prefs.view.imcVat) — 세부작업이 아직 없을 때의 액면·실 예산 기준.
   * 토글을 누르면 `onPref` 로 알려 다음 작업 창도 그렇게 열린다.
   */
  faceDefault?: boolean
  realDefault?: boolean
  /** 차액 보기 기준 (팀장님 2026-12-08) — 보기만, 저장과 무관. */
  diffDefault?: boolean
  onPref?: (pref: { face?: boolean; real?: boolean; diff?: boolean }) => void
  /** 같은 프로젝트 다른 작업에서 쓴 대분류·소분류 — ▾ 목록에서 이 표 값 뒤에 붙는다 (팀장님 2026-12-09). */
  moreMajors?: readonly string[]
  moreMinors?: readonly string[]
}

export function SubtaskEditor({ rows, onChange: applyRows, salesSupply, salesIncl = null, disabled = false, faceDefault = false, realDefault = false, diffDefault = false, onPref, moreMajors = [], moreMinors = [] }: Props) {
  /** 차액을 부가세 포함으로 볼지. null = 아직 안 누름 → 기억한 값. */
  const [diffPick, setDiffPick] = useState<boolean | null>(null)
  const diffIncl = diffPick ?? diffDefault
  const faceIncl = rows.length > 0 ? rows.every((r) => r.faceVatIncl) : faceDefault
  const realIncl = rows.length > 0 ? rows.every((r) => !!r.realVatIncl) : realDefault
  const list = rows.length > 0 ? rows : [blankSubtask(faceDefault, realDefault)]
  /*
   * 맨 아래 합계 줄 (팀장님 2026-12-08) — 각 열이 지금 보이는 기준(머리 칸 토글) 그대로 더한다.
   * 액면·실 예산은 입력한 금액 그대로(포함가 토글이면 포함가 합계), 차액은 줄마다 보이는 값의 합.
   */
  const colSum = (pickC: (r: JobSubtask) => bigint | null) => list.reduce((a, r) => a + (pickC(r) ?? 0n), 0n)
  const faceShown = (r: JobSubtask) => (faceIncl ? (r.faceVatIncl ? toCents(r.face) : mapNull(faceSupply(r), withVat)) : faceSupply(r))
  const realShown = (r: JobSubtask) => (realIncl ? (r.realVatIncl ? toCents(r.real) : mapNull(realSupply(r), withVat)) : realSupply(r))
  const diffShown = (r: JobSubtask) => mapNull(subtaskDiff(r), (d) => (diffIncl ? withVat(d) : d))
  const sumFace = colSum(faceShown)
  const sumReal = colSum(realShown)
  const sumDiff = colSum(diffShown)
  /*
   * 위 설명 줄 (팀장님 2026-12-08): 매출액(부포 기준) − 액면 예산 합계(부포 기준) = 남는 금액.
   * 0원 초록 · 0원이 아니면 주황 · 마이너스 빨강.
   */
  const faceInclTotal = list.reduce((a, r) => a + (r.faceVatIncl ? (toCents(r.face) ?? 0n) : (mapNull(faceSupply(r), withVat) ?? 0n)), 0n)
  const salesInclShown = salesIncl ?? mapNull(salesSupply, withVat)
  const remain = salesInclShown === null ? null : salesInclShown - faceInclTotal
  const remainColor = remain === null ? undefined : remain === 0n ? '#1e8e3e' : remain < 0n ? '#d93025' : '#EC9820'
  /** 고른 칸 (끌어서 복사 손잡이 자리). */
  const [active, setActive] = useState<Pos | null>(null)
  /** 끌어서 복사 중 — 시작 칸과 지금 닿은 끝 칸. */
  const [fill, setFill] = useState<{ from: Pos; to: Pos } | null>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const onChange = (next: JobSubtask[]) => undoer.change(next)

  const update = (i: number, patch: Partial<JobSubtask>) => {
    undoer.change(
      list.map((r, k) => (k === i ? { ...r, ...patch } : r)),
      `${String(i)}:${Object.keys(patch).join(',')}`,
    )
  }
  const addRows = (n: number) => onChange([...list, ...Array.from({ length: n }, () => blankSubtask(faceIncl, realIncl))])

  const focusCell = (r: number, c: number) => {
    const el = sheetRef.current?.querySelector<HTMLInputElement>(`[data-sub-cell="${String(r)}:${String(c)}"]`)
    if (!el) return false
    el.focus()
    el.select()
    return true
  }

  /** 편집 중인 칸 — 없으면 고른 칸은 선택 상태. */
  const [editing, setEditing] = useState<Editing | null>(null)
  /** 실행취소 (팀장님 2026-12-10) — 바꾸는 모든 일이 이 change 를 거친다. */
  const undoer = useSheetUndo<JobSubtask[]>([...list], applyRows, () => setEditing(null))
  /** 복사한 칸 — 점선 테두리 (Esc 나 다른 칸 입력 때 사라진다). */
  const [copied, setCopied] = useState<Pos | null>(null)
  const isEditing = (r: number, c: number) => editing?.r === r && editing.c === c
  const valueAt = (r: number, c: number) => (list[r] ? cellText(list[r], c) : '')
  /** 칸 값을 바꾼다 — 금액 칸은 숫자만 (붙여넣기와 같은 규칙). */
  const setCell = (r: number, c: number, text: string) =>
    onChange(text === '' ? list.map((x, k) => (k === r ? clearCell(x, c) : x)) : pasteSubtasks(list, r, c, text, { face: faceIncl, real: realIncl }))
  const clearCell = (row: JobSubtask, c: number): JobSubtask => ({ ...row, [(['major', 'minor', 'face', 'real'] as const)[c]!]: '' })
  /* Ctrl 로 떨어진 칸 고르고 Delete (팀장님 2026-12-31). */
  const cellPick = useCellPick((cells) => {
    const next = list.map((row, r) => cells.filter((x) => x.r === r && x.c < 4).reduce((acc, x) => clearCell(acc, x.c), row))
    onChange(next)
  }, disabled)
  /** 칸을 고른다(선택 상태) — 글 전체를 골라 두어 치면 통째로 바뀐다. */
  const selectCell = (r: number, c: number) => {
    setEditing(null)
    return focusCell(r, c)
  }
  /** 아래(위) 칸으로 — 마지막 줄에서 Enter 면 줄을 늘린다. */
  const moveDown = (r: number, c: number, up: boolean, grow: boolean) => {
    if (up) return selectCell(r - 1, c)
    if (r === list.length - 1 && grow) {
      addRows(1)
      setEditing(null)
      setTimeout(() => focusCell(r + 1, c))
      return true
    }
    return selectCell(r + 1, c)
  }
  const startEdit = (el: HTMLInputElement, r: number, c: number) => {
    setEditing({ r, c, mode: 'edit', orig: valueAt(r, c) })
    setCopied(null)
    const end = el.value.length
    el.setSelectionRange(end, end)
  }

  /**
   * 엑셀처럼 (팀장님 2026-12-08·12-09):
   *  - 선택 상태: 방향키·Enter 로 칸 이동, 치면 내용이 통째로 바뀜, Delete 비우기, Backspace 비우고 입력, F2 편집, Esc 복사 표시 지우기.
   *  - 편집 상태: Enter(Shift+Enter) 확정하고 아래(위) 칸, Tab 확정하고 오른쪽, Esc 원래 값으로.
   *    바로 쳐서 들어온 편집이면 방향키도 확정하고 이동, 더블클릭·F2 편집이면 ←→ 는 글자 안 커서.
   */
  const onKey = (r: number, c: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const el = e.currentTarget
    const ed = isEditing(r, c) ? editing : null
    const k = e.key
    if (k === 'Enter') {
      e.preventDefault()
      moveDown(r, c, e.shiftKey, true)
      return
    }
    if (k === 'Tab') {
      setEditing(null)
      return
    }
    if (k === 'Escape') {
      if (ed) {
        e.preventDefault()
        e.stopPropagation()
        if (valueAt(r, c) !== ed.orig) setCell(r, c, ed.orig)
        setEditing(null)
        setTimeout(() => focusCell(r, c))
      } else if (copied) {
        e.preventDefault()
        e.stopPropagation()
        setCopied(null)
      }
      return
    }
    const arrow = k === 'ArrowUp' || k === 'ArrowDown' || k === 'ArrowLeft' || k === 'ArrowRight'
    if (arrow) {
      // 더블클릭·F2 편집 중 ←→ 는 글자 안에서 커서 이동
      if (ed?.mode === 'edit' && (k === 'ArrowLeft' || k === 'ArrowRight')) return
      e.preventDefault()
      if (k === 'ArrowDown') moveDown(r, c, false, false)
      else if (k === 'ArrowUp') moveDown(r, c, true, false)
      else if (k === 'ArrowRight') {
        if (!selectCell(r, c + 1)) el.select()
      } else if (!selectCell(r, c - 1)) el.select()
      return
    }
    if (ed) return
    // ↓ 선택 상태
    if (k === 'F2') {
      e.preventDefault()
      startEdit(el, r, c)
    } else if (k === 'Delete') {
      e.preventDefault()
      if (valueAt(r, c) !== '') setCell(r, c, '')
      setTimeout(() => focusCell(r, c))
    } else if (k === 'Backspace') {
      e.preventDefault()
      setEditing({ r, c, mode: 'type', orig: valueAt(r, c) })
      setCopied(null)
      if (valueAt(r, c) !== '') setCell(r, c, '')
    } else if (k.length === 1 || k === 'Process' || k === 'Unidentified') {
      // 치는 글자가 내용 전체를 바꾸도록 — 글 전체를 골라 둔다 (한글 입력 포함)
      el.select()
    }
  }
  /** 선택 상태에서 글이 들어오면 '바로 쳐서 편집' 으로. */
  const onInput = (r: number, c: number) => () => {
    if (isEditing(r, c)) return
    setEditing({ r, c, mode: 'type', orig: valueAt(r, c) })
    setCopied(null)
  }
  /** 한 번 누르면 선택, 두 번 누르면 편집 (편집 중인 칸 안을 누르면 커서 이동). */
  const onMouseDown = (r: number, c: number) => (e: ReactMouseEvent<HTMLInputElement>) => {
    if (e.button !== 0 || isEditing(r, c)) return
    e.preventDefault()
    setPick(null)
    selectCell(r, c)
  }
  const onDoubleClick = (r: number, c: number) => (e: ReactMouseEvent<HTMLInputElement>) => {
    if (isEditing(r, c)) return
    startEdit(e.currentTarget, r, c)
  }

  /** 선택 상태에서 복사 — 칸 값 전체를 복사하고 점선 테두리 (팀장님 2026-12-09). 편집 중이면 고른 글만(보통대로). */
  const onCopy = (r: number, c: number) => (e: ClipboardEvent<HTMLInputElement>) => {
    if (isEditing(r, c)) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', valueAt(r, c))
    setCopied({ r, c })
  }
  const onCut = (r: number, c: number) => (e: ClipboardEvent<HTMLInputElement>) => {
    if (isEditing(r, c)) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', valueAt(r, c))
    setCopied(null)
    if (valueAt(r, c) !== '') setCell(r, c, '')
    setTimeout(() => focusCell(r, c))
  }
  /**
   * 붙여넣기 — 다른 엑셀에서 여러 칸을 복사해 붙이면 고른 칸부터 그 모양 그대로 (팀장님 2026-12-08).
   * 한 칸짜리는 선택 상태면 칸 값을 통째로 바꾸고, 편집 중이면 커서 자리에 (보통대로).
   */
  const onPaste = (r: number, c: number) => (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text/plain')
    const multi = isMultiCellPaste(text)
    if (!multi && isEditing(r, c)) return
    e.preventDefault()
    onChange(pasteSubtasks(list, r, c, text, { face: faceIncl, real: realIncl }))
    setTimeout(() => focusCell(r, c))
  }

  /*
   * 끌어서 복사 — 손잡이를 누르면 그 손잡이가 포인터를 잡고(setPointerCapture), 움직이면 닿은 칸까지 범위를
   * 보이고, 놓으면 같은 값을 그대로 복사한다(늘어나는 번호 없음, 팀장님 결정).
   */
  const fillMove = (ev: ReactPointerEvent<HTMLSpanElement>) => {
    if (!fill) return
    const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-sub-pos]')
    if (!hit) return
    const [r, c] = (hit.dataset.subPos ?? '').split(':').map(Number) as [number, number]
    const to = fillTarget(fill.from, { r, c: Math.min(c, SUBTASK_COLS - 1) })
    if (to.r !== fill.to.r || to.c !== fill.to.c) setFill({ from: fill.from, to })
  }
  const fillEnd = () => {
    if (fill && (fill.to.r !== fill.from.r || fill.to.c !== fill.from.c)) onChange(fillSubtasks(list, fill.from, fill.to))
    setFill(null)
  }

  const inFill = (r: number, c: number) => {
    if (!fill) return false
    const r0 = Math.min(fill.from.r, fill.to.r)
    const r1 = Math.max(fill.from.r, fill.to.r)
    const c0 = Math.min(fill.from.c, fill.to.c)
    const c1 = Math.max(fill.from.c, fill.to.c)
    return r >= r0 && r <= r1 && c >= c0 && c <= c1
  }
  const handle = (r: number, c: number) =>
    !disabled && ((fill && fill.from.r === r && fill.from.c === c) || (!fill && active?.r === r && active.c === c)) ? (
      <span
        className={css.handle}
        title="끌어서 같은 값 복사"
        onPointerDown={(e) => {
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          setFill({ from: { r, c }, to: { r, c } })
        }}
        onPointerMove={fillMove}
        onPointerUp={fillEnd}
        onPointerCancel={() => setFill(null)}
      />
    ) : null
  const tdProps = (r: number, c: number) => ({
    'data-sub-pos': `${String(r)}:${String(c)}`,
    className: [inFill(r, c) ? css.fillRange : '', copied?.r === r && copied.c === c ? css.copied : ''].join(' ').trim() || undefined,
  })
  const cellProps = (r: number, c: number) => ({
    'data-sub-cell': `${String(r)}:${String(c)}`,
    disabled,
    'data-editing': isEditing(r, c) ? 'true' : undefined,
    onFocus: () => {
      setActive({ r, c })
      undoer.breakGroup()
    },
    onBlur: () => {
      if (isEditing(r, c)) setEditing(null)
    },
    onKeyDown: onKey(r, c),
    onInput: onInput(r, c) as (e: FormEvent<HTMLInputElement>) => void,
    onMouseDown: onMouseDown(r, c),
    onDoubleClick: onDoubleClick(r, c),
    onCopy: onCopy(r, c),
    onCut: onCut(r, c),
    onPaste: onPaste(r, c),
  })

  /*
   * 행 고르기·우클릭 메뉴 (팀장님 2026-12-08, 구글 스프레드시트 방식) — 행 번호를 누르면 그 행, Shift 는 범위,
   * Ctrl 은 하나씩 더하기·빼기, 누른 채 끌면 범위. 우클릭: 위/아래에 고른 행 수만큼 삽입 · 고른 행 삭제.
   */
  const [selRows, setSelRows] = useState<Set<number>>(new Set())
  const [anchor, setAnchor] = useState<number | null>(null)
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  useRowDeselect(selRows.size > 0 && !menu, setSelRows)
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
    if (disabled) return
    e.preventDefault()
    if (!selRows.has(i)) {
      setSelRows(new Set([i]))
      setAnchor(i)
    }
    setMenu({
      x: Math.min(e.clientX, window.innerWidth - 200),
      y: Math.min(e.clientY, window.innerHeight - 120),
    })
  }
  const closeMenu = () => setMenu(null)
  const picked = [...selRows].sort((a, b) => a - b)
  const pickedLabel = picked.length === 1 ? `${String(picked[0]! + 1)}행` : `${String(picked.length)}개 행`
  const doInsert = (where: 'above' | 'below') => {
    const at = where === 'above' ? picked[0]! : picked[picked.length - 1]! + 1
    onChange(
      insertSubtaskRows(list, at, picked.length, {
        face: faceIncl,
        real: realIncl,
      }),
    )
    const added = rangeSet(at, at + picked.length - 1)
    setSelRows(added)
    setAnchor(at)
    closeMenu()
  }
  const doDelete = () => {
    onChange(deleteSubtaskRows(list, selRows))
    setSelRows(new Set())
    setAnchor(null)
    setActive(null)
    closeMenu()
  }

  /*
   * 대분류·소분류 추천 (팀장님 2026-12-08) — 칠 때는 뜨지 않고, 칸 오른쪽 ▾ 를 눌렀을 때만 이 표와 같은 프로젝트 다른 작업에서 쓴 값 목록이 뜬다.
   */
  const [pick, setPick] = useState<{ r: number; c: number; x: number; y: number; w: number } | null>(null)
  const pickArrow = (r: number, c: number) =>
    disabled ? null : (
      <button
        type="button"
        className={css.pickArrow}
        tabIndex={-1}
        aria-label="추천 보기"
        title="이 표와 같은 프로젝트 다른 작업에서 쓴 값 고르기"
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          if (pick && pick.r === r && pick.c === c) return setPick(null)
          const box = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect()
          setPick({ r, c, x: box.left, y: Math.min(box.bottom, window.innerHeight - 200), w: box.width })
        }}
      >
        ▾
      </button>
    )

  // 이 표에서 쓴 값 먼저, 그다음 같은 프로젝트 다른 작업에서 쓴 값 (팀장님 2026-12-09).
  const majors = [...new Set([...rows.map((r) => r.major.trim()), ...moreMajors].filter(Boolean))]
  const minors = [...new Set([...rows.map((r) => r.minor.trim()), ...moreMinors].filter(Boolean))]

  return (
    <div className={ui.fieldWide}>
      <div className={ui.inclLabelRow} style={{ flexWrap: 'wrap', gap: 12 }}>
        <span className={ui.label}>세부작업</span>
        <span className={ui.hint}>
          매출액(부포 기준) <b>{won(salesInclShown)}</b> − 액면 예산 합계 <b>{won(faceInclTotal)}</b> ={' '}
          <b style={{ color: remainColor, fontSize: 13 }}>{won(remain)}</b>
        </span>
        {/* 줄 추가 단추는 위 오른쪽 — 아래에 두면 누를 때마다 자리가 밀린다 (팀장님 2026-12-08) */}
        <span
          style={{
            marginLeft: 'auto',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
          }}
        >
          <span className={ui.hint}>세부작업 추가</span>
          {[1, 5, 10, 20].map((n) => (
            <button key={n} type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={disabled} onClick={() => addRows(n)}>
              +{n}
            </button>
          ))}
        </span>
      </div>
      <div className={css.sheet} data-fx-sheet="" style={sheetScrollPad(56, 34)} ref={sheetRef} {...cellPick.boxProps}
            onKeyDownCapture={(e) => {
              if (!cellPick.onKeyDown(e)) undoer.onKeyDownCapture(e)
            }} onFocusCapture={(e) => revealCell(e.target)}>
        <table className={css.grid}>
          <colgroup>
            <col style={{ width: 36 }} />
            <col style={{ width: '20%' }} />
            <col style={{ width: '20%' }} />
            <col style={{ width: '20%' }} />
            <col style={{ width: '18%' }} />
            <col style={{ width: '16%' }} />
            <col style={{ width: 28 }} />
          </colgroup>
          {/* 머리: 열 문자 줄과 열 이름 줄을 나누고 사이에 테두리, 이름은 가운데·토글은 이름 오른쪽 (팀장님 2026-12-08) */}
          <thead>
            <tr>
              <th className={css.corner} rowSpan={2} />
              {['A', 'B', 'C', 'D', 'E'].map((l) => (
                <th key={l} className={`${css.colHead} ${css.letterHead}`}>
                  {l}
                </th>
              ))}
              <th className={`${css.colHead} ${css.letterHead}`} rowSpan={2} aria-label="줄 빼기" />
            </tr>
            <tr>
              <th className={`${css.colHead} ${css.nameHead}`}>대분류</th>
              <th className={`${css.colHead} ${css.nameHead}`}>소분류</th>
              <th className={`${css.colHead} ${css.nameHead}`}>
                <span className={css.name}>
                  액면 예산
                  <BasisToggle
                    on={faceIncl}
                    disabled={disabled}
                    onToggle={() => {
                      onChange(list.map((r) => ({ ...r, faceVatIncl: !faceIncl })))
                      onPref?.({ face: !faceIncl })
                    }}
                  />
                </span>
              </th>
              <th className={`${css.colHead} ${css.nameHead}`}>
                <span className={css.name}>
                  실 예산
                  <BasisToggle
                    on={realIncl}
                    disabled={disabled}
                    onToggle={() => {
                      onChange(list.map((r) => ({ ...r, realVatIncl: !realIncl })))
                      onPref?.({ real: !realIncl })
                    }}
                  />
                </span>
              </th>
              <th className={`${css.colHead} ${css.nameHead}`}>
                <span className={css.name}>
                  차액
                  <BasisToggle
                    on={diffIncl}
                    disabled={false}
                    title={`지금: ${diffIncl ? '부가세 포함 금액으로 보기' : '공급가로 보기'} — 차액 = 액면 예산 − 실 예산 (보기만 바뀝니다) · 누르면 바뀝니다`}
                    onToggle={() => {
                      setDiffPick(!diffIncl)
                      onPref?.({ diff: !diffIncl })
                    }}
                  />
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.map((r, i) => {
              const diff = subtaskDiff(r)
              return (
                <tr key={i} className={`${active?.r === i ? css.activeRow : ''} ${selRows.has(i) ? css.selRow : ''}`} onContextMenu={(e) => openMenu(e, i)}>
                  <td
                    data-row-head
                    className={css.rowHead}
                    title="누르면 행 선택 · Shift/Ctrl 로 여러 행 · 우클릭: 행 추가·삭제"
                    onMouseDown={(e) => pickRow(e, i)}
                    onMouseEnter={(e) => {
                      if (e.buttons === 1 && dragFrom !== null) setSelRows(rangeSet(dragFrom, i))
                    }}
                  >
                    {i + 1}
                  </td>
                  <td {...tdProps(i, 0)}>
                    <input
                      className={`${css.cell} ${css.cellWithPick}`}
                      autoComplete="off"
                      value={r.major}
                      aria-label={`${String(i + 1)}행 대분류`}
                      onChange={(e) => update(i, { major: e.target.value })}
                      {...cellProps(i, 0)}
                    />
                    {pickArrow(i, 0)}
                    {handle(i, 0)}
                  </td>
                  <td {...tdProps(i, 1)}>
                    <input
                      className={`${css.cell} ${css.cellWithPick}`}
                      autoComplete="off"
                      value={r.minor}
                      aria-label={`${String(i + 1)}행 소분류`}
                      onChange={(e) => update(i, { minor: e.target.value })}
                      {...cellProps(i, 1)}
                    />
                    {pickArrow(i, 1)}
                    {handle(i, 1)}
                  </td>
                  <td {...tdProps(i, 2)}>
                    <NumberInput
                      bare
                      className={`${css.cell} ${css.num}`}
                      value={r.face ?? ''}
                      aria-label={`${String(i + 1)}행 액면 예산`}
                      onValueChange={(v) => update(i, { face: v })}
                      {...cellProps(i, 2)}
                    />
                    {handle(i, 2)}
                  </td>
                  <td {...tdProps(i, 3)}>
                    <NumberInput
                      bare
                      className={`${css.cell} ${css.num}`}
                      value={r.real ?? ''}
                      aria-label={`${String(i + 1)}행 실 예산`}
                      onValueChange={(v) => update(i, { real: v })}
                      {...cellProps(i, 3)}
                    />
                    {handle(i, 3)}
                  </td>
                  <td className={`${css.calc} ${diff !== null && diff < 0n ? css.neg : ''}`} data-sub-pos={`${String(i)}:4`}>
                    {diff === null ? '-' : formatMoney(centsToText(diffIncl ? withVat(diff) : diff))}
                  </td>
                  <td>
                    <button
                      type="button"
                      className={css.del}
                      tabIndex={-1}
                      aria-label={`${String(i + 1)}행 빼기`}
                      title="이 줄 빼기"
                      disabled={disabled}
                      onClick={() => onChange(list.filter((_, k) => k !== i))}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
          {/* 맨 아래 고정 합계 줄 — A·B 는 '합계', C·D·E 는 각 열 합계 (팀장님 2026-12-08) */}
          <tfoot>
            <tr className={css.sumRow}>
              <td className={css.rowHead}>Σ</td>
              <td colSpan={SUM_LABEL_COLS} className={css.sumLabel}>
                합계
              </td>
              <td className={css.sumCell}>{formatMoney(centsToText(sumFace))}</td>
              <td className={css.sumCell}>{formatMoney(centsToText(sumReal))}</td>
              <td className={`${css.sumCell} ${sumDiff < 0n ? css.neg : ''}`}>{formatMoney(centsToText(sumDiff))}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      {pick
        ? createPortal(
            <>
              <div style={{ position: 'fixed', inset: 0, zIndex: 999 }} onMouseDown={() => setPick(null)} />
              <div ref={(el) => fitInView(el)} className={css.pickList} style={{ left: pick.x, top: pick.y, minWidth: pick.w }} role="listbox">
                {(pick.c === 0 ? majors : minors).length === 0 ? (
                  <div className={css.pickEmpty}>아직 쓴 값이 없습니다</div>
                ) : (
                  (pick.c === 0 ? majors : minors).map((v) => (
                    <button
                      key={v}
                      type="button"
                      role="option"
                      aria-selected={false}
                      onClick={() => {
                        update(pick.r, pick.c === 0 ? { major: v } : { minor: v })
                        setPick(null)
                        setTimeout(() => focusCell(pick.r, pick.c))
                      }}
                    >
                      {v}
                    </button>
                  ))
                )}
              </div>
            </>,
            document.body,
          )
        : null}
      {/* 모달 안에서도 화면 기준 자리에 뜨도록 body 로 띄운다 */}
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
              <div ref={(el) => fitInView(el)} className={css.menu} style={{ left: menu.x, top: menu.y }} role="menu" onKeyDown={(e) => e.key === 'Escape' && closeMenu()}>
                <button type="button" role="menuitem" autoFocus onClick={() => doInsert('above')}>
                  위에 행 {picked.length}개 삽입
                </button>
                <button type="button" role="menuitem" onClick={() => doInsert('below')}>
                  아래에 행 {picked.length}개 삽입
                </button>
                <hr />
                <button type="button" role="menuitem" className={css.menuDanger} onClick={doDelete}>
                  {pickedLabel} 삭제
                </button>
              </div>
            </>,
            document.body,
          )
        : null}
      <span className={ui.hint}>
        엑셀처럼 한 번 누르면 칸 선택(치면 새로 입력), 두 번 누르거나 F2 면 내용 고치기, Ctrl+C·V 로 칸 복사, 방향키·Enter 로 칸을 옮기고, 엑셀에서 여러 칸을 복사해 붙일 수 있습니다. 칸 오른쪽 아래 네모를 끌면 같은 값이 복사됩니다. 차액 = 액면
        예산(공급가) − 실 예산(공급가) · 세부작업은 이 작업의 예산 나눔이며 매출액에 더해지지 않습니다.
      </span>
    </div>
  )
}
