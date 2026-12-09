/**
 * 복사·잘라내기한 범위에 엑셀처럼 움직이는 점선 네모 (팀장님 2026-12-09 — 모든 업무 워크시트).
 *
 * ReactGrid 를 감싼 상자 안에 `<CopyMarquee />` 를 하나 넣으면 된다 (그 상자가 이 표의 범위).
 * - Ctrl+C·Ctrl+X 를 누른 순간 ReactGrid 가 그리는 선택 범위(.rg-partial-area-selected-range, 한 칸이면
 *   .rg-cell-focus)의 자리를 그대로 베껴 같은 판(pane) 안에 점선 네모를 그린다 → 스크롤·고정 행/열과 함께 움직인다.
 * - Esc, 칸에 글을 치거나 Delete·Backspace, 잘라낸 것을 붙여 넣으면 사라진다 (복사는 여러 번 붙여 넣는 동안 남는다).
 * - 칸 편집기 안의 복사는 편집기가 이벤트를 멈추므로(stopPropagation) 여기까지 오지 않는다.
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import css from './PmSheet.module.css'

type Part = { host: HTMLElement; top: string; left: string; width: string; height: string }

export function CopyMarquee() {
  const anchor = useRef<HTMLSpanElement>(null)
  const [parts, setParts] = useState<Part[]>([])
  const cut = useRef(false)

  useEffect(() => {
    const root = anchor.current?.parentElement
    if (!root) return
    /** 이 표의 일인가 — 표 안에서 났거나, 메뉴를 닫아 포커스가 body 로 떨어졌는데 이 표에 고른 칸이 있을 때. */
    const mine = (t: EventTarget | null) => {
      if (t instanceof Node && root.contains(t)) return true
      return (t === document.body || t === document.documentElement || t === null) && !!root.querySelector('.rg-cell-focus')
    }
    const grab = (isCut: boolean) => (e: Event) => {
      if (!mine(e.target)) return
      // ReactGrid 가 복사를 마친 뒤 선택 범위를 읽는다
      requestAnimationFrame(() => {
        let els = [...root.querySelectorAll<HTMLElement>('.rg-partial-area-selected-range')]
        if (els.length === 0) els = [...root.querySelectorAll<HTMLElement>('.rg-cell-focus')]
        const next: Part[] = []
        for (const el of els) {
          if (!el.parentElement) continue
          next.push({ host: el.parentElement, top: el.style.top, left: el.style.left, width: el.style.width, height: el.style.height })
        }
        cut.current = isCut
        setParts(next)
      })
    }
    const onCopy = grab(false)
    const onCut = grab(true)
    const onPaste = (e: Event) => {
      if (cut.current && mine(e.target)) {
        cut.current = false
        setParts([])
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (!mine(e.target)) return
      if (e.key === 'Escape' || e.key === 'Delete' || e.key === 'Backspace' || (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey)) {
        setParts((p) => (p.length ? [] : p))
      }
    }
    document.addEventListener('copy', onCopy)
    document.addEventListener('cut', onCut)
    document.addEventListener('paste', onPaste)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('copy', onCopy)
      document.removeEventListener('cut', onCut)
      document.removeEventListener('paste', onPaste)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [])

  return (
    <>
      <span ref={anchor} hidden />
      {parts.map((p, i) =>
        p.host.isConnected
          ? createPortal(<div className={css.copyMarquee} style={{ top: p.top, left: p.left, width: p.width, height: p.height }} />, p.host, `cm${String(i)}`)
          : null,
      )}
    </>
  )
}
