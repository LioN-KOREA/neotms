/**
 * 수식을 치는 동안 가리키는 칸을 색으로 표시 (팀장님 2026-12-24 — 구글 스프레드시트 방식).
 * 앱에 한 번 걸면 '=' 로 시작하는 모든 입력칸(시트 칸·수식 입력줄·등록창 시트)에 적용된다:
 *   - 가리킨 범위마다 색 점선 네모와 옅은 바탕
 *   - 수식 속 주소 글자도 같은 색 (입력칸 위에 같은 모양의 글을 겹쳐 그린다)
 * 칸 주소는 `data-addr`·`data-a1`(ReactGrid 시트) 또는 `data-fx-pos`·`data-sub-pos`(HTML 표 시트)에서 읽는다.
 */
import { formulaRefs, inRect, refRect } from './sheetRefPick'

const COLORS = ['#F7981D', '#7E3794', '#11A9CC', '#EE5D9C', '#38761D', '#1155CC', '#CC0000']
const CELLS = '[data-addr],[data-a1],[data-fx-pos],[data-sub-pos]'

type Field = HTMLInputElement | HTMLTextAreaElement

const letters = (col: number): string => (col <= 0 ? '' : letters(Math.floor((col - 1) / 26)) + String.fromCharCode(65 + ((col - 1) % 26)))

function a1Of(el: HTMLElement): string {
  if (el.dataset.a1) return el.dataset.a1
  if (el.dataset.addr) return el.dataset.addr
  const m = /^(\d+):(\d+)$/.exec(el.dataset.fxPos ?? el.dataset.subPos ?? '')
  return m ? `${letters(Number(m[2]) + 1)}${String(Number(m[1]) + 1)}` : ''
}

/** 시트 상자 — 등록창 시트(data-fx-sheet) 또는 ReactGrid 시트. */
const SHEETS = '[data-fx-sheet],.reactgrid'

/** 입력칸이 든 시트 상자. 수식 입력줄처럼 시트 밖이면, 위로 올라가며 처음 만나는 상자 안의 시트. */
function sheetOf(field: HTMLElement): HTMLElement | null {
  const own = field.closest<HTMLElement>(SHEETS)
  if (own) return own
  for (let el = field.parentElement; el && el !== document.body; el = el.parentElement) {
    const found = el.querySelector<HTMLElement>(SHEETS)
    if (found) return found
  }
  return null
}

/** 표시를 그릴 수 있는 네모 — 시트 상자를, 스크롤로 잘라 내는 바깥 상자들과 겹친 부분만. */
function visibleRect(el: HTMLElement) {
  const own = el.getBoundingClientRect()
  let { left, top, right, bottom } = own
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p)
    if (s.overflowX === 'visible' && s.overflowY === 'visible') continue
    const c = p.getBoundingClientRect()
    left = Math.max(left, c.left)
    top = Math.max(top, c.top)
    right = Math.min(right, c.right)
    bottom = Math.min(bottom, c.bottom)
  }
  return { left, top, right, bottom }
}

