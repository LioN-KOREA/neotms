/**
 * 등록창 시트 칸 복사 (팀장님 2026-12-10) — 칸을 고른 채 Ctrl+C 면 칸 값 전체를 복사하고 그 칸에 점선 테두리.
 * 글자 일부만 골라 두었으면 그 글자만(보통 복사). Esc 나 칸에 글을 치면 점선이 사라진다.
 * 드롭다운 칸(<select>)도 보이는 이름을 복사한다 — 붙여넣기도 이름으로 찾는다.
 */
import { useState, type ClipboardEvent, type KeyboardEvent } from 'react'

export type CellPos = { r: number; c: number }

export function useCopyMark() {
  const [copied, setCopied] = useState<CellPos | null>(null)
  const isCopied = (r: number, c: number) => copied?.r === r && copied.c === c

  const onCopy = (r: number, c: number, text: () => string) => (e: ClipboardEvent<HTMLElement>) => {
    const el = e.currentTarget
    if (el instanceof HTMLInputElement) {
      const s = el.selectionStart ?? 0
      const t = el.selectionEnd ?? 0
      if (s !== t && !(s === 0 && t === el.value.length)) {
        setCopied(null)
        return // 일부 글자만 골랐으면 보통 복사
      }
    }
    e.preventDefault()
    e.clipboardData.setData('text/plain', text())
    setCopied({ r, c })
  }

  /** 칸의 keydown 에서 먼저 부른다. Esc 로 점선을 지웠으면 true (다른 처리 건너뜀). */
  const onKey = (e: KeyboardEvent<HTMLElement>): boolean => {
    if (!copied) return false
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation() // 창이 닫히지 않게
      setCopied(null)
      return true
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key.length === 1 || e.key === 'Delete' || e.key === 'Backspace' || e.key === 'Process')) setCopied(null)
    return false
  }

  /**
   * 드롭다운 칸(<select>) — 브라우저가 고른 글이 없는 칸에는 복사·붙여넣기 이벤트를 주지 않을 수 있어 키로 직접 한다.
   * Ctrl+C 면 칸 글을 클립보드에 쓰고 점선, Ctrl+V 면 클립보드 글을 paste 에 넘긴다. 처리했으면 true.
   */
  const onSelectKey = (e: KeyboardEvent<HTMLElement>, r: number, c: number, text: () => string, paste: (raw: string) => void): boolean => {
    if (!(e.currentTarget instanceof HTMLSelectElement) || !(e.ctrlKey || e.metaKey) || e.altKey) return false
    const k = e.key.toLowerCase()
    if (k === 'c' || k === 'ㅊ') {
      e.preventDefault()
      void navigator.clipboard.writeText(text()).then(() => setCopied({ r, c }), () => undefined)
      return true
    }
    if (k === 'v' || k === 'ㅍ') {
      /*
       * 클립보드 읽기 권한 없이도 되게 (팀장님 2026-12-10 — 드롭다운 칸에 붙여넣기가 안 먹던 것): 키를 누르는 순간 보이지 않는
       * 글 상자로 포커스를 옮겨 브라우저의 진짜 붙여넣기를 거기서 받고, 글을 넘긴 뒤 칸으로 포커스를 돌려준다.
       */
      const select = e.currentTarget
      const box = document.createElement('textarea')
      box.setAttribute('aria-hidden', 'true')
      box.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0'
      document.body.appendChild(box)
      let done = false
      const finish = (raw: string | null) => {
        if (done) return
        done = true
        box.remove()
        select.focus({ preventScroll: true })
        if (raw !== null) paste(raw)
      }
      box.addEventListener('paste', (ev) => {
        ev.preventDefault()
        finish(ev.clipboardData?.getData('text/plain') ?? '')
      })
      box.addEventListener('blur', () => finish(null))
      box.focus({ preventScroll: true })
      // 붙여넣기 이벤트가 끝내 오지 않으면(브라우저가 막음) 클립보드 API 로 한 번 더.
      setTimeout(() => {
        if (done) return
        void navigator.clipboard.readText().then(
          (raw) => finish(raw),
          () => finish(null),
        )
      }, 150)
      return true
    }
    return false
  }

  return { copied, isCopied, onCopy, onKey, onSelectKey, clear: () => setCopied(null) }
}
