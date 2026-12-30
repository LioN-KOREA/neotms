/**
 * 번역가·감수자 칸에서 바로 한글을 칠 때의 후보 목록 + 회색 자동완성 (팀장님 2026-12-23).
 * 글은 imeTyping 의 입력칸에 그대로 치고, 여기서는 그 아래에 목록을, 그 위에 회색 글자만 겹쳐 그린다.
 */
import { useEffect, useState, type MutableRefObject } from 'react'
import { createPortal } from 'react-dom'
import { PersonList } from './PersonList'
import { usePersonOptions } from './personSearch'
import css from './PmSheet.module.css'

export interface TypingControl {
  /** ↑↓ — 목록이 비어 있으면 false (시트가 평소처럼 칸을 옮긴다). */
  move: (delta: number) => boolean
  /** Tab 은 고른 후보 → 회색 완성, Enter 는 고른 후보만. */
  pick: (text: string, by: 'tab' | 'enter') => { name: string; id: string } | null
}

export interface TypingAt {
  text: string
  rect: { left: number; top: number; bottom: number; width: number; height: number }
  font: string
  jobId: string | null
  which: 'tr' | 'rv'
}

export function PersonTyping(props: { at: TypingAt; controlRef: MutableRefObject<TypingControl | null>; onPick: (name: string, id: string) => void }) {
  const { at, controlRef } = props
  const [active, setActive] = useState(-1)
  const [seen, setSeen] = useState(at.text)
  if (seen !== at.text) {
    setSeen(at.text)
    setActive(-1)
  }
  const { options, ghost, showRecommended, loading } = usePersonOptions(at.text, true, at.jobId)

  useEffect(() => {
    controlRef.current = {
      move: (delta) => {
        if (options.length === 0) return false
        setActive((a) => Math.max(-1, Math.min(options.length - 1, a + delta)))
        return true
      },
      pick: (text, by) => {
        const top = options[0]
        const o =
          active >= 0 ? options[active] : by === 'tab' && text.trim() && top?.title.toLowerCase().startsWith(text.toLowerCase()) ? top : undefined
        return o ? { name: o.title, id: o.id } : null
      },
    }
    return () => {
      controlRef.current = null
    }
  })

  return (
    <>
      {ghost
        ? createPortal(
            <div
              aria-hidden="true"
              className={css.personTypingGhost}
              style={{ left: at.rect.left + 6, top: at.rect.top, height: at.rect.height, font: at.font }}
            >
              <span style={{ color: 'transparent' }}>{at.text}</span>
              <span>{ghost}</span>
              <span className={css.personTab}>Tab</span>
            </div>,
            document.body,
          )
        : null}
      <PersonList
        at={{ left: at.rect.left, top: at.rect.bottom + 1, width: at.rect.width, above: at.rect.top }}
        which={at.which}
        options={options}
        active={active}
        showRecommended={showRecommended}
        loading={loading}
        onHover={setActive}
        onPick={(o) => props.onPick(o.title, o.id)}
      />
    </>
  )
}

/** 열고 닫기는 `showRef.current(...)` 로 — 상태를 여기 둔다. */
export function PersonTypingHost(props: {
  showRef: MutableRefObject<((at: TypingAt | null) => void) | null>
  controlRef: MutableRefObject<TypingControl | null>
  onPick: (name: string, id: string) => void
}) {
  const { showRef } = props
  const [at, setAt] = useState<TypingAt | null>(null)
  useEffect(() => {
    showRef.current = setAt
    return () => {
      showRef.current = null
    }
  }, [showRef])
  return at ? <PersonTyping at={at} controlRef={props.controlRef} onPick={props.onPick} /> : null
}
