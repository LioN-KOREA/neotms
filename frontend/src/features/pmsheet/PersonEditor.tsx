/**
 * 번역가·감수자 칸의 입력기 (팀장님 2026-11-26).
 *
 * PO 창의 번역가 칸과 같은 방식 — 치는 대로 후보 목록, 맨 위 후보는 회색 글자로 미리 보이고 Tab 으로 완성.
 * 다른 점: 목록에 없는 이름도 그대로 적을 수 있고(Enter·칸 밖 누르기), 입력은 더블클릭으로 켠다.
 * 아직 아무것도 고치지 않았을 때는 '추천 번역가'(같은 업체·같은 언어쌍) 를 보여 준다.
 */
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { PersonList } from './PersonList'
import { usePersonOptions } from './personSearch'
import css from './PmSheet.module.css'

export function PersonEditor(props: {
  initial: string
  /** 추천 번역가를 찾을 작업 (빈 줄이면 없음). */
  jobId: string | null
  which: 'tr' | 'rv'
  /** 글자를 쳐서 연 것 — 처음부터 그 글자로 찾는다. */
  typed?: boolean
  onCommit: (name: string, id: string | null) => void
  onCancel: () => void
}) {
  const [text, setText] = useState(props.initial)
  const [active, setActive] = useState(-1)
  const input = useRef<HTMLInputElement>(null)
  const [box, setBox] = useState<{ left: number; top: number; width: number; above: number } | null>(null)
  const done = useRef(false)

  const edited = !!props.typed || text !== props.initial
  const { typed, options, ghost, showRecommended, loading } = usePersonOptions(text, edited, props.jobId)
  const top = options[0]

  useLayoutEffect(() => {
    const el = input.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
    const r = el.getBoundingClientRect()
    setBox({ left: r.left, top: r.bottom + 1, width: r.width, above: r.top })
  }, [])

  const commit = (name: string, id: string | null) => {
    if (done.current) return
    done.current = true
    props.onCommit(name, id)
  }
  /** 적은 글자 그대로 — 목록에 정확히 같은 이름이 하나 있으면 그 번역가로. */
  const commitTyped = () => {
    const same = options.filter((o) => o.title.trim().toLowerCase() === typed.toLowerCase())
    commit(typed, same.length === 1 ? same[0]!.id : null)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      done.current = true
      props.onCancel()
      return
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      const pick = active >= 0 ? options[active] : ghost ? top : undefined
      if (pick) commit(pick.title, pick.id)
      else commitTyped()
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const pick = active >= 0 ? options[active] : undefined
      if (pick) commit(pick.title, pick.id)
      else commitTyped()
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(-1, Math.min(options.length - 1, a + (e.key === 'ArrowDown' ? 1 : -1))))
    }
  }

  return (
    <div className={css.personWrap}>
      <input
        ref={input}
        className={css.cellInput}
        value={text}
        autoComplete="off"
        onChange={(e) => {
          setText(e.target.value)
          setActive(-1)
        }}
        onKeyDown={onKeyDown}
        onBlur={() => commitTyped()}
        onPointerDown={(e) => e.stopPropagation()}
        onCopy={(e) => e.stopPropagation()}
        onCut={(e) => e.stopPropagation()}
        onPaste={(e) => e.stopPropagation()}
      />
      {ghost ? (
        <div className={css.personGhost} aria-hidden="true">
          <span style={{ color: 'transparent' }}>{text}</span>
          <span>{ghost}</span>
          <span className={css.personTab}>Tab</span>
        </div>
      ) : null}
      {box ? (
        <PersonList
          at={box}
          which={props.which}
          options={options}
          active={active}
          showRecommended={showRecommended}
          loading={loading}
          onHover={setActive}
          onPick={(o) => commit(o.title, o.id)}
        />
      ) : null}
    </div>
  )
}
