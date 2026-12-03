/**
 * 순간이동 버튼 (팀장님 2026-12-03) — 업무 시트 위에 떠 있는 둥근 버튼.
 *
 *   * 처음 자리는 시트 왼쪽 아래. 끌어서 시트 안 아무 데나 옮길 수 있고, 옮긴 자리는 이 브라우저에 기억한다.
 *   * 누르면(끌지 않고) 커서 오른쪽에 별도관리 프로젝트 목록이 뜬다 — 고르면 그 시작 행이 화면 위에서 30% 쯤
 *     (맨 위가 아니라 위쪽 70% 지점)에 오도록 시트를 굴린다. 굴리기는 부르는 쪽(PmSheet)이 한다.
 *   * 아이콘(팀장님 스케치 2026-12-03): 땅을 박차고 슝 날아가는 모양 — 한 점에서 터지는 폭발(색 채움)에서 꼬리가 솟아
 *     오른쪽으로 휘어 나가고, 꼬리는 처음엔 굵다가 끝으로 갈수록 얇아져 화살촉으로 끝난다.
 */
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import css from './PmSheet.module.css'

const POS_KEY = 'neotms.pmsheet.portalPos'
const SIZE = 40
const MARGIN = 14

export interface PortalTarget {
  id: string
  name: string
  color: string
  /** 필터 등으로 지금 시트에 안 보이는 묶음. */
  hidden: boolean
}

/** 아이콘 — 한 점 폭발 + 아주 굵다가 빠르게 얇아지는 휜 화살표. 단색(currentColor), 모두 채움. */
export function PortalIcon({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden>
      <g transform="translate(1.0 -0.3)">
        {/* 땅을 박차는 한 점의 폭발 — 바닥 위 한 점에서 위·옆으로 굵고 뾰족한 가시 여섯 */}
        <path d="M12.10 21.00 L15.27 20.32 L11.57 19.60 L14.88 16.21 L10.29 17.73 L11.40 12.23 L7.73 16.71 L4.10 10.54 L5.10 17.44 L0.91 15.47 L3.59 19.22 L-0.01 19.81 L2.90 21.00 Z" />
        {/* 바닥 */}
        <path d="M-0.4 21.4 H16.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
        {/* 솟구쳐 휘어 나가는 꼬리 — 밑동은 아주 굵고 끝으로 갈수록 빠르게 얇아진다 */}
        <path d="M5.2 21.0 C5.4 10.4 9.8 4.3 14.6 4.2 C16.6 4.2 18.3 5.2 19.6 6.6 L19.0 7.2 C17.9 6.4 16.5 6.0 14.9 6.1 C11.8 6.3 10.0 11 9.8 21.0 Z" />
        <path d="M17.75 8.05 L20.45 5.35 L21.1 8.7 Z" stroke="currentColor" strokeWidth="0.8" strokeLinejoin="round" />
      </g>
    </svg>
  )
}

function loadPos(): { left: number; bottom: number } {
  try {
    const v = JSON.parse(localStorage.getItem(POS_KEY) ?? 'null') as { left?: unknown; bottom?: unknown } | null
    if (v && typeof v.left === 'number' && typeof v.bottom === 'number') return { left: v.left, bottom: v.bottom }
  } catch {
    /* 기억이 깨졌으면 처음 자리 */
  }
  return { left: MARGIN, bottom: MARGIN }
}

export function PortalJump(props: { targets: readonly PortalTarget[]; onJump: (id: string) => void }) {
  const [pos, setPos] = useState(loadPos)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const drag = useRef<{ sx: number; sy: number; left: number; bottom: number; moved: boolean } | null>(null)
  const menuBox = useRef<HTMLDivElement>(null)

  /** 시트 상자 안에 머물게. */
  const clamp = (p: { left: number; bottom: number }) => {
    const box = btn.current?.offsetParent as HTMLElement | null
    if (!box) return p
    return {
      left: Math.min(Math.max(4, p.left), Math.max(4, box.clientWidth - SIZE - 4)),
      bottom: Math.min(Math.max(4, p.bottom), Math.max(4, box.clientHeight - SIZE - 4)),
    }
  }

  const onDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { sx: e.clientX, sy: e.clientY, left: pos.left, bottom: pos.bottom, moved: false }
  }
  const onMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.sx
    const dy = e.clientY - d.sy
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    d.moved = true
    setMenu(null)
    setPos(clamp({ left: d.left + dx, bottom: d.bottom - dy }))
  }
  const onUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.moved) {
      const p = clamp({ left: d.left + e.clientX - d.sx, bottom: d.bottom - (e.clientY - d.sy) })
      setPos(p)
      try {
        localStorage.setItem(POS_KEY, JSON.stringify(p))
      } catch {
        /* 기억 못 해도 지금 자리는 유지 */
      }
      return
    }
    // 끌지 않고 눌렀다 → 누른 커서 바로 오른쪽에 목록 (팀장님 2026-12-03). 화면 밖으로 넘치면 그린 뒤 안으로 당긴다.
    setMenu((m) => (m ? null : { x: e.clientX + 12, y: e.clientY - 8 }))
  }

  // 목록 실제 크기를 재서 오른쪽·아래가 화면을 넘으면 안으로 (위치는 커서 기준 그대로 두고 넘친 만큼만).
  useLayoutEffect(() => {
    const el = menuBox.current
    if (!menu || !el) return
    const r = el.getBoundingClientRect()
    const x = Math.max(4, Math.min(menu.x, window.innerWidth - r.width - 8))
    const y = Math.max(4, Math.min(menu.y, window.innerHeight - r.height - 8))
    if (x !== menu.x || y !== menu.y) setMenu({ x, y })
  }, [menu])

  useEffect(() => {
    if (!menu) return
    const onDocDown = (ev: MouseEvent) => {
      const t = ev.target as Node
      if (menuBox.current?.contains(t) || btn.current?.contains(t)) return
      setMenu(null)
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setMenu(null)
    }
    window.addEventListener('mousedown', onDocDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDocDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu])

  return (
    <>
      <button
        ref={btn}
        type="button"
        className={css.portalBtn}
        style={{ left: pos.left, bottom: pos.bottom }}
        title="별도관리 프로젝트로 순간이동 (끌어서 옮길 수 있습니다)"
        aria-label="별도관리 프로젝트로 순간이동"
        aria-expanded={!!menu}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => (drag.current = null)}
      >
        <PortalIcon />
      </button>
      {menu ? createPortal(
        <div ref={menuBox} className={css.portalMenu} style={{ left: menu.x, top: menu.y }} role="menu">
          <div className={css.portalHead}>별도관리 프로젝트로 이동 (PRCODE · 업체명 · 업체 담당)</div>
          {props.targets.length === 0 ? (
            <div className={css.portalEmpty}>이 시트에 별도관리 프로젝트가 없습니다.</div>
          ) : (
            props.targets.map((t) => (
              <button
                key={t.id}
                type="button"
                role="menuitem"
                className={css.portalItem}
                onClick={() => {
                  setMenu(null)
                  props.onJump(t.id)
                }}
                title={t.hidden ? '필터에 가려져 있습니다 — 누르면 필터를 풀고 이동합니다' : undefined}
              >
                <span className={css.portalDot} style={{ background: t.color }} />
                <span className={css.portalName} title={t.name}>{t.name}</span>
                {t.hidden ? <span className={css.portalHidden}>가려짐</span> : null}
              </button>
            ))
          )}
        </div>,
        // 몸(body)에 바로 — 시트 상자의 배율·변형 안에 있으면 '커서 오른쪽' 자리가 어긋난다.
        document.body,
      ) : null}
    </>
  )
}
