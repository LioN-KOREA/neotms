import { useEffect, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react'
import { groupNumberText, stripNumberText, trimZeroFraction } from '@/shared/utils/inputText'
import { evalArithmetic, isArithmetic } from '@/shared/sheetArithmetic'
import { showAlert } from './dialogs'
import { attachAddressPick, sheetCellReader } from './formulaCells'
import ui from './ui.module.css'

/**
 * 세 자리 쉼표가 보이는 숫자 칸 (팀장님 2026-11-25). 화면에는 `12,000`, 바깥으로는 쉼표 없는
 * `12000` 을 넘긴다 — 계산·저장 코드는 그대로 둔다.
 *
 * 소수점 아래는 0 이 아닌 값이 있을 때만 보인다 (팀장님 2026-12-02 — 숫자 칸 공통 규칙):
 * 서버의 `1500.00` 은 `1,500` 으로. 다만 지금 치고 있는 값(`1.`, `1.50`)은 친 그대로 둔다.
 *
 * 쉼표가 끼어들어도 커서가 튀지 않게, 커서 앞의 숫자 개수를 세어 같은 자리에 다시 놓는다.
 *
 * - `bare`: 앱 입력칸 모양(ui.input) 없이 `className` 만 — 견적서처럼 문서 모양 칸.
 * - `allowText`: 숫자가 아닌 글(예: '추후 협의')도 적을 수 있다 — 글이면 쉼표 없이 그대로.
 *
 * 산술 수식 (팀장님 2026-12-14 — 모든 등록창 시트 숫자 칸): '=' 로 시작하면 칸이 그 글을 들고 있다가
 * 칸을 떠날 때(또는 Enter) 계산한 숫자를 넣는다 ('=1500*3' → 4,500). Esc 면 버린다. 계산할 수 없으면 안내 창.
 */
export function NumberInput({
  value,
  onValueChange,
  className,
  bare = false,
  allowText = false,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string
  onValueChange: (raw: string) => void
  bare?: boolean
  allowText?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  const caretDigits = useRef<number | null>(null)
  /** 0 칸을 눌러 들어왔을 때 — 다음 mouseup 이 전체 선택을 풀지 않게 한 번 막는다. */
  const keepSelect = useRef(false)
  /** 마지막으로 친 값 — 이 값이면 친 그대로(끝의 0·점 포함) 보여 준다. */
  const [typed, setTyped] = useState<string | null>(null)
  /** 치는 중인 '=' 수식. */
  const [formula, setFormulaState] = useState<string | null>(null)
  // Enter 로 계산한 뒤 곧바로 오는 blur 가 두 번 계산하지 않게 — 지금 값은 ref 로.
  const formulaRef = useRef<string | null>(null)
  const setFormula = (v: string | null) => {
    formulaRef.current = v
    setFormulaState(v)
  }
  const commitFormula = () => {
    const text = formulaRef.current
    if (text === null) return
    setFormula(null)
    const r = evalArithmetic(text, sheetCellReader(ref.current))
    if (!r) return
    if (r.ok) {
      setTyped(null)
      onValueChange(r.value)
    } else void showAlert({ title: '수식', message: `'${text.trim()}' 을(를) 계산할 수 없습니다.`, detail: r.reason, tone: 'warn' })
  }
  // 수식을 치는 동안 같은 시트의 다른 칸을 누르면 주소를 넣는다 (시트 안 숫자 칸만, 2026-12-14).
  const formulaOn = formula !== null
  useEffect(() => {
    const el = ref.current
    if (!formulaOn || !el) return
    return attachAddressPick(
      el,
      () => formulaRef.current ?? '',
      (next) => setFormula(next),
    )
  }, [formulaOn])
  const isText = allowText && isWordy(value)
  const shown = isText ? value : groupNumberText(value === typed ? value : trimZeroFraction(value))

  useLayoutEffect(() => {
    const el = ref.current
    const want = caretDigits.current
    if (!el || want === null || document.activeElement !== el) return
    caretDigits.current = null
    let pos = 0
    let seen = 0
    while (pos < shown.length && seen < want) {
      if (/[\d.-]/.test(shown[pos]!)) seen += 1
      pos += 1
    }
    el.setSelectionRange(pos, pos)
  })

  return (
    <input
      {...rest}
      ref={ref}
      className={bare ? (className ?? '') : `${ui.input} ${ui.inputNum} ${className ?? ''}`}
      inputMode={allowText ? undefined : 'decimal'}
      value={formula ?? shown}
      title={formula !== null ? '수식 — 칸을 떠나거나 Enter 를 누르면 계산합니다 (Esc: 취소)' : rest.title}
      onKeyDown={(e) => {
        if (formula !== null && e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          setFormula(null)
          return
        }
        if (formula !== null && e.key === 'Enter') commitFormula()
        rest.onKeyDown?.(e)
      }}
      /*
       * 값이 0 인 칸에 들어오면 전체 선택 — 누르자마자 새 숫자를 치면 0 이 바뀐다 (팀장님 2026-12-08, 숫자 칸 공통).
       * 마우스로 누르면 브라우저가 mouseup 에서 커서를 다시 놓으므로 그 한 번을 막는다.
       */
      onFocus={(e) => {
        rest.onFocus?.(e)
        if (!e.currentTarget.readOnly && isZeroText(e.currentTarget.value)) {
          e.currentTarget.select()
          keepSelect.current = true
        }
      }}
      onMouseUp={(e) => {
        rest.onMouseUp?.(e)
        if (keepSelect.current) {
          keepSelect.current = false
          e.preventDefault()
        }
      }}
      onBlur={(e) => {
        keepSelect.current = false
        commitFormula()
        // 칸을 떠나면 친 그대로(끝의 0·점)가 아니라 정리된 모양으로 — 12345.00 → 12,345 (QA-09, 2026-12-17).
        setTyped(null)
        rest.onBlur?.(e)
      }}
      onChange={(e) => {
        const text = e.target.value
        if (!e.currentTarget.readOnly && isArithmetic(text)) {
          setFormula(text)
          return
        }
        if (formula !== null) setFormula(null)
        if (allowText && isWordy(text)) {
          setTyped(text)
          onValueChange(text)
          return
        }
        const caret = e.target.selectionStart ?? text.length
        caretDigits.current = text.slice(0, caret).replace(/[^\d.-]/g, '').length
        const raw = stripNumberText(groupNumberText(text))
        setTyped(raw)
        onValueChange(raw)
      }}
    />
  )
}

/** '0', '0.00', '-0' 처럼 값이 0 인 글인지. */
const isZeroText = (text: string) => /^-?0+(\.0*)?$/.test(text.replace(/[,\s]/g, ''))

/** 숫자·쉼표·점·부호·공백 말고 다른 글자가 있는지. */
const isWordy = (text: string) => /[^\d.,\s-]/.test(text)
