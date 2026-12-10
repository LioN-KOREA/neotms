/**
 * 입력 시트 실행취소 (팀장님 2026-12-10) — 모든 입력란 시트(손으로 만든 HTML 표 시트)에 같은 규칙:
 *  - 칸 입력·붙여넣기·끌어서 복사·행 추가/삭제·토글 등 시트 값을 바꾸는 모든 일이 한 단계씩 쌓인다.
 *  - 한 칸에 이어서 치는 글자는 한 단계로 묶는다(`change(next, '행:열')` 의 같은 key). 다른 칸으로 가면 끊는다(`breakGroup`).
 *  - Ctrl+Z (한글 자판 ㅋ) 되돌리기, Ctrl+Y · Ctrl+Shift+Z 다시 하기 — 시트 상자의 onKeyDownCapture 에 건다.
 * ReactGrid 시트(shared/ui/InputSheet.tsx)는 자기 실행취소가 따로 있다.
 */
import { useEffect, useRef, type KeyboardEvent } from 'react'

const LIMIT = 200

export function useSheetUndo<T>(value: T, apply: (next: T) => void, onUndone?: () => void) {
  const past = useRef<T[]>([])
  const future = useRef<T[]>([])
  const latest = useRef(value)
  const group = useRef<string | null>(null)
  useEffect(() => {
    latest.current = value
  })

  const change = (next: T, key?: string) => {
    if (!(key && key === group.current)) {
      past.current.push(latest.current)
      if (past.current.length > LIMIT) past.current.shift()
    }
    group.current = key ?? null
    future.current = []
    latest.current = next
    apply(next)
  }
  const undo = () => {
    const prev = past.current.pop()
    if (prev === undefined) return false
    future.current.push(latest.current)
    group.current = null
    latest.current = prev
    apply(prev)
    onUndone?.()
    return true
  }
  const redo = () => {
    const next = future.current.pop()
    if (next === undefined) return false
    past.current.push(latest.current)
    group.current = null
    latest.current = next
    apply(next)
    onUndone?.()
    return true
  }
  const breakGroup = () => {
    group.current = null
  }
  const onKeyDownCapture = (e: KeyboardEvent<HTMLElement>) => {
    if (e.nativeEvent.isComposing || e.altKey || !(e.ctrlKey || e.metaKey)) return
    const k = e.key.toLowerCase()
    const isZ = k === 'z' || k === 'ㅋ'
    const isY = k === 'y' || k === 'ㅛ'
    if (!isZ && !isY) return
    e.preventDefault()
    e.stopPropagation()
    if (isY || e.shiftKey) redo()
    else undo()
  }
  return { change, undo, redo, breakGroup, onKeyDownCapture, canUndo: () => past.current.length > 0 }
}
