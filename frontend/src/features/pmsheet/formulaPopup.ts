/**
 * 수식 입력칸 아래의 안내 — 함수 이름 목록(↑↓ 고르기, Tab·Enter 넣기, Esc 닫기)과 인자 안내 (팀장님 2026-12-29).
 * refPicker 가 방향키를 처리하기 **전에** 붙여야 한다 (목록이 떠 있으면 ↑↓ 는 목록이 먼저 쓴다).
 */
import { FORMULA_FUNCTIONS, callAt, suggestAt } from '@/shared/formulaHelp'

const BOX = 'position:fixed;z-index:2000;background:#fff;color:#1f2328;border:1px solid #c6cbd2;border-radius:6px;box-shadow:0 4px 14px rgba(0,0,0,.18);font-size:12.5px;white-space:nowrap;'

const el = (tag: string, style: string, text = '') => {
  const node = document.createElement(tag)
  node.style.cssText = style
  node.textContent = text
  return node
}

export function attachFormulaPopup(input: HTMLInputElement, setValue: (value: string, caret: number) => void): void {
  let box: HTMLElement | null = null
  let timer = 0
  let list: { from: number; names: string[] } | null = null
  let index = 0
  /** Esc 로 닫은 글 — 더 칠 때까지 다시 띄우지 않는다. */
  let dismissed = ''

  const close = () => {
    box?.remove()
    box = null
    list = null
    window.clearInterval(timer)
    timer = 0
  }
  const place = () => {
    if (!box) return
    if (!input.isConnected || document.activeElement !== input) return close()
    const r = input.getBoundingClientRect()
    const h = box.offsetHeight
    box.style.left = `${String(Math.max(4, Math.min(r.left, window.innerWidth - box.offsetWidth - 4)))}px`
    box.style.top = `${String(r.bottom + h + 4 > window.innerHeight ? r.top - h - 3 : r.bottom + 3)}px`
  }
  const accept = (name: string) => {
    if (!list) return
    const caret = input.selectionStart ?? input.value.length
    const none = FORMULA_FUNCTIONS[name]!.args.length === 0
    const open = input.value.slice(caret).startsWith('(') ? name : `${name}(${none ? ')' : ''}`
    setValue(input.value.slice(0, list.from) + open + input.value.slice(caret), list.from + open.length)
  }
  const signature = (name: string, arg: number) => {
    const { args } = FORMULA_FUNCTIONS[name]!
    const line = el('div', 'padding:4px 10px;', `${name}(`)
    const many = args[args.length - 1]?.includes('…')
    const now = many ? Math.min(arg, args.length - 1) : arg
    args.forEach((a, i) => {
      if (i > 0) line.append(', ')
      line.append(el('span', i === now ? 'font-weight:700;color:#1a73e8;' : '', a))
    })
    line.append(')')
    return line
  }
  const draw = () => {
    const caret = input.selectionStart ?? input.value.length
    if (document.activeElement !== input || !input.value.startsWith('=') || input.value === dismissed) return close()
    const found = suggestAt(input.value, caret)
    const call = found ? null : callAt(input.value, caret)
    if (!found && !call) return close()
    if (found?.names.join() !== list?.names.join()) index = 0
    list = found
    box?.remove()
    box = el('div', BOX + (found ? 'max-height:240px;overflow:auto;padding:3px;' : 'pointer-events:none;'))
    if (found) {
      found.names.forEach((name, i) => {
        const row = el('div', `display:flex;gap:12px;justify-content:space-between;padding:3px 8px;border-radius:4px;cursor:pointer;${i === index ? 'background:#e8f0fe;' : ''}`)
        row.append(el('b', '', name), el('span', 'color:#6b7280;', FORMULA_FUNCTIONS[name]!.help))
        row.addEventListener('pointerdown', (e) => {
          e.preventDefault()
          e.stopPropagation()
        })
        row.addEventListener('mousedown', (e) => {
          e.preventDefault()
          e.stopPropagation()
          accept(name)
        })
        box!.append(row)
      })
    } else box.append(signature(call!.name, call!.arg))
    document.body.append(box)
    box.children[index]?.scrollIntoView({ block: 'nearest' })
    place()
    if (!timer) timer = window.setInterval(place, 150)
  }

  input.addEventListener('keydown', (e) => {
    if (!list || !box || e.isComposing) return
    const size = list.names.length
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      index = (index + (e.key === 'ArrowDown' ? 1 : size - 1)) % size
      draw()
    } else if ((e.key === 'Tab' || e.key === 'Enter') && !e.shiftKey) accept(list.names[index]!)
    else if (e.key === 'Escape') {
      dismissed = input.value
      close()
    } else return
    e.preventDefault()
    e.stopImmediatePropagation()
  })
  input.addEventListener('input', draw)
  input.addEventListener('focus', draw)
  input.addEventListener('click', draw)
  input.addEventListener('keyup', (e) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) draw()
  })
  input.addEventListener('blur', close)
  draw()
}
