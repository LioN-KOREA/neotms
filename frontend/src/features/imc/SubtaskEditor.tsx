/**
 * IMC 작업의 세부작업 등록란 (팀장님 2026-12-07, db/031 job.job_subtasks).
 *
 * 세부작업은 작업을 여러 개 만드는 것이 아니라 **이 작업 한 건의 예산을 나눠 적는 것**이다.
 *   열: 대분류 / 소분류 / 액면 예산 / 실 예산 (두 칸 모두 머리 칸 단추로 공급가 ⇄ 부가세 포함가) / 차액(액면 − 실, 공급가, 자동)
 *   위: 액면 예산 합계 · 실 예산 합계 · 작업 매출액 합계 — 공급가 기준 (합계 보기 토글은 없앰, 팀장님 2026-12-08).
 * 대분류·소분류는 자유 입력이고, 같은 창에서 쓴 값은 자동완성된다. 금액 칸은 쉼표 숫자 칸.
 */
import { useRef, useState, type ClipboardEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { JobSubtask } from '@/apis/neotms.types'
import { NumberInput } from '@/shared/ui/NumberInput'
import ui from '@/shared/ui/ui.module.css'
import { formatMoney } from '@/shared/utils/money'
import { centsToText, subtaskDiff, subtaskTotals } from './imc'
import css from './SubtaskEditor.module.css'
import { blankSubtask, fillSubtasks, fillTarget, isMultiCellPaste, pasteSubtasks, SUBTASK_COLS } from './subtaskGrid'

type Pos = { r: number; c: number }

/** 머리 칸의 [⇄ 공급가 | 부가세 포함] 단추 — 글자 왼쪽에 둔다 (팀장님 2026-12-08). */
function BasisToggle({ on, disabled, onToggle }: { on: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className={`${ui.vatBasisBtn} ${on ? ui.vatIncl : ui.vatSupply}`}
      aria-pressed={on}
      title={`지금: ${on ? '부가세 포함가로 입력 — 차액·합계는 공급가로 바꿔 계산합니다' : '공급가로 입력'} · 누르면 바뀝니다`}
      disabled={disabled}
      onClick={onToggle}
    >
      <span className={ui.vatBasisIcon}>⇄</span>
      {on ? '부가세 포함' : '공급가'}
    </button>
  )
}

interface Props {
  rows: readonly JobSubtask[]
  onChange: (rows: JobSubtask[]) => void
  /** 이 작업의 매출액(공급가, 센트). 모르면 null. */
  salesSupply: bigint | null
  disabled?: boolean
  /**
   * 사용자별 기억 (팀장님 2026-12-08, prefs.view.imcVat) — 세부작업이 아직 없을 때의 액면·실 예산 기준.
   * 토글을 누르면 `onPref` 로 알려 다음 작업 창도 그렇게 열린다.
   */
  faceDefault?: boolean
  realDefault?: boolean
  onPref?: (pref: { face?: boolean; real?: boolean }) => void
}

export function SubtaskEditor({ rows, onChange, salesSupply, disabled = false, faceDefault = false, realDefault = false, onPref }: Props) {
  const faceIncl = rows.length > 0 ? rows.every((r) => r.faceVatIncl) : faceDefault
  const realIncl = rows.length > 0 ? rows.every((r) => !!r.realVatIncl) : realDefault
  const list = rows.length > 0 ? rows : [blankSubtask(faceDefault, realDefault)]
  const t = subtaskTotals(rows)
  const view = (c: bigint | null) => (c === null ? '-' : formatMoney(centsToText(c)))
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

  const majors = [...new Set(rows.map((r) => r.major.trim()).filter(Boolean))]
  const minors = [...new Set(rows.map((r) => r.minor.trim()).filter(Boolean))]

  return (
    <div className={ui.fieldWide}>
      <div className={ui.inclLabelRow} style={{ flexWrap: 'wrap', gap: 12 }}>
        <span className={ui.label}>세부작업</span>
        <span className={ui.hint}>
          공급가 기준 · 액면 예산 합계 <b>{view(t.face)}</b> · 실 예산 합계 <b>{view(t.real)}</b> · 작업 매출액 합계 <b>{view(salesSupply)}</b>
        </span>
        {/* 줄 추가 단추는 위 오른쪽 — 아래에 두면 누를 때마다 자리가 밀린다 (팀장님 2026-12-08) */}
        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <span className={ui.hint}>세부작업 추가</span>
          {[1, 5, 10, 20].map((n) => (
            <button key={n} type="button" className={`${ui.btn} ${ui.btnSm}`} disabled={disabled} onClick={() => addRows(n)}>
              +{n}
            </button>
          ))}
        </span>
      </div>
      <datalist id="imc-sub-major">
        {majors.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      <datalist id="imc-sub-minor">
        {minors.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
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
          <thead>
            <tr>
              <th className={css.corner} />
              <th className={css.colHead}>
                <span className={css.letter}>A</span>
                <span className={css.name}>대분류</span>
              </th>
              <th className={css.colHead}>
                <span className={css.letter}>B</span>
                <span className={css.name}>소분류</span>
              </th>
              {/* 오른쪽 정렬, 토글은 글자 왼쪽 (팀장님 2026-12-08) */}
              <th className={css.colHead}>
                <span className={css.letter}>C</span>
                <span className={`${css.name} ${css.nameRight}`}>
                  <BasisToggle
                    on={faceIncl}
                    disabled={disabled}
                    onToggle={() => {
                      onChange(list.map((r) => ({ ...r, faceVatIncl: !faceIncl })))
                      onPref?.({ face: !faceIncl })
                    }}
                  />
                  액면 예산
                </span>
              </th>
              <th className={css.colHead}>
                <span className={css.letter}>D</span>
                <span className={`${css.name} ${css.nameRight}`}>
                  <BasisToggle
                    on={realIncl}
                    disabled={disabled}
                    onToggle={() => {
                      onChange(list.map((r) => ({ ...r, realVatIncl: !realIncl })))
                      onPref?.({ real: !realIncl })
                    }}
                  />
                  실 예산
                </span>
              </th>
              <th className={css.colHead}>
                <span className={css.letter}>E</span>
                <span className={`${css.name} ${css.nameRight}`}>차액</span>
              </th>
              <th className={css.colHead} aria-label="줄 빼기" />
            </tr>
          </thead>
          <tbody>
            {list.map((r, i) => {
              const diff = subtaskDiff(r)
              return (
                <tr key={i} className={active?.r === i ? css.activeRow : undefined}>
                  <td className={css.rowHead}>{i + 1}</td>
                  <td {...tdProps(i, 0)}>
                    <input className={css.cell} list="imc-sub-major" value={r.major} aria-label={`${String(i + 1)}행 대분류`} onChange={(e) => update(i, { major: e.target.value })} {...cellProps(i, 0)} />
                    {handle(i, 0)}
                  </td>
                  <td {...tdProps(i, 1)}>
                    <input className={css.cell} list="imc-sub-minor" value={r.minor} aria-label={`${String(i + 1)}행 소분류`} onChange={(e) => update(i, { minor: e.target.value })} {...cellProps(i, 1)} />
                    {handle(i, 1)}
                  </td>
                  <td {...tdProps(i, 2)}>
                    <NumberInput bare className={`${css.cell} ${css.num}`} value={r.face ?? ''} aria-label={`${String(i + 1)}행 액면 예산`} onValueChange={(v) => update(i, { face: v })} {...cellProps(i, 2)} />
                    {handle(i, 2)}
                  </td>
                  <td {...tdProps(i, 3)}>
                    <NumberInput bare className={`${css.cell} ${css.num}`} value={r.real ?? ''} aria-label={`${String(i + 1)}행 실 예산`} onValueChange={(v) => update(i, { real: v })} {...cellProps(i, 3)} />
                    {handle(i, 3)}
                  </td>
                  <td className={`${css.calc} ${diff !== null && diff < 0n ? css.neg : ''}`} data-sub-pos={`${String(i)}:4`}>
                    {diff === null ? '-' : formatMoney(centsToText(diff))}
                  </td>
                  <td>
                    <button type="button" className={css.del} tabIndex={-1} aria-label={`${String(i + 1)}행 빼기`} title="이 줄 빼기" disabled={disabled} onClick={() => onChange(list.filter((_, k) => k !== i))}>
                      ✕
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <span className={ui.hint}>
        엑셀처럼 방향키·Enter 로 칸을 옮기고, 엑셀에서 여러 칸을 복사해 붙일 수 있습니다. 칸 오른쪽 아래 네모를 끌면 같은 값이 복사됩니다. 차액 = 액면 예산(공급가) − 실 예산(공급가) · 세부작업은 이 작업의 예산 나눔이며 매출액에 더해지지 않습니다.
      </span>
    </div>
  )
}
