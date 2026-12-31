/**
 * 팀 칸 (팀장님 2026-12-10) — 사용자 관리의 [권한 변경]·[수정] 창.
 *
 * - 칠 때는 아래에 추천 말풍선을 띄우지 않는다. 가장 비슷한 팀이 친 글 뒤에 **회색**으로 보이고,
 *   **Tab** 을 누르면 그 팀으로 완성된다(그리고 다음 칸으로).
 * - ▾ 단추(또는 Alt+↓ / ↓)는 드롭다운 목록 — 같은 역할의 사람들이 쓰는 팀이 먼저, 그 아래
 *   '다른 역할에서 쓰는 팀'. 목록에 없는 새 팀은 그냥 쳐서 저장하면 된다.
 * - 여러 팀은 쉼표로 이어 적는다 — 'MICE 1팀, MICE 2팀' (국장, 팀장님 2026-12-31).
 *   추천·완성·목록 고르기는 모두 **마지막 쉼표 뒤** 조각에만 걸리고, 앞에 적은 팀은 건드리지 않는다.
 *   이미 적은 팀은 목록에서 표시된다(여러 개여도 전부).
 */
import { useRef, useState } from 'react'
import { bestTeam, completeTeam, splitTeams, typingTeam, type TeamLists } from './teamSuggest'
import ui from '@/shared/ui/ui.module.css'

export function TeamCombo(props: {
  id: string
  value: string
  onChange: (team: string) => void
  lists: TeamLists
  /** 같은 역할 묶음의 이름 (예: 'PM 역할의 팀'). */
  sameLabel: string
  placeholder?: string
  disabled?: boolean
}) {
  const { id, value, onChange, lists, disabled } = props
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  /** Tab 으로 완성한 팀 — 한글 조합 중에 Tab 을 누르면 조합 글자가 뒤늦게 들어와 덮어쓰므로 지킨다. */
  const accepted = useRef<string | null>(null)
  /** 지금 치고 있는 조각(마지막 쉼표 뒤) — 추천도 완성도 이것에만 건다. */
  const typed = typingTeam(value)
  /** 이미 칸에 적은 팀들 — 목록에서 표시할 것들. */
  const picked = new Set(splitTeams(value))
  const guess = open ? null : bestTeam(typed, lists)
  const rows = [...lists.sameRole, ...lists.others]

  const choose = (t: string) => {
    onChange(completeTeam(value, t))
    setOpen(false)
  }
  const openList = () => {
    const i = rows.indexOf(typed.trim())
    setActive(i >= 0 ? i : 0)
    setOpen(true)
  }

  const item = (t: string, i: number) => (
    <div
      key={`${i}-${t}`}
      role="option"
      aria-selected={picked.has(t)}
      className={`${ui.comboItem} ${i === active ? ui.comboActive : ''} ${picked.has(t) ? ui.comboCurrent : ''}`}
      onMouseDown={(e) => {
        e.preventDefault()
        choose(t)
      }}
      onMouseEnter={() => setActive(i)}
    >
      {t}
    </div>
  )
  const head = (text: string) => <div className={ui.comboEmpty} style={{ fontWeight: 600, color: '#6b7280' }}>{text}</div>

  return (
    <div className={ui.comboWrap}>
      <div className={ui.comboField}>
        {guess ? (
          <div className={`${ui.input} ${ui.comboGhost}`} aria-hidden="true">
            <span style={{ visibility: 'hidden' }}>{value.trimStart()}</span>
            {guess.ghost}
          </div>
        ) : null}
        <input
          id={id}
          className={`${ui.input} ${ui.comboInput}`}
          role="combobox"
          aria-expanded={open}
          autoComplete="off"
          disabled={disabled}
          placeholder={guess ? undefined : props.placeholder}
          value={value}
          onChange={(e) => {
            if (accepted.current !== null) {
              if (e.target.value !== accepted.current) onChange(accepted.current)
              return
            }
            onChange(e.target.value)
            setOpen(false) // 칠 때는 목록을 닫고 회색 미리보기만
          }}
          onFocus={() => {
            accepted.current = null
          }}
          onBlur={() => {
            setOpen(false)
            window.setTimeout(() => {
              accepted.current = null
            }, 0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Tab' && !e.shiftKey && !open && guess) {
              // 앞에 적은 팀을 살린 채 마지막 조각만 바꾼다 — 지키는 값도 칸 전체여야 한다(한글 조합 덮어쓰기 막기).
              accepted.current = completeTeam(value, guess.team)
              onChange(accepted.current) // 기본 동작(다음 칸으로)은 그대로 — 완성하고 넘어간다.
              return
            }
            if (e.nativeEvent.isComposing) return
            if (open) {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActive((a) => Math.min(a + 1, rows.length - 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActive((a) => Math.max(a - 1, 0))
              } else if ((e.key === 'Enter' || e.key === 'Tab') && rows.length > 0) {
                if (e.key === 'Enter') e.preventDefault()
                choose(rows[Math.min(active, rows.length - 1)])
              } else if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                setOpen(false)
              }
              return
            }
            if ((e.key === 'ArrowDown' || (e.altKey && e.key === 'ArrowDown')) && rows.length > 0) {
              e.preventDefault()
              openList()
            }
          }}
        />
        <button
          type="button"
          className={ui.comboCaret}
          tabIndex={-1}
          disabled={disabled}
          aria-label="팀 목록 열기"
          title="팀 목록"
          onMouseDown={(e) => {
            e.preventDefault()
            if (open) setOpen(false)
            else {
              openList()
              ;(document.getElementById(id) as HTMLInputElement | null)?.focus()
            }
          }}
        >
          ▾
        </button>
      </div>
      {open && !disabled ? (
        <div className={ui.comboList} role="listbox">
          {rows.length === 0 ? <div className={ui.comboEmpty}>아직 정한 팀이 없습니다 — 새 팀 이름을 쳐 주세요</div> : null}
          {lists.sameRole.length > 0 ? head(props.sameLabel) : null}
          {lists.sameRole.map((t, i) => item(t, i))}
          {lists.others.length > 0 ? head(lists.sameRole.length > 0 ? '다른 역할에서 쓰는 팀' : '쓰고 있는 팀') : null}
          {lists.others.map((t, i) => item(t, lists.sameRole.length + i))}
        </div>
      ) : null}
    </div>
  )
}
