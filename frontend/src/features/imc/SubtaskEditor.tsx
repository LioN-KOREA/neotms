/**
 * IMC 작업의 세부작업 등록란 (팀장님 2026-12-07, db/031 job.job_subtasks).
 *
 * 세부작업은 작업을 여러 개 만드는 것이 아니라 **이 작업 한 건의 예산을 나눠 적는 것**이다.
 *   열: 대분류 / 소분류 / 액면 예산 / 실 예산 (두 칸 모두 머리 칸 단추로 공급가 ⇄ 부가세 포함가) / 차액(액면 − 실, 공급가, 자동)
 *   위: 액면 예산 합계 · 실 예산 합계 · 작업 매출액 합계 — 공급가 기준 (합계 보기 토글은 없앰, 팀장님 2026-12-08).
 * 대분류·소분류는 자유 입력이고, 같은 창에서 쓴 값은 자동완성된다. 금액 칸은 쉼표 숫자 칸.
 */
import { useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useRowDeselect } from './useRowDeselect'
import type { JobSubtask } from '@/apis/neotms.types'
import { NumberInput } from '@/shared/ui/NumberInput'
import ui from '@/shared/ui/ui.module.css'
import { formatMoney } from '@/shared/utils/money'
import { centsToText, faceSupply, realSupply, subtaskDiff, toCents, withVat } from './imc'
import css from './SubtaskEditor.module.css'
import { blankSubtask, deleteSubtaskRows, insertSubtaskRows, fillSubtasks, fillTarget, isMultiCellPaste, pasteSubtasks, SUBTASK_COLS } from './subtaskGrid'

type Pos = { r: number; c: number }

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
}

export function SubtaskEditor({ rows, onChange, salesSupply, salesIncl = null, disabled = false, faceDefault = false, realDefault = false, diffDefault = false, onPref }: Props) {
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

  const update = (i: number, patch: Partial<JobSubtask>) => {
    onChange(list.map((r, k) => (k === i ? { ...r, ...patch } : r)))
  }
  const addRows = (n: number) => onChange([...list, ...Array.from({ length: n }, () => blankSubtask(faceIncl, realIncl))])

  const focusCell = (r: number, c: number) => {
    const el = sheetRef.current?.querySelector<HTMLInputElement>(`[data-sub-cell="${String(r)}:${String(c)}"]`)
    if (!el) return false
    el.focus()
    el.select()
    return true
  }

  /**
   * 엑셀처럼 칸 옮기기 (팀장님 2026-12-08) — ↑↓ 위아래 줄, ←→ 는 글자 커서가 칸 끝(처음)일 때만 옆 칸,
   * Enter 아래 칸(마지막 줄이면 줄을 늘림)·Shift+Enter 위 칸, Tab 은 보통대로 오른쪽.
   */
  const onKey = (r: number, c: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const el = e.currentTarget
    const atStart = el.selectionStart === 0 && el.selectionEnd === 0
    const atEnd = el.selectionStart === el.value.length && el.selectionEnd === el.value.length
    if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey)) {
      e.preventDefault()
      if (r === list.length - 1 && e.key === 'Enter') {
        addRows(1)
        setTimeout(() => focusCell(r + 1, c))
      } else focusCell(r + 1, c)
    } else if (e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey)) {
      e.preventDefault()
      focusCell(r - 1, c)
    } else if (e.key === 'ArrowRight' && atEnd && !e.shiftKey) {
      if (focusCell(r, c + 1)) e.preventDefault()
    } else if (e.key === 'ArrowLeft' && atStart && !e.shiftKey) {
      if (focusCell(r, c - 1)) e.preventDefault()
    }
  }

  /** 다른 엑셀에서 여러 칸을 복사해 붙이면 고른 칸부터 그 모양 그대로 (팀장님 2026-12-08). */
  const onPaste = (r: number, c: number) => (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text/plain')
    if (!isMultiCellPaste(text)) return
    e.preventDefault()
    onChange(pasteSubtasks(list, r, c, text, { face: faceIncl, real: realIncl }))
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
    className: inFill(r, c) ? css.fillRange : undefined,
  })
  const cellProps = (r: number, c: number) => ({
    'data-sub-cell': `${String(r)}:${String(c)}`,
    disabled,
    onFocus: () => setActive({ r, c }),
    onKeyDown: onKey(r, c),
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
   * 대분류·소분류 추천 (팀장님 2026-12-08) — 칠 때는 뜨지 않고, 칸 오른쪽 ▾ 를 눌렀을 때만 이 표에서 쓴 값 목록이 뜬다.
   */
  const [pick, setPick] = useState<{ r: number; c: number; x: number; y: number; w: number } | null>(null)
  const pickArrow = (r: number, c: number) =>
    disabled ? null : (
      <button
        type="button"
        className={css.pickArrow}
        tabIndex={-1}
        aria-label="추천 보기"
        title="이 표에서 쓴 값 고르기"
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

  const majors = [...new Set(rows.map((r) => r.major.trim()).filter(Boolean))]
  const minors = [...new Set(rows.map((r) => r.minor.trim()).filter(Boolean))]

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
      <div className={css.sheet} ref={sheetRef}>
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
              <div className={css.pickList} style={{ left: pick.x, top: pick.y, minWidth: pick.w }} role="listbox">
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
              <div className={css.menu} style={{ left: menu.x, top: menu.y }} role="menu" onKeyDown={(e) => e.key === 'Escape' && closeMenu()}>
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
        엑셀처럼 방향키·Enter 로 칸을 옮기고, 엑셀에서 여러 칸을 복사해 붙일 수 있습니다. 칸 오른쪽 아래 네모를 끌면 같은 값이 복사됩니다. 차액 = 액면
        예산(공급가) − 실 예산(공급가) · 세부작업은 이 작업의 예산 나눔이며 매출액에 더해지지 않습니다.
      </span>
    </div>
  )
}
