/**
 * 띄운 메뉴·목록이 화면 밖으로 나가지 않게 한다 (팀장님 2026-12-03 구분선 목록, 2026-12-30 카카오 진행 상태 목록).
 * 높이를 어림하지 않고 그린 뒤 실제 크기를 잰다.
 *  - 마우스 위치에 뜨는 메뉴: fitInView — 오른쪽·아래가 넘치면 안으로 당긴다.
 *  - 입력칸 아래 붙는 목록: fitList — 당기면 입력칸을 덮으므로, 아래 자리가 없으면 위로 펼친다.
 */
import { useLayoutEffect } from 'react'
import { dropPlacement, MARGIN, type Span } from './dropPlacement'

/** 처음 정해 둔 최대 높이(CSS·style 의 260px 등) — 화면에 맞춰 줄인 값과 섞이지 않게 기억한다. */
function ownMax(el: HTMLElement): number {
  el.dataset.ownMax ??= window.getComputedStyle(el).maxHeight
  const own = el.dataset.ownMax
  return own.endsWith('px') ? parseFloat(own) : Infinity
}

function capHeight(el: HTMLElement, room: number): void {
  el.style.maxHeight = `${String(Math.floor(Math.min(ownMax(el), room)))}px`
  if (el.scrollHeight > el.clientHeight + 1) el.style.overflowY = 'auto'
}

export function fitInView(el: HTMLElement | null): void {
  if (!el) return
  capHeight(el, window.innerHeight - MARGIN * 2)
  const r = el.getBoundingClientRect()
  if (r.bottom > window.innerHeight - MARGIN) el.style.top = `${String(Math.max(MARGIN, window.innerHeight - MARGIN - r.height))}px`
  if (r.right > window.innerWidth - MARGIN) el.style.left = `${String(Math.max(MARGIN, window.innerWidth - MARGIN - r.width))}px`
}

export function useFitInView(ref: { current: HTMLElement | null }): void {
  useLayoutEffect(() => fitInView(ref.current))
}

/** 창 안 목록(absolute)은 스크롤 상자에도 잘린다 — 화면과 그 상자들이 겹치는 곳. */
function visibleSpan(el: HTMLElement): Span {
  const span = { top: 0, bottom: window.innerHeight }
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (window.getComputedStyle(p).overflowY === 'visible') continue
    const r = p.getBoundingClientRect()
    span.top = Math.max(span.top, r.top)
    span.bottom = Math.min(span.bottom, r.bottom)
  }
  return span
}

/**
 * 입력칸에 붙는 목록. `anchor` = 입력칸의 위·아래 (화면 좌표) — 화면에 고정(fixed)한 목록은 꼭 준다.
 * 안 주면 목록의 부모가 입력칸 상자다 (absolute).
 */
export function fitList(el: HTMLElement | null, anchor?: Span): void {
  if (!el) return
  const at = anchor ?? el.parentElement?.getBoundingClientRect()
  if (!at) return
  const fixed = window.getComputedStyle(el).position === 'fixed'
  el.style.maxHeight = ''
  const max = ownMax(el)
  const { up, room } = dropPlacement(at, Math.min(el.scrollHeight, max), fixed ? { top: 0, bottom: window.innerHeight } : visibleSpan(el))
  capHeight(el, room)
  if (fixed) el.style.top = `${String(up ? at.top - 2 - el.offsetHeight : at.bottom + 2)}px`
  else {
    el.style.top = up ? 'auto' : ''
    el.style.bottom = up ? 'calc(100% + 2px)' : ''
  }
}
