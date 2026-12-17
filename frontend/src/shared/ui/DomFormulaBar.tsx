import { useEffect, useRef, useState, type RefObject } from 'react'
import pm from '@/features/pmsheet/PmSheet.module.css'

/**
 * 손으로 만든 HTML 입력 표(`<input>` 칸)용 수식 입력줄 (QA-06, 2026-12-17).
 *
 * ReactGrid 시트의 `FormulaBar` 와 같은 모양이다. 칸마다 상태를 따로 알 필요가 없도록 시트 상자 안의
 * 입력란이 포커스를 받을 때 그 칸을 기억하고, 입력줄에서 고치면 그 입력란에 값을 넣고 `input` 이벤트를
 * 보낸다 — 그러면 칸이 원래 쓰던 onChange(실행취소·날짜/금액 정리 포함)가 그대로 돈다.
 * 목록 칸(select)은 보기만 한다.
 */
export function DomFormulaBar(props: { boxRef: RefObject<HTMLElement | null> }) {
  const [el, setEl] = useState<HTMLInputElement | HTMLSelectElement | null>(null)
  const [value, setValue] = useState('')
  const elRef = useRef<HTMLInputElement | HTMLSelectElement | null>(null)
  useEffect(() => {
    elRef.current = el
  }, [el])

  useEffect(() => {
    const root = props.boxRef.current
    if (!root) return
    const read = (t: HTMLInputElement | HTMLSelectElement) => (t instanceof HTMLSelectElement ? (t.selectedOptions[0]?.text ?? '') : t.value)
    const onFocus = (e: FocusEvent) => {
      const t = e.target
      if ((t instanceof HTMLInputElement || t instanceof HTMLSelectElement) && t.dataset.fxPos !== undefined) {
        setEl(t)
        setValue(read(t))
      }
    }
    // 칸에서 치거나 정리(blur)된 값을 따라간다 — 다시 그려진 뒤의 값을 읽는다.
    const onChange = (e: Event) => {
      const t = e.target
      if ((t instanceof HTMLInputElement || t instanceof HTMLSelectElement) && t === elRef.current) window.setTimeout(() => setValue(read(t)), 0)
    }
    root.addEventListener('focusin', onFocus)
    root.addEventListener('input', onChange)
    root.addEventListener('change', onChange)
    root.addEventListener('focusout', onChange)
    // 실행취소·다시 실행(Ctrl+Z/Y)은 input 이벤트 없이 값을 바꾸므로 키를 누른 뒤에도 다시 읽는다.
    root.addEventListener('keyup', onChange)
    return () => {
      root.removeEventListener('focusin', onFocus)
      root.removeEventListener('input', onChange)
      root.removeEventListener('change', onChange)
      root.removeEventListener('focusout', onChange)
    root.removeEventListener('keyup', onChange)
    }
  }, [props.boxRef])

  const editable = el instanceof HTMLInputElement && !el.readOnly && !el.disabled
  return (
    <div className={pm.fxBar}>
      <span className={pm.fxAddr} aria-label="칸 주소">
        {el ? addressOf(el) : ''}
      </span>
      <span className={pm.fxMark} aria-hidden="true">
        fx
      </span>
      <input
        className={pm.fxInput}
        aria-label="칸 내용"
        autoComplete="off"
        value={value}
        readOnly={!editable}
        placeholder={el ? (editable ? '' : '이 칸은 여기서 고칠 수 없습니다') : '칸을 고르면 내용이 여기에 보입니다'}
        onChange={(e) => {
          if (!(el instanceof HTMLInputElement) || !editable) return
          setValue(e.target.value)
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
          setter?.call(el, e.target.value)
          el.dispatchEvent(new Event('input', { bubbles: true }))
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') {
            e.preventDefault()
            el?.focus()
          }
        }}
      />
    </div>
  )
}

/** 칸의 `data-fx-pos="행:열"`(0부터) → `C3` 모양 주소. 없으면 빈 글. */
function addressOf(el: HTMLElement): string {
  const m = /^(\d+):(\d+)$/.exec(el.dataset.fxPos ?? '')
  return m ? `${String.fromCharCode(65 + Number(m[2]))}${String(Number(m[1]) + 1)}` : ''
}
