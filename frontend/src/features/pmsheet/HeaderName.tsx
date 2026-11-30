/**
 * 추가한 열의 머리글 이름 (팀장님 2026-11-30) — 누르면 그 자리에서 입력칸, Enter·다른 곳 누르기로 저장, Esc 로 취소.
 */
import { useRef, useState } from 'react'
import css from './PmSheet.module.css'

export function HeaderName(props: { text: string; onRename: (label: string) => void }) {
  const [editing, setEditing] = useState(false)
  const cancelled = useRef(false)
  if (!editing) {
    return (
      <span
        className={`${css.headerText} ${css.headerRename}`}
        title="눌러서 열 이름 바꾸기"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          cancelled.current = false
          setEditing(true)
        }}
      >
        {props.text}
      </span>
    )
  }
  return (
    <input
      className={css.headerInput}
      autoFocus
      defaultValue={props.text}
      aria-label="열 이름"
      onFocus={(e) => e.currentTarget.select()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          cancelled.current = true
          e.currentTarget.blur()
        }
      }}
      onBlur={(e) => {
        setEditing(false)
        if (!cancelled.current) props.onRename(e.currentTarget.value)
        // 시트 단축키(Ctrl+Z 등)가 다시 먹도록 숨은 칸으로 포커스를 돌린다.
        window.requestAnimationFrame(() => {
          const active = document.activeElement
          if (active && active !== document.body) return
          document.querySelector<HTMLInputElement>('.rg-hidden-element')?.focus({ preventScroll: true })
        })
      }}
    />
  )
}
