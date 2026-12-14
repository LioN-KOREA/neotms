/**
 * 등록창 시트 수식의 칸 주소 (팀장님 2026-12-14 '가' — 값만 남김).
 *
 * 시트 상자에 `data-fx-sheet`, 칸(td 또는 입력란)에 `data-fx-pos="행:열"`(0부터, 이미 있는 `data-sub-pos` 도 같음)을 달면
 *   - `=E3*2`, `=SUM(E1:E5)` 처럼 그 시트의 칸을 읽어 계산하고 (화면에 보이는 값 그대로 — 쉼표는 숫자로)
 *   - 수식을 치는 중에 다른 칸을 누르면 그 칸 주소를 수식에 넣는다 (연산자·괄호·쉼표 뒤에서만, 엑셀처럼).
 * 주소 = 열 글자(머리 줄 A, B, C…) + 행 번호(1부터).
 */
import { colIndexToLetter } from '../../features/imcsheet/imcFormula'
import { wantsOperand } from '../sheetArithmetic'

const POS = '[data-fx-pos],[data-sub-pos]'

function posOf(el: Element): { r: number; c: number } | null {
  const raw = el.getAttribute('data-fx-pos') ?? el.getAttribute('data-sub-pos')
  const m = raw ? /^(\d+):(\d+)$/.exec(raw) : null
  return m ? { r: Number(m[1]), c: Number(m[2]) } : null
}

function textOf(el: Element): string {
  const field = el.matches('input,select,textarea') ? el : el.querySelector('input,select,textarea')
  if (field) return (field as HTMLInputElement).value
  return el.textContent ?? ''
}

/** 이 입력란이 든 시트의 (열, 행) 칸 글자를 읽는 함수 — 시트 밖이면 null. */
export function sheetCellReader(input: HTMLElement | null): ((col: number, row: number) => string) | null {
  const sheet = input?.closest('[data-fx-sheet]')
  if (!sheet) return null
  return (col, row) => {
    for (const el of sheet.querySelectorAll(POS)) {
      const p = posOf(el)
      if (p && p.r === row && p.c === col) return textOf(el).trim()
    }
    return ''
  }
}

/**
 * 수식을 치는 동안 같은 시트의 다른 칸을 누르면 주소를 넣는다. 돌려주는 함수로 떼어 낸다.
 * `setText` 는 새 글을 받는다 (입력란의 커서는 여기서 옮긴다).
 */
export function attachAddressPick(input: HTMLInputElement, getText: () => string, setText: (next: string) => void): () => void {
  const sheet = input.closest('[data-fx-sheet]')
  if (!sheet) return () => {}
  /** 방금 넣은 주소 자리 — 곧바로 다른 칸을 누르면 그 주소를 바꾼다. */
  let last: { start: number; end: number; text: string } | null = null
  const onDown = (e: Event) => {
    const target = e.target as Element | null
    const cell = target?.closest(POS)
    if (!cell || !sheet.contains(cell) || cell.contains(input) || cell === input) return
    const p = posOf(cell)
    if (!p) return
    const text = getText()
    const caret = input.selectionEnd ?? text.length
    const addr = `${colIndexToLetter(p.c)}${String(p.r + 1)}`
    let start: number
    let end: number
    if (last && last.text === text && caret === last.end) {
      start = last.start
      end = last.end
    } else if (wantsOperand(text, caret)) {
      start = caret
      end = caret
    } else return
    e.preventDefault()
    e.stopPropagation()
    const next = text.slice(0, start) + addr + text.slice(end)
    last = { start, end: start + addr.length, text: next }
    setText(next)
    requestAnimationFrame(() => {
      input.focus()
      input.setSelectionRange(start + addr.length, start + addr.length)
    })
  }
  document.addEventListener('mousedown', onDown, true)
  return () => document.removeEventListener('mousedown', onDown, true)
}
