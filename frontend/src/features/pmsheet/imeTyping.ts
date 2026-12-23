/**
 * 칸에서 바로 한글 치기 (팀장님 2026-11-26).
 *
 * ReactGrid 는 칸을 고르면 포커스를 숨은 입력칸(`.rg-hidden-element`)에 두고, 한글 조합이 끝나야
 * (한 글자를 다 쳐야) 편집을 시작한다. 그래서 자음을 치는 동안 아무것도 안 보였다. 조합 중에 포커스를
 * 편집기로 옮기는 방법(첫 키에서 편집기 열기)은 실제 입력기에서 첫 자모를 잃었다 — 조합은 이미 숨은
 * 칸에서 시작됐기 때문이다.
 *
 * 그래서 포커스를 옮기지 않는다: 조합이 시작되면 그 숨은 칸을 고른 칸 위에 보이게 펼쳐서 거기서 그대로
 * 친다. Enter·Tab·↑↓·다른 곳 누르기로 확정, Esc 로 취소. 확정한 글자는 보통 칸 고치기와 같은 길로
 * 저장되어 실행취소도 같다.
 */
import { useEffect, useRef, type RefObject } from 'react'

export interface ImeTypingHandlers {
  /** 지금 고른 칸에 글을 칠 수 있는가 (고칠 수 없는 칸·목록 칸이면 false — 원래대로 둔다). */
  canStart: () => boolean
  /** 확정한 글자. `id` 는 목록에서 고른 번역가. */
  commit: (text: string, id?: string) => void
  /* 번역가·감수자 칸 — 치는 동안 후보 목록을 띄운다 (팀장님 2026-12-23). */
  person?: () => boolean
  personText?: (text: string, input: HTMLInputElement | null) => void
  personMove?: (delta: number) => boolean
  personPick?: (text: string, by: 'tab' | 'enter') => { name: string; id: string } | null
  /** 목록을 눌러 고를 때 부를 함수를 넘긴다. */
  bindPick?: (pick: (name: string, id: string) => void) => void
  /** 덧붙임 칸이면 원래 글자 — 입력칸 앞에 회색 고정 글자로 보인다 (팀장님 2026-11-30). */
  prefix?: () => string | null
}

