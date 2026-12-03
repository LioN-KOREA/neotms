/**
 * 업무 워크시트 종류 고르기 (팀장님 2026-12-03) — 시스템관리자 전용.
 *
 * 왼쪽 레일과 시트 사이에 얇은 손잡이(`›`)가 빼꼼 나와 있고, 누르면 시트 종류 목록이 펼쳐진다.
 * 하나를 고르면 그 시트로 옮기고 목록은 접힌다. 목록은 만든 시트만(shared/sheetKinds).
 */
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useProfile } from '@/apis/queries/neotms.query'
import { sheetKindAt, sheetKindsFor } from '@/shared/sheetKinds'
import css from './SheetKindSwitcher.module.css'

export function SheetKindSwitcher() {
  const { data: profile } = useProfile()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const kinds = sheetKindsFor(profile)
  const here = sheetKindAt(pathname)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={box} className={css.wrap}>
      <button
        type="button"
        className={`${css.handle} ${open ? css.handleOn : ''}`}
        title="업무 워크시트 종류 고르기"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? '‹' : '›'}
      </button>
      {open ? (
        <div className={css.panel} role="menu">
          <div className={css.head}>업무 워크시트</div>
          {kinds.map((k) => (
            <button
              key={k.kind}
              type="button"
              role="menuitem"
              className={`${css.item} ${here?.kind === k.kind ? css.itemOn : ''}`}
              onClick={() => {
                setOpen(false)
                if (here?.kind !== k.kind) void navigate(k.path)
              }}
            >
              {k.label}
            </button>
          ))}
          <div className={css.foot}>영업·경지부·IMC·MICE 시트는 만들어지면 여기에 나옵니다.</div>
        </div>
      ) : null}
    </div>
  )
}
