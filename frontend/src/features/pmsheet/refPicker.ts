/**
 * 수식 입력칸에 붙이는 '칸 눌러 넣기' — 칸마다 data-addr(주소창과 같은 주소)이 있어야 한다.
 * window 의 capture 단계에서 마우스를 먼저 받아, 입력칸이 저장되며 닫히지 않게 막고 주소를 끼운다.
 */
import { dragRef, putRef, takesRef } from '@/shared/sheetRefPick'

const cellAt = (x: number, y: number) => {
  for (const el of document.elementsFromPoint(x, y)) {
    const hit = el.closest<HTMLElement>('[data-addr]')
    if (hit) return hit
  }
  return null
}

/** 순서가 뜻이 없는 화면(카카오 월별)에서는 범위 대신 눈에 보이는 칸을 낱낱이. */
function listRef(a: HTMLElement, b: HTMLElement): string {
  const ra = a.getBoundingClientRect()
  const rb = b.getBoundingClientRect()
  const [l, r, t, btm] = [Math.min(ra.left, rb.left), Math.max(ra.right, rb.right), Math.min(ra.top, rb.top), Math.max(ra.bottom, rb.bottom)]
  const out = new Set<string>()
  for (const el of document.querySelectorAll<HTMLElement>('[data-addr-list]')) {
    const c = el.getBoundingClientRect()
    const x = (c.left + c.right) / 2
    const y = (c.top + c.bottom) / 2
    if (x > l && x < r && y > t && y < btm) out.add(el.dataset.addr!)
  }
  return [...out].join(',') || a.dataset.addr!
}

const setNative = (input: HTMLInputElement, value: string, caret: number) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.setSelectionRange(caret, caret)
}

const attached = new WeakSet<HTMLInputElement>()

export function attachRefPicker(input: HTMLInputElement): void {
  if (attached.has(input)) return
  attached.add(input)
  /** 방금 넣은 주소의 자리 — 다른 칸을 다시 누르면 바꿔 끼운다. */
  let last: { from: number; to: number; value: string } | null = null
  let drag: { start: HTMLElement; from: number; to: number } | null = null
  let swallow = false

  const write = (end: HTMLElement) => {
    if (!drag) return
    const ref = end === drag.start ? end.dataset.addr! : drag.start.dataset.addrList !== undefined ? listRef(drag.start, end) : dragRef({ addr: drag.start.dataset.addr!, a1: drag.start.dataset.a1 }, { addr: end.dataset.addr!, a1: end.dataset.a1 })
    const next = putRef(input.value, drag.from, drag.to, ref)
    drag.to = next.caret
    setNative(input, next.value, next.caret)
    last = { from: drag.from, to: next.caret, value: next.value }
  }
  const stop = (e: Event) => {
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  const onDown = (e: PointerEvent) => {
    if (!input.isConnected) return detach()
    swallow = false
    if (e.button !== 0 || e.target === input || document.activeElement !== input) return
    const hit = cellAt(e.clientX, e.clientY)
    if (!hit) return
    const caret = input.selectionStart ?? input.value.length
    const again = last && last.value === input.value && caret === last.to ? last : null
    if (!again && !takesRef(input.value, caret)) return
    // pointerdown 은 전파만 막는다 — 기본 동작(포커스 이동)은 이어지는 mousedown 에서 막는다.
    e.stopImmediatePropagation()
    swallow = true
    drag = { start: hit, from: again ? again.from : caret, to: again ? again.to : (input.selectionEnd ?? caret) }
    write(hit)
  }
  const onMove = (e: PointerEvent) => {
    if (!drag) return
    e.stopImmediatePropagation()
    const hit = cellAt(e.clientX, e.clientY)
    if (hit) write(hit)
  }
  const onMouse = (e: MouseEvent) => {
    if (swallow) stop(e)
  }
  const onUp = (e: PointerEvent) => {
    if (!drag) return
    drag = null
    e.stopImmediatePropagation()
  }
  const events: [string, EventListener][] = [
    ['pointerdown', onDown as EventListener],
    ['pointermove', onMove as EventListener],
    ['pointerup', onUp as EventListener],
    ['mousedown', onMouse as EventListener],
    ['mouseup', onMouse as EventListener],
    ['click', onMouse as EventListener],
  ]
  function detach() {
    for (const [name, fn] of events) window.removeEventListener(name, fn, true)
  }
  for (const [name, fn] of events) window.addEventListener(name, fn, true)
}
