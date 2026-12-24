/**
 * 같은 시트를 보는 다른 사람이 고른 칸을 색 테두리와 이름표로 (팀장님 2026-12-24 — 구글 스프레드시트 방식).
 * `<CopyMarquee />` 처럼 ReactGrid 를 감싼 상자 안에 넣는다. 칸에는 `data-pos="행|열"`(SheetCell.pos)이 있어야 한다.
 * 내 고른 칸을 알리면서 남의 칸을 받는다 — 함께 보는 사람이 있으면 3초, 혼자면 8초마다. 창이 숨었거나 5분 넘게 손대지 않으면 쉰다.
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { neotmsApi } from '@/apis/neotms.client'

interface Other {
  id: string
  name: string
  cell: string
}
interface Mark extends Other {
  host: HTMLElement
  top: string
  left: string
  width: string
  height: string
}

const COLORS = ['#1A73E8', '#D93025', '#188038', '#A142F4', '#E8710A', '#007B83', '#C2185B', '#795548']
const colorOf = (id: string) => COLORS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length]!
const IDLE_MS = 5 * 60_000

/** 내가 고른 칸 — 선택 테두리 가운데에 있는 칸의 data-pos. */
function myCell(root: HTMLElement): string | null {
  const focus = root.querySelector('.rg-cell-focus')?.getBoundingClientRect()
  if (!focus) return null
  const x = focus.left + Math.min(focus.width / 2, 20)
  const y = focus.top + focus.height / 2
  for (const el of root.querySelectorAll<HTMLElement>('[data-pos]')) {
    const r = (el.closest('.rg-cell') ?? el).getBoundingClientRect()
    if (x > r.left && x < r.right && y > r.top && y < r.bottom) return el.dataset.pos!
  }
  return null
}

export function SheetPresence({ sheet }: { sheet: string }) {
  const anchor = useRef<HTMLSpanElement>(null)
  const [others, setOthers] = useState<{ sheet: string; list: Other[] }>({ sheet, list: [] })
  const [marks, setMarks] = useState<Mark[]>([])

  useEffect(() => {
    const root = anchor.current?.parentElement
    if (!root) return
    let stopped = false
    let timer = 0
    let last: string | null = null
    let active = Date.now()
    const touch = () => (active = Date.now())
    const send = (cell: string | null) => neotmsApi<{ others: Other[] }>('/api/v0/presence', { method: 'POST', body: { sheet, cell } })
    const tick = async () => {
      window.clearTimeout(timer)
      let wait = 8000
      if (!document.hidden && Date.now() - active < IDLE_MS) {
        try {
          last = myCell(root) ?? last
          const res = await send(last)
          if (stopped) return
          setOthers({ sheet, list: res.others })
          if (res.others.length > 0) wait = 3000
        } catch {
          wait = 30_000 // 표시는 덤이다 — 실패해도 조용히.
        }
      }
      if (!stopped) timer = window.setTimeout(() => void tick(), wait)
    }
    const events = ['pointerdown', 'keydown', 'pointermove', 'wheel']
    for (const name of events) window.addEventListener(name, touch, { passive: true })
    const shown = () => {
      if (!document.hidden) void tick()
    }
    document.addEventListener('visibilitychange', shown)
    void tick()
    return () => {
      stopped = true
      window.clearTimeout(timer)
      for (const name of events) window.removeEventListener(name, touch)
      document.removeEventListener('visibilitychange', shown)
      if (last) void send(null).catch(() => undefined)
    }
  }, [sheet])

  // 칸 자리는 스크롤·열 폭·다시 그리기로 바뀐다 — 짧게 다시 잰다.
  useEffect(() => {
    const root = anchor.current?.parentElement
    const list = others.sheet === sheet ? others.list : []
    if (!root) return
    const place = () => {
      const next: Mark[] = []
      for (const o of list) {
        const el = root.querySelector<HTMLElement>(`[data-pos="${CSS.escape(o.cell)}"]`)?.closest<HTMLElement>('.rg-cell')
        if (el?.parentElement) next.push({ ...o, host: el.parentElement, top: el.style.top, left: el.style.left, width: el.style.width, height: el.style.height })
      }
      setMarks((was) => (was.length === next.length && was.every((m, i) => m.host === next[i]!.host && m.id === next[i]!.id && m.top === next[i]!.top && m.left === next[i]!.left && m.width === next[i]!.width && m.height === next[i]!.height) ? was : next))
    }
    place()
    const timer = window.setInterval(place, 250)
    return () => window.clearInterval(timer)
  }, [others, sheet])

  return (
    <>
      <span ref={anchor} hidden />
      {marks.map((m) =>
        m.host.isConnected
          ? createPortal(
              <div style={{ position: 'absolute', top: m.top, left: m.left, width: m.width, height: m.height, boxSizing: 'border-box', border: `2px solid ${colorOf(m.id)}`, pointerEvents: 'none', zIndex: 3 }}>
                <span style={{ position: 'absolute', right: -2, ...(parseFloat(m.top) < 16 ? { top: '100%' } : { bottom: '100%' }), background: colorOf(m.id), color: '#fff', fontSize: 11, lineHeight: '15px', padding: '0 5px', whiteSpace: 'nowrap', borderRadius: 2 }}>
                  {m.name}
                </span>
              </div>,
              m.host,
              `pr${m.id}`,
            )
          : null,
      )}
    </>
  )
}
