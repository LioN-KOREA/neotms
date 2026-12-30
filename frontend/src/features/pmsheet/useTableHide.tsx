/**
 * HTML 표 시트(인계·완료 업무)의 행·열 숨기기 (팀장님 2026-12-16) — 우클릭으로 숨기고, 숨긴 자리의 화살표로 펼친다.
 * 이 컴퓨터에만 저장한다 (IMC 시트의 열 숨기기와 같은 방식).
 */
import { fitInView } from '@/shared/ui/fitInView'
import { useEffect, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { hiddenGaps } from '@/shared/sheetHide'
import { GapArrow } from './sheetCells'
import css from './PmSheet.module.css'

interface Stored {
  rows: string[]
  cols: string[]
}

function read(key: string): Stored {
  try {
    const v = JSON.parse(window.localStorage.getItem(key) ?? '{}') as Partial<Stored>
    return { rows: Array.isArray(v.rows) ? v.rows : [], cols: Array.isArray(v.cols) ? v.cols : [] }
  } catch {
    return { rows: [], cols: [] }
  }
}

export function useTableHide(
  key: string,
  /** 열 머리를 우클릭했을 때 숨기기 위에 붙일 항목 (완료 업무의 필터). */
  extra?: (colId: string, at: { x: number; y: number }, close: () => void) => ReactNode,
) {
  const [state, setState] = useState(() => ({ key, ...read(key) }))
  if (state.key !== key) setState({ key, ...read(key) })
  const [menu, setMenu] = useState<{ x: number; y: number; axis: 'rows' | 'cols'; ids: string[] } | null>(null)
  useEffect(() => {
    if (!menu) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return
      if (e.target instanceof Element && e.target.closest(`.${css.ctxMenu}`)) return
      setMenu(null)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', close)
    }
  }, [menu])

  const save = (next: Stored) => {
    setState({ key, ...next })
    try {
      window.localStorage.setItem(key, JSON.stringify(next))
    } catch {
      /* 저장이 막힌 브라우저 — 이번 화면에서만. */
    }
  }
  const set = (axis: 'rows' | 'cols', ids: readonly string[], hide: boolean) => {
    const rest = state[axis].filter((x) => !ids.includes(x))
    save({ rows: state.rows, cols: state.cols, [axis]: hide ? [...rest, ...ids] : rest })
  }

  const rows = new Set(state.rows)
  const cols = new Set(state.cols)
  return {
    rows,
    cols,
    show: (axis: 'rows' | 'cols', ids: readonly string[]) => set(axis, ids, false),
    open(e: ReactMouseEvent, axis: 'rows' | 'cols', ids: string[]) {
      e.preventDefault()
      setMenu({ x: e.clientX, y: e.clientY, axis, ids })
    },
    /** 보이는 것들에 붙일 화살표. `side` 는 열이면 Left/Right, 행이면 Top/Bottom. */
    arrows(axis: 'rows' | 'cols', all: readonly string[]) {
      const hidden = axis === 'rows' ? rows : cols
      const gaps = hiddenGaps(all, (id) => hidden.has(id))
      return (id: string) => {
        const before = gaps.before.get(id)
        const after = gaps.after.get(id)
        return (
          <>
            {before ? <GapArrow side={axis === 'rows' ? 'Top' : 'Left'} onOpen={() => set(axis, before, false)} /> : null}
            {after ? <GapArrow side={axis === 'rows' ? 'Bottom' : 'Right'} onOpen={() => set(axis, after, false)} /> : null}
          </>
        )
      }
    },
    menu: menu ? (
      <div ref={(el) => fitInView(el)} className={css.ctxMenu} style={{ left: Math.min(menu.x, window.innerWidth - 230), top: Math.min(menu.y, window.innerHeight - (extra ? 190 : 90)) }} onContextMenu={(e) => e.preventDefault()}>
        {extra && menu.axis === 'cols' ? extra(menu.ids[0]!, { x: menu.x, y: menu.y }, () => setMenu(null)) : null}
        <button
          type="button"
          className={css.stateItem}
          onClick={() => {
            set(menu.axis, menu.ids, true)
            setMenu(null)
          }}
        >
          👁 {menu.axis === 'rows' ? '행' : '열'} {menu.ids.length > 1 ? `${String(menu.ids.length)}개 ` : ''}숨기기
        </button>
        {(menu.axis === 'rows' ? state.rows : state.cols).length > 0 ? (
          <button
            type="button"
            className={css.stateItem}
            onClick={() => {
              set(menu.axis, menu.axis === 'rows' ? state.rows : state.cols, false)
              setMenu(null)
            }}
          >
            👁 숨긴 {menu.axis === 'rows' ? '행' : '열'} 모두 보이기
          </button>
        ) : null}
      </div>
    ) : null,
  }
}
