/** 직접 입력 + 회색 자동완성 칸 편집기 (IMC 시트 소분류, 팀장님 2026-12-08) — Tab 으로 받아들인다. */
import { fitList } from '@/shared/ui/fitInView'
import { createPortal } from 'react-dom'
import { useLayoutEffect, useRef, useState } from 'react'
import { isAlphaNumericKey, isNavigationKey, keyCodes } from '@silevis/reactgrid'
import css from './PmSheet.module.css'
import { ghostOf } from './sheetFormat'

export function GhostInput(props: {
  initial: string
  options: readonly string[]
  /** 쉼표로 여러 개 — 마지막 조각만 자동완성한다. */
  multi?: boolean
  onChange: (text: string) => void
  onCommit: (text: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState(props.initial)
  const head = props.multi ? value.slice(0, value.lastIndexOf(',') + 1) : ''
  const tail = value.slice(head.length).replace(/^\s+/, '')
  const lead = value.slice(0, value.length - tail.length)
  const tailHint = ghostOf(tail, props.options)
  const hint = tailHint ? lead + tailHint : tailHint
  /** 입력란 아래 후보 목록 (팀장님 2026-12-24 — 말풍선 대신). */
  const matches = tail.trim() ? props.options.filter((o) => o.toLowerCase().includes(tail.trim().toLowerCase()) && o !== tail).slice(0, 8) : []
  const box = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ left: number; top: number; width: number } | null>(null)
  useLayoutEffect(() => {
    const r = box.current?.getBoundingClientRect()
    if (r) setAt({ left: r.left, top: r.bottom, width: r.width })
  }, [value])
  const escaped = useRef(false)
  const pendingEnter = useRef<{ shift: boolean } | null>(null)
  return (
    <div ref={box} style={{ position: 'relative', width: '100%', height: '100%' }}>
      {matches.length > 0 && at
        ? createPortal(
            <div ref={(el) => fitList(el, box.current?.getBoundingClientRect())} className={css.ctxMenu} style={{ left: at.left, top: at.top, minWidth: at.width }} role="listbox">
              {matches.map((o) => (
                <button
                  key={o}
                  type="button"
                  role="option"
                  aria-selected={false}
                  // 누르는 순간 입력란이 닫히지 않게.
                  onPointerDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setValue(lead + o)
                    props.onCommit(lead + o)
                  }}
                >
                  {o}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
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