export function installRefHighlight(): () => void {
  let field: Field | null = null
  let timer = 0
  let layer: HTMLDivElement | null = null
  let saved: { color: string; caret: string } | null = null

  const clear = () => {
    window.clearInterval(timer)
    timer = 0
    layer?.remove()
    layer = null
    if (field && saved) {
      field.style.color = saved.color
      field.style.caretColor = saved.caret
    }
    saved = null
  }

  const box = (style: Partial<CSSStyleDeclaration>) => {
    const d = document.createElement('div')
    Object.assign(d.style, { position: 'fixed', pointerEvents: 'none', boxSizing: 'border-box', zIndex: '5000' }, style)
    return d
  }

  const paint = () => {
    if (!field || !field.isConnected || document.activeElement !== field) return clear()
    const refs = formulaRefs(field.value)
    if (refs.length === 0) {
      layer?.replaceChildren()
      if (saved) {
        field.style.color = saved.color
        field.style.caretColor = saved.caret
        saved = null
      }
      return
    }
    if (!layer) {
      layer = document.createElement('div')
      layer.setAttribute('aria-hidden', 'true')
      document.body.appendChild(layer)
    }
    const colorOf = new Map<string, string>()
    for (const r of refs) {
      const key = r.text.replace(/\$/g, '').toUpperCase()
      if (!colorOf.has(key)) colorOf.set(key, COLORS[colorOf.size % COLORS.length]!)
    }
    const nodes: HTMLElement[] = []
    const sheet = sheetOf(field)
    if (sheet) {
      const clip = visibleRect(sheet)
      const cells = [...sheet.querySelectorAll<HTMLElement>(CELLS)]
      for (const [key, color] of colorOf) {
        const rect = refRect(key)
        let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity
        for (const el of cells) {
          const hit = rect ? inRect(a1Of(el), rect) : el.dataset.addr?.toUpperCase() === key
          if (!hit) continue
          const c = (el.closest<HTMLElement>('.rg-cell') ?? el).getBoundingClientRect()
          l = Math.min(l, c.left)
          t = Math.min(t, c.top)
          r = Math.max(r, c.right)
          b = Math.max(b, c.bottom)
        }
        l = Math.max(l, clip.left)
        t = Math.max(t, clip.top)
        r = Math.min(r, clip.right)
        b = Math.min(b, clip.bottom)
        if (r > l && b > t) nodes.push(box({ left: `${l}px`, top: `${t}px`, width: `${r - l}px`, height: `${b - t}px`, border: `2px dashed ${color}`, background: `${color}1F` }))
      }
    }
    // 수식 속 주소 글자에 같은 색.
    const cs = getComputedStyle(field)
    if (!saved) {
      saved = { color: field.style.color, caret: field.style.caretColor }
      const ink = cs.color
      field.style.caretColor = ink
      field.dataset.ink = ink
      field.style.color = 'transparent'
    }
    const at = field.getBoundingClientRect()
    const mirror = box({
      left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px`,
      padding: cs.padding, borderStyle: 'solid', borderColor: 'transparent', borderWidth: cs.borderWidth,
      font: cs.font, letterSpacing: cs.letterSpacing, lineHeight: cs.lineHeight, color: field.dataset.ink ?? '#000',
      overflow: 'hidden', whiteSpace: field instanceof HTMLTextAreaElement ? 'pre-wrap' : 'pre',
      display: field instanceof HTMLTextAreaElement ? 'block' : 'flex', alignItems: 'center',
    })
    const line = document.createElement('div')
    Object.assign(line.style, { width: '100%', textAlign: cs.textAlign, transform: `translateX(${-field.scrollLeft}px)` })
    const value = field.value
    let pos = 0
    for (const ref of refs) {
      line.append(value.slice(pos, ref.start))
      const span = document.createElement('span')
      span.textContent = ref.text
      span.style.color = colorOf.get(ref.text.replace(/\$/g, '').toUpperCase())!
      line.append(span)
      pos = ref.end
    }
    line.append(value.slice(pos))
    mirror.append(line)
    nodes.push(mirror)
    layer.replaceChildren(...nodes)
  }

  const watch = (e: Event) => {
    const t = e.target
    if (!(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement)) return
    if (t !== field) {
      clear()
      field = t
    }
    if (!t.value.startsWith('=')) return clear()
    paint()
    // 끌어 넣기·스크롤·다시 그리기를 따라간다.
    if (!timer) timer = window.setInterval(paint, 80)
  }
  const gone = (e: Event) => {
    if (e.target === field) clear()
  }
  document.addEventListener('input', watch, true)
  document.addEventListener('focusin', watch, true)
  document.addEventListener('focusout', gone, true)
  return () => {
    clear()
    document.removeEventListener('input', watch, true)
    document.removeEventListener('focusin', watch, true)
    document.removeEventListener('focusout', gone, true)
  }
}
