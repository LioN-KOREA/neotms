/** 직접 입력 + 회색 자동완성 칸 편집기 (IMC 시트 소분류, 팀장님 2026-12-08) — Tab 으로 받아들인다. */
import { useRef, useState } from 'react'
import { isAlphaNumericKey, isNavigationKey, keyCodes } from '@silevis/reactgrid'
import css from './PmSheet.module.css'
import { ghostOf } from './sheetFormat'

export function GhostInput(props: {
  initial: string
  options: readonly string[]
  onChange: (text: string) => void
  onCommit: (text: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState(props.initial)
  const hint = ghostOf(value, props.options)
  const escaped = useRef(false)
  const pendingEnter = useRef<{ shift: boolean } | null>(null)
  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <input
        className={css.cellInput}
        style={{ position: 'relative', background: 'transparent', zIndex: 1 }}
        ref={(input) => {
          if (input && document.activeElement !== input) {
            input.focus()
            input.setSelectionRange(input.value.length, input.value.length)
          }
        }}
        value={value}
        onChange={(e) => {
          setValue(e.currentTarget.value)
          props.onChange(e.currentTarget.value)
        }}
        onBlur={(e) => (escaped.current ? props.onCancel() : props.onCommit(e.currentTarget.value))}
        onCopy={(e) => e.stopPropagation()}
        onCut={(e) => e.stopPropagation()}
        onPaste={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onCompositionEnd={(e) => {
          if (!pendingEnter.current) return
          const { shift } = pendingEnter.current
          pendingEnter.current = null
          const target = e.currentTarget
          queueMicrotask(() => {
            target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, shiftKey: shift, bubbles: true, cancelable: true }))
          })
        }}
        onKeyDown={(e) => {
          if ((e.nativeEvent.isComposing || e.keyCode === 229) && (e.code === 'Enter' || e.code === 'NumpadEnter')) {
            pendingEnter.current = { shift: e.shiftKey }
            e.stopPropagation()
            return
          }
          if (e.key === 'Tab' && hint) {
            // 회색 자동완성을 받아들인다 (팀장님 2026-12-08).
            e.preventDefault()
            e.stopPropagation()
            setValue(hint)
            props.onCommit(hint)
            return
          }
          if (isAlphaNumericKey(e.keyCode) || isNavigationKey(e.keyCode)) e.stopPropagation()
          if (e.keyCode === keyCodes.ESCAPE) escaped.current = true
        }}
      />
      {hint ? (
        <div
          className={css.cellInput}
          aria-hidden="true"
          style={{ position: 'absolute', inset: 0, pointerEvents: 'none', display: 'flex', alignItems: 'center', whiteSpace: 'pre', overflow: 'hidden', background: '#fff' }}
        >
          <span style={{ visibility: 'hidden' }}>{value}</span>
          <span style={{ color: '#AEAEAE' }}>{hint.slice(value.length)}</span>
        </div>
      ) : null}
    </div>
  )
}
