/**
 * 시트의 드롭다운 칸을 한 번 눌러 여는 목록 (팀장님 2026-12-24 — 더블클릭해야 열리던 칸을 모두).
 * 화면마다 상태를 두지 않게 body 에 한 번만 띄우는 작은 메뉴. 바깥을 누르거나 Esc·스크롤이면 닫힌다.
 */
import { createRoot, type Root } from 'react-dom/client'
import { fitInView } from './fitInView'
import css from '../../features/pmsheet/PmSheet.module.css'

let close: (() => void) | null = null

export function openChoiceMenu(x: number, y: number, choices: readonly string[], value: string, pick: (text: string) => void): void {
  close?.()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root: Root = createRoot(host)
  const done = () => {
    if (close !== done) return
    close = null
    window.removeEventListener('pointerdown', outside, true)
    window.removeEventListener('keydown', esc, true)
    window.removeEventListener('wheel', outside, true)
    // 고르기 클릭 처리 중에 지우지 않게 한 박자 뒤에.
    window.setTimeout(() => {
      root.unmount()
      host.remove()
    }, 0)
  }
  const outside = (e: Event) => {
    if (!host.contains(e.target as Node)) done()
  }
  const esc = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      done()
    }
  }
  close = done
  window.addEventListener('pointerdown', outside, true)
  window.addEventListener('keydown', esc, true)
  window.addEventListener('wheel', outside, true)
  const height = Math.min(260, (choices.length + 1) * 32 + 16)
  const choose = (text: string) => {
    done()
    if (text !== value) pick(text)
  }
  root.render(
    <div
      ref={fitInView}
      className={css.ctxMenu}
      style={{ left: Math.min(x, window.innerWidth - 220), top: Math.max(4, Math.min(y, window.innerHeight - height)), maxHeight: 260, overflow: 'auto', zIndex: 4000 }}
      role="listbox"
    >
      <button type="button" role="option" aria-selected={value === ''} style={{ color: '#6b7280' }} onClick={() => choose('')}>
        (비우기)
      </button>
      {choices.map((c) => (
        <button key={c} type="button" role="option" aria-selected={c === value} style={c === value ? { fontWeight: 700 } : undefined} onClick={() => choose(c)}>
          {c}
        </button>
      ))}
    </div>,
  )
}
