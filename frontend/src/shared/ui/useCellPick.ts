/**
 * 손으로 만든 입력 표(HTML)에서 떨어진 칸 고르기 (팀장님 2026-12-31) — Ctrl(⌘)+클릭으로 하나씩, Ctrl+끌기로 범위를 더하고
 * Delete·Backspace 로 한 번에 비운다(실행취소 한 단계). 그냥 누르거나 다른 키를 치면 풀린다.
 * ReactGrid 시트(업무 워크시트·InputSheet)는 자기 선택이 있어 이것을 쓰지 않는다.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { cellKeyOf, parseKey, withRect, type PickedCell } from './cellPick'
import './cellPick.css' // 클래스 없는 전역 규칙이라 .module.css 로 두면 빌드에서 빠진다

type Control = HTMLInputElement | HTMLSelectElement
const keyOf = (el: Element | null): string | null => (el instanceof HTMLElement ? cellKeyOf(el.id, el.dataset.subCell) : null)

/** 누른 자리의 칸 입력칸 — 입력칸 자체, 또는 그 칸(td) 안의 것. */
function controlAt(target: EventTarget): Control | null {
  if (!(target instanceof Element)) return null
  const td = target.closest('td')
  const list = td ? [...td.querySelectorAll<Control>('input, select')] : []
  return list.find((el) => keyOf(el) !== null) ?? null
}

export function useCellPick(onClear: (cells: PickedCell[]) => void, disabled = false) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const box = useRef<HTMLElement | null>(null)
  const drag = useRef<{ from: string; base: ReadonlySet<string> } | null>(null)

  useEffect(() => {
    const el = box.current
    if (!el) return
    el.querySelectorAll('td[data-picked]').forEach((td) => td.removeAttribute('data-picked'))
    if (picked.size === 0) return
    el.querySelectorAll<Control>('input, select').forEach((c) => {
      const k = keyOf(c)
      if (k && picked.has(k)) c.closest('td')?.setAttribute('data-picked', '1')
    })
  })
  useEffect(() => {
    const end = () => {
      drag.current = null
    }
    window.addEventListener('mouseup', end)
    return () => window.removeEventListener('mouseup', end)
  }, [])

  const clear = () => setPicked((p) => (p.size === 0 ? p : new Set()))

  const boxProps = {
    onMouseDownCapture: (e: MouseEvent<HTMLElement>) => {
      box.current = e.currentTarget
      if (e.button !== 0) return
      if (!(e.ctrlKey || e.metaKey)) {
        clear()
        return
      }
      const control = disabled ? null : controlAt(e.target)
      const key = keyOf(control)
      if (!control || !key) return
      e.preventDefault()
      e.stopPropagation()
      const base = new Set(picked)
      // 처음 Ctrl+클릭이면 지금 커서가 있는 칸도 함께 (엑셀과 같다).
      const focused = document.activeElement
      const first = base.size === 0 && focused && box.current.contains(focused) ? keyOf(focused) : null
      if (first) base.add(first)
      drag.current = { from: key, base }
      setPicked(withRect(base, key, key))
      control.focus({ preventScroll: true })
    },
    onMouseOverCapture: (e: MouseEvent<HTMLElement>) => {
      if (!drag.current || (e.buttons & 1) === 0) return
      const key = keyOf(controlAt(e.target))
      if (key) setPicked(withRect(drag.current.base, drag.current.from, key))
    },
    // Ctrl+클릭한 칸의 달력·목록 단추는 눌리지 않게
    onClickCapture: (e: MouseEvent<HTMLElement>) => {
      if (!(e.ctrlKey || e.metaKey) || !controlAt(e.target)) return
      e.preventDefault()
      e.stopPropagation()
    },
  }

  /** 시트 상자의 onKeyDownCapture 에서 먼저 부른다 — true 면 여기서 처리한 것. */
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): boolean => {
    if (picked.size === 0 || e.nativeEvent.isComposing) return false
    if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'Control' || e.key === 'Meta' || e.key === 'Shift' || e.key === 'Alt') return false
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      e.stopPropagation()
      // 잠긴 칸(disabled)은 비우지 않는다.
      const locked = new Set([...(box.current?.querySelectorAll<Control>('input, select') ?? [])].filter((c) => c.disabled).map(keyOf))
      onClear([...picked].filter((k) => !locked.has(k)).map(parseKey))
      return true
    }
    clear()
    return false
  }

  return { boxProps, onKeyDown }
}