export function useImeTyping(box: RefObject<HTMLDivElement | null>, handlers: ImeTypingHandlers) {
  const latest = useRef(handlers)
  useEffect(() => {
    latest.current = handlers
  })
  /** 조합 입력 중이면 true — 시트 단축키(Ctrl+Z·Delete 등)가 끼어들지 않게. */
  const active = useRef(false)

  useEffect(() => {
    const root = box.current
    if (!root) return
    let el: HTMLInputElement | null = null
    let savedStyle = ''
    let label: HTMLSpanElement | null = null
    /** 한글 조합 중 Enter·Tab 을 눌렀을 때 — compositionend 직후 확정하고 바로 칸을 옮긴다 (팀장님 2026-12-08). */
    let pendingMove: 'down' | 'up' | 'tab' | 'shiftTab' | null = null
    /**
     * 조합 중 Tab·Enter 로 확정+이동을 우리가 한 뒤, 브라우저가 같은 키를 조합 없이 한 번 더 보내는 때가 있다
     * (Windows Chrome 한글 입력기 — 키 순서가 그때그때 다름). 그 두 번째 키를 시트가 받으면 한 칸 더 간다 —
     * 'Tab 을 누르면 두 칸 옆으로' (팀장님 2026-12-09). 우리가 옮긴 직후 잠깐 동안 온 진짜 같은 키 하나는 버린다.
     */
    let swallow: { key: 'Tab' | 'Enter' | 'ArrowUp' | 'ArrowDown'; until: number } | null = null

    const moveAfterCommit = (input: HTMLInputElement, dir: 'down' | 'up' | 'tab' | 'shiftTab') => {
      const key = dir === 'up' ? 'ArrowUp' : dir === 'down' ? 'ArrowDown' : 'Tab'
      const keyCode = dir === 'up' ? 38 : dir === 'down' ? 40 : 9
      const shiftKey = dir === 'shiftTab'
      // ReactGrid 가 숨은 입력칸의 keydown 을 받아 바로 다음(아래·위·옆) 칸으로 포커스를 옮긴다.
      queueMicrotask(() => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, keyCode, which: keyCode, shiftKey, bubbles: true, cancelable: true }))
      })
    }

    const isHidden = (t: EventTarget | null): t is HTMLInputElement =>
      t instanceof HTMLInputElement && t.classList.contains('rg-hidden-element')

    const show = (input: HTMLInputElement): boolean => {
      const focus = root.querySelector('.rg-cell-focus')
      if (!focus) return false
      const r = focus.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) return false
      savedStyle = input.getAttribute('style') ?? ''
      const height = Math.max(r.height, 22)
      // 덧붙임 칸: 원래 글자를 왼쪽에 회색으로 두고 입력칸은 그 오른쪽부터.
      const head = latest.current.prefix?.() ?? null
      let shift = 0
      if (head) {
        label = document.createElement('span')
        label.textContent = head
        label.style.cssText = [
          'position:fixed',
          `left:${String(r.left)}px`,
          `top:${String(r.top)}px`,
          `height:${String(height)}px`,
          `line-height:${String(height)}px`,
          `max-width:${String(Math.max(r.width * 0.6, 60))}px`,
          'overflow:hidden',
          'text-overflow:ellipsis',
          'white-space:nowrap',
          'z-index:1000',
          'background:#fff',
          'color:#8a929c',
          'border:2px solid #1a73e8',
          'border-right:none',
          'padding:0 4px 0 5px',
          'font-size:11px',
          'box-sizing:border-box',
          'pointer-events:none',
        ].join(';')
        document.body.appendChild(label)
        shift = label.getBoundingClientRect().width
      }
      input.style.cssText = [
        savedStyle,
        'position:fixed',
        `left:${String(r.left + shift)}px`,
        `top:${String(r.top)}px`,
        `width:${String(Math.max(r.width - shift, head ? 100 : 140))}px`,
        `height:${String(height)}px`,
        'opacity:1',
        'z-index:1000',
        'background:#fff',
        `color:${head ? '#1a73e8' : '#1f2328'}`,
        'border:2px solid #1a73e8',
        head ? 'border-left:none' : '',
        'padding:0 4px',
        'margin:0',
        'font-size:11px',
        'box-sizing:border-box',
        'outline:none',
        'pointer-events:auto',
        'clip:auto',
        'clip-path:none',
      ].join(';')
      return true
    }

    let person = false
    const onInput = () => {
      if (el && person) latest.current.personText?.(el.value, el)
    }

    const finish = (commit: boolean, by?: 'tab' | 'enter', chosen?: { name: string; id: string }) => {
      if (!el) return
      const input = el
      const picked = chosen ?? (person && commit && by ? latest.current.personPick?.(input.value, by) : null)
      const text = picked?.name ?? input.value
      if (person) {
        input.removeEventListener('input', onInput)
        latest.current.personText?.('', null)
        person = false
      }
      el = null
      pendingMove = null
      active.current = false
      label?.remove()
      label = null
      input.setAttribute('style', savedStyle)
      input.value = ''
      if (commit && text.trim() !== '') latest.current.commit(text, picked?.id)
    }

    const onStart = (e: CompositionEvent) => {
      if (el || !isHidden(e.target)) return
      if (!latest.current.canStart()) return
      if (!show(e.target)) {
        label?.remove()
        label = null
        return
      }
      el = e.target
      pendingMove = null
      active.current = true
      person = latest.current.person?.() ?? false
      if (person) {
        el.addEventListener('input', onInput)
        onInput()
      }
    }
    // 조합이 끝나도 ReactGrid 가 편집을 시작하지 않게 — 계속 이 칸에서 친다.
    // 조합 중에 Enter·Tab 을 눌렀다면 조합이 끝나는 즉시 확정하고 아래·옆 칸으로 옮긴다.
    const onEnd = (e: CompositionEvent) => {
      if (!el || e.target !== el) return
      e.stopPropagation()
      if (pendingMove) {
        const dir = pendingMove
        const input = el
        pendingMove = null
        swallow = { key: dir === 'tab' || dir === 'shiftTab' ? 'Tab' : 'Enter', until: performance.now() + 400 }
        queueMicrotask(() => {
          if (el === input) finish(true, dir === 'down' || dir === 'up' ? 'enter' : 'tab')
          moveAfterCommit(input, dir)
        })
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (swallow && e.isTrusted && !e.isComposing && e.keyCode !== 229) {
        const s = swallow
        const same = e.key === s.key || e.code === s.key || (s.key === 'Enter' && e.code === 'NumpadEnter')
        if (same || performance.now() >= s.until) swallow = null
        if (same && performance.now() < s.until) {
          e.preventDefault()
          e.stopPropagation()
          return
        }
      }
      if (!el || e.target !== el) return
      const isEnter = e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter'
      const isTab = e.key === 'Tab' || e.code === 'Tab'
      if (e.isComposing || e.keyCode === 229) {
        // Windows Chrome 한글 조합 중 Enter/Tab: 조합 종료(compositionend) 직후 한 번에 확정 + 이동.
        if (isEnter) pendingMove = e.shiftKey ? 'up' : 'down'
        else if (isTab) pendingMove = e.shiftKey ? 'shiftTab' : 'tab'
        else if (person && (e.code === 'ArrowUp' || e.code === 'ArrowDown') && latest.current.personMove?.(e.code === 'ArrowDown' ? 1 : -1)) {
          e.preventDefault()
          swallow = { key: e.code, until: performance.now() + 400 }
        }
        e.stopPropagation()
        return
      }
      if (isEnter) {
        e.preventDefault()
        e.stopPropagation()
        const input = el
        const dir = e.shiftKey ? 'up' : 'down'
        finish(true, 'enter')
        moveAfterCommit(input, dir)
        return
      }
      if (person && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && latest.current.personMove?.(e.key === 'ArrowDown' ? 1 : -1)) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        finish(false)
        return
      }
      if (e.key === 'Tab' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        // 확정하고 시트가 평소처럼 옆·아래 칸으로 옮기게 둔다.
        finish(true, isTab ? 'tab' : undefined)
        return
      }
      // 그 밖의 키(글자·지우기·←→)는 이 입력칸의 것 — 시트로 보내지 않는다.
      e.stopPropagation()
    }
    const onBlur = (e: FocusEvent) => {
      if (el && e.target === el) finish(true)
    }
    const onDown = (e: PointerEvent) => {
      if (el && e.target !== el && !(e.target instanceof Element && e.target.closest('[data-person-list]'))) finish(true)
    }

    latest.current.bindPick?.((name, id) => finish(true, undefined, { name, id }))
    root.addEventListener('compositionstart', onStart, true)
    root.addEventListener('compositionend', onEnd, true)
    root.addEventListener('keydown', onKey, true)
    root.addEventListener('focusout', onBlur, true)
    window.addEventListener('pointerdown', onDown, true)
    return () => {
      finish(false)
      root.removeEventListener('compositionstart', onStart, true)
      root.removeEventListener('compositionend', onEnd, true)
      root.removeEventListener('keydown', onKey, true)
      root.removeEventListener('focusout', onBlur, true)
      window.removeEventListener('pointerdown', onDown, true)
    }
  }, [box])

  return active
}
