/**
 * 시트 행 고르기·우클릭 메뉴 (팀장님 2026-12-10, 모든 등록창 시트 공통 규칙 — IMC 세부작업 표 방식을 그대로).
 *  - 행 번호를 누르면 그 행, Shift 는 범위, Ctrl 은 하나씩 더하기·빼기, 누른 채 끌면 범위.
 *  - 우클릭(행 번호든 칸이든): 위에 행 N개 삽입 · 아래에 행 N개 삽입 · 고른 행 삭제 (N = 고른 행 수).
 *  - 다른 곳을 누르면 행 선택이 풀린다.
 * 실행취소는 시트의 useSheetUndo 가 받는다 — onInsert·onDelete 가 시트의 change 를 거치게 준다.
 */
import { fitInView } from '@/shared/ui/fitInView'
import { useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import css from '@/features/imc/SubtaskEditor.module.css'
import { useRowDeselect } from '@/features/imc/useRowDeselect'

interface Options {
  disabled?: boolean
  /** at 앞에 n 줄을 넣는다. picked = 고른 줄(어느 구역에 넣을지 정할 때). */
  onInsert: (at: number, n: number, picked: readonly number[]) => void
  /** 고른 줄을 지운다. */
  onDelete: (rows: ReadonlySet<number>) => void
  /** 이 줄은 고르거나 지울 수 없다 (예: MICE 맞춤 줄). */
  locked?: (i: number) => boolean
  /** 고르고 위/아래 삽입은 되지만 지울 수는 없는 줄 (예: MICE 마지막 맞춤 줄). */
  keep?: (i: number) => boolean
  /** 메뉴의 '행' 이름 — 고른 줄에 따라 (예: '맞춤 행'). */
  noun?: (picked: readonly number[]) => string
}

export function useSheetRowMenu({ disabled = false, onInsert, onDelete, locked, keep, noun }: Options) {
  const [selRows, setSelRows] = useState<Set<number>>(new Set())
  const [anchor, setAnchor] = useState<number | null>(null)
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  useRowDeselect(selRows.size > 0 && !menu, setSelRows)
  const rangeSet = (a: number, b: number) =>
    new Set(Array.from({ length: Math.abs(a - b) + 1 }, (_, k) => Math.min(a, b) + k).filter((i) => !locked?.(i)))

  const pickRow = (e: ReactMouseEvent, i: number) => {
    if (e.button !== 0 || locked?.(i)) return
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
      setDragFrom(i)
    }
  }
  const openMenu = (e: ReactMouseEvent, i: number) => {
    if (disabled || locked?.(i)) return
    e.preventDefault()
    if (!selRows.has(i)) {
      setSelRows(new Set([i]))
      setAnchor(i)
    }
    setMenu({ x: Math.min(e.clientX, window.innerWidth - 200), y: Math.min(e.clientY, window.innerHeight - 120) })
  }
  const closeMenu = () => setMenu(null)
  const picked = [...selRows].sort((a, b) => a - b)
  const deletable = picked.filter((i) => !keep?.(i))
  const word = noun?.(picked) ?? '행'
  const pickedLabel = deletable.length === 1 ? `${String(deletable[0]! + 1)}행` : `${String(deletable.length)}개 행`

  const doInsert = (where: 'above' | 'below') => {
    const at = where === 'above' ? picked[0]! : picked[picked.length - 1]! + 1
    onInsert(at, picked.length, picked)
    setSelRows(rangeSet(at, at + picked.length - 1))
    setAnchor(at)
    closeMenu()
  }
  const doDelete = () => {
    onDelete(new Set(deletable))
    setSelRows(new Set())
    setAnchor(null)
    closeMenu()
  }

  /** 행 번호 칸에 펼쳐 줄 속성. */
  const rowHeadProps = (i: number) => ({
    'data-row-head': true,
    title: '누르면 행 선택 · Shift/Ctrl 로 여러 행 · 우클릭: 행 추가·삭제',
    onMouseDown: (e: ReactMouseEvent) => pickRow(e, i),
    onMouseEnter: (e: ReactMouseEvent) => {
      if (e.buttons === 1 && dragFrom !== null) setSelRows(rangeSet(dragFrom, i))
    },
  })
  /** 행(tr)에 줄 우클릭 메뉴. */
  const rowProps = (i: number) => ({ onContextMenu: (e: ReactMouseEvent) => openMenu(e, i) })
  const rowClass = (i: number) => (selRows.has(i) ? css.selRow : '')

  const menuNode: ReactNode =
    menu && picked.length > 0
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
                위에 {word} {picked.length}개 삽입
              </button>
              <button type="button" role="menuitem" onClick={() => doInsert('below')}>
                아래에 {word} {picked.length}개 삽입
              </button>
              {deletable.length > 0 ? (
                <>
                  <hr />
                  <button type="button" role="menuitem" className={css.menuDanger} onClick={doDelete}>
                    {pickedLabel} 삭제
                  </button>
                </>
              ) : null}
            </div>
          </>,
          document.body,
        )
      : null

  return { rowHeadProps, rowProps, rowClass, menuNode, selRows }
}
