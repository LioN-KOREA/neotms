/**
 * 시트 날짜 칸 더블클릭 달력 (팀장님 2026-12-23) — 작업 등록창의 석 달 달력을 그대로 쓴다.
 * 표(ReactGrid)와 확대 상자 바깥에 그려야 자리가 어긋나지 않는다.
 */
import { useEffect, useRef } from 'react'
import { CalendarPopup } from '@/shared/ui/DateField'

export function SheetDatePicker(props: {
  /** 누른 칸. 달력은 이 칸 아래(자리가 없으면 위)에 뜬다. */
  anchor: HTMLElement
  value: string
  /** 스크롤하면 달력만 제자리에 남으므로 닫는다. */
  scroller: React.RefObject<HTMLElement | null>
  onPick: (next: string) => void
  onClose: () => void
}) {
  const { scroller, onClose } = props
  const anchorRef = useRef<HTMLElement | null>(props.anchor)

  useEffect(() => {
    const box = scroller.current
    // 커서는 표에 남아 있어 달력의 Esc 처리가 닿지 않는다 — 여기서 먼저 받는다.
    const onKey = (e: KeyboardEvent) => {
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
      }
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    box?.addEventListener('scroll', onClose, true)
    box?.addEventListener('wheel', onClose, { passive: true })
    window.addEventListener('resize', onClose)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      box?.removeEventListener('scroll', onClose, true)
      box?.removeEventListener('wheel', onClose)
      window.removeEventListener('resize', onClose)
    }
  }, [scroller, onClose])

  return <CalendarPopup anchor={anchorRef} value={props.value} onPick={props.onPick} onClose={onClose} />
}
