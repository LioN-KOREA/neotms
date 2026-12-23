/**
 * 시트 칸 옆에 뜨는 작은 상자들 (팀장님 2026-12-23, 구글 스프레드시트처럼) — 링크 카드, 메모 보기, 메모 쓰기, 링크 넣기.
 * 어느 시트에서든 같은 것을 쓰도록 화면 밖(body)에 따로 띄운다. 모양은 SheetPopupViews.tsx.
 */
import { createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { LinkCard, LinkDialog, NoteEditor, NoteView, type Anchor, type LinkCardInfo } from './SheetPopupViews'

export type { Anchor, LinkCardInfo }

interface Slot {
  root: Root
  host: HTMLDivElement
  close: (() => void) | null
}
const slots = new Map<string, Slot>()

function show(name: string, node: ReactNode, close: (() => void) | null = null) {
  let slot = slots.get(name)
  if (!slot) {
    const host = document.createElement('div')
    document.body.appendChild(host)
    slot = { root: createRoot(host), host, close: null }
    slots.set(name, slot)
  }
  slot.close = close
  slot.root.render(node)
}
const hide = (name: string) => slots.get(name)?.root.render(null)

export const openLinkCard = (info: LinkCardInfo, anchor: Anchor) =>
  show('link', createElement(LinkCard, { key: `${info.url}:${String(anchor.left)}:${String(anchor.top)}`, info, anchor, onClose: () => hide('link') }))

/* ---------------------------------- 메모 보기 --------------------------------- */

let hoverTimer = 0
export function showNoteHover(text: string, anchor: Anchor) {
  window.clearTimeout(hoverTimer)
  if (noteOpen) return
  hoverTimer = window.setTimeout(
    () =>
      show(
        'hover',
        createElement(NoteView, { anchor, text }),
      ),
    250,
  )
}
export function hideNoteHover() {
  window.clearTimeout(hoverTimer)
  hide('hover')
}

/* ---------------------------------- 메모 쓰기 --------------------------------- */

let noteOpen = false

/** 칸 옆 메모 상자 — 바깥을 누르면 저장, Esc 는 버림. 대상 칸은 부르는 쪽이 `onSave` 에 묶어 둔다. */
export function openNoteEditor(initial: string, anchor: Anchor, onSave: (text: string) => void) {
  // 열려 있던 상자는 바깥 누름으로 이미 저장됐다.
  noteOpen = true
  hideNoteHover()
  show(
    'note',
    createElement(NoteEditor, {
      key: String(Date.now()),
      initial,
      anchor,
      onDone: (text) => {
        noteOpen = false
        window.setTimeout(() => hide('note'), 0)
        if (text !== null && text !== initial.trim()) onSave(text)
        window.setTimeout(() => {
          if (!document.activeElement || document.activeElement === document.body) document.querySelector<HTMLInputElement>('.rg-hidden-element')?.focus({ preventScroll: true })
        }, 30)
      },
    }),
  )
}

/* ---------------------------------- 링크 넣기 --------------------------------- */

export function openLinkDialog(input: { anchor: Anchor; text: string; url: string; textEditable: boolean; onSave: (text: string, url: string) => void }) {
  hide('link')
  show('dialog', createElement(LinkDialog, { key: String(Date.now()), ...input, onClose: () => hide('dialog') }))
}

/* ---------------------------------- 칸 자리 ---------------------------------- */

let lastMenu: Anchor | null = null
/** 우클릭한 칸 자리를 기억한다 — 메뉴에서 고른 뒤 상자를 그 옆에 띄우려고. */
export const rememberCell = (el: Element) => {
  lastMenu = el.getBoundingClientRect()
}
/** 지금 고른 칸(또는 방금 우클릭한 칸)의 화면 자리. */
export function focusedCellAnchor(fromMenu = false): Anchor {
  if (fromMenu && lastMenu) return lastMenu
  const el = document.querySelector('.rg-cell-focus')
  if (el) return el.getBoundingClientRect()
  return lastMenu ?? { left: window.innerWidth / 2 - 100, right: window.innerWidth / 2, top: window.innerHeight / 2 - 20, bottom: window.innerHeight / 2 }
}

/** 화면을 떠날 때 모두 닫는다. */
export function closeSheetPopups() {
  noteOpen = false
  hideNoteHover()
  for (const name of ['link', 'dialog', 'note']) hide(name)
}
