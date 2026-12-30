import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { fitList } from '@/shared/ui/fitInView'
import { createPortal } from 'react-dom'
import { fetchDocumentApprovers } from '@/apis/neotms.api'
import { APPROVAL_ROLE_LABEL, type ApprovalRole, type DocumentApprover } from '@/apis/neotms.types'
import { useMyPmPrefs, useSaveApprovalFav, type ApprovalFavorite } from '@/apis/pmsheet.api'
import { RenameMenu } from '@/features/projects/CcFavorites'
import { askConfirm } from '@/shared/ui/dialogs'
import ui from '@/shared/ui/ui.module.css'

/**
 * 하이웍스 결재선 고르기 — 품의 기안 창(PoApprovalModal)과 지출결의서 창(ExpenseDocumentModal)이 함께 쓴다.
 *
 * 배치 (팀장님 2026-12-14): 결재선 제목·설명 → 찾기 칸 → 자주 쓰는 결재선 줄 → 고른 결재선 표.
 * - 찾기 칸: 치면 칸 바로 아래에 붙은 드롭다운(말풍선 아님). 가장 맞는 사람은 친 글자 뒤에 회색으로 미리
 *   보이고 Tab(또는 Enter)으로 결재선에 넣는다 — 칸은 비고 커서는 그대로라 다음 사람을 바로 친다.
 *   ↑↓ 로 후보 옮기기, Esc 로 닫기. 드롭다운은 창 밖으로 잘리지 않게 body 에 fixed 로 띄운다.
 * - 자주 쓰는 결재선: [+ 추가] = 지금 결재선(사람·순서·역할)을 사용자별 개인 설정 `prefs.view.approvalFav` 에
 *   저장(DB 구조 변경 없음). 단추를 누르면 지금 결재선을 통째로 바꾼다(이미 고른 사람이 있으면 확인창).
 *   우클릭: 이름 바꾸기·기본 이름·삭제. 기본 이름은 첫 사람, 여럿이면 '… 외 n명'.
 * - 고른 결재선 표: 줄을 끌어다 놓아 순서를 바꾼다(드래그 앤 드롭). 역할은 줄마다 고른다.
 */
export interface ChosenApprover {
  user: DocumentApprover
  role: ApprovalRole
}

const favId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
const favAutoName = (line: ChosenApprover[]) => {
  const [first, ...rest] = line
  if (!first) return '결재선'
  return rest.length === 0 ? first.user.userName : `${first.user.userName} 외 ${String(rest.length)}명`
}
const favTitle = (f: ApprovalFavorite) =>
  `${f.items.map((x, i) => `${String(i + 1)}. ${x.name} (${APPROVAL_ROLE_LABEL[x.role]})`).join('\n')}\n\n누르면 지금 결재선을 이것으로 바꿉니다 · 우클릭: 이름 바꾸기·삭제`

/** 찾기 순서: 이름이 친 글자로 시작 → 이름에 들어감 → 부서·직책에 들어감. */
function rank(list: DocumentApprover[], term: string): DocumentApprover[] {
  if (!term) return list
  const starts: DocumentApprover[] = []
  const inName: DocumentApprover[] = []
  const other: DocumentApprover[] = []
  for (const a of list) {
    const name = a.userName.toLowerCase()
    if (name.startsWith(term)) starts.push(a)
    else if (name.includes(term)) inName.push(a)
    else if (`${a.groupName} ${a.userPosition}`.toLowerCase().includes(term)) other.push(a)
  }
  return [...starts, ...inName, ...other]
}

export function ApprovalLinePicker({
  enabled,
  chosen,
  onChange,
  disabled,
  onError,
}: {
  /** 저장된 하이웍스 계정이 있을 때만 결재자 목록을 불러온다. */
  enabled: boolean
  chosen: ChosenApprover[]
  onChange: (next: ChosenApprover[]) => void
  disabled?: boolean
  onError: (err: unknown) => void
}) {
  const [approvers, setApprovers] = useState<DocumentApprover[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!enabled) return
    let live = true
    setLoading(true)
    fetchDocumentApprovers()
      .then((res) => {
        if (live) setApprovers(res.items)
      })
      .catch((err: unknown) => {
        if (live) onError(err)
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
    // onError 는 부모가 매번 새로 만드는 함수 — 목록은 계정이 바뀔 때만 다시 부른다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled])

  return (
    <>
      <div className={ui.field} style={{ marginTop: 12, marginBottom: 6 }}>
        <span className={`${ui.label} ${ui.required}`}>결재선</span>
        <span className={ui.hint}>위에서부터 결재가 도는 순서입니다. 사람마다 역할을 정하고, 줄을 끌어다 놓아 순서를 바꿉니다.</span>
      </div>
      <ApproverSearch
        approvers={approvers}
        loading={loading}
        chosen={chosen}
        disabled={disabled || !enabled}
        onPick={(user) => onChange([...chosen, { user, role: 'approver' }])}
      />
      <FavoriteBar approvers={approvers} chosen={chosen} onChange={onChange} disabled={disabled || !enabled || loading} onError={onError} />
      <ChosenTable chosen={chosen} onChange={onChange} disabled={disabled} />
    </>
  )
}

/* ───────────── 찾기 칸 (회색 추천 + Tab, 아래 드롭다운) ───────────── */

function ApproverSearch(props: {
  approvers: DocumentApprover[]
  loading: boolean
  chosen: ChosenApprover[]
  disabled?: boolean
  onPick: (user: DocumentApprover) => void
}) {
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const listBox = useRef<HTMLDivElement>(null)

  const term = text.trim().toLowerCase()
  const list = useMemo(() => {
    const picked = new Set(props.chosen.map((c) => c.user.userId))
    return rank(
      props.approvers.filter((a) => !picked.has(a.userId)),
      term,
    ).slice(0, 50)
  }, [props.approvers, props.chosen, term])
  const top = term ? list[Math.min(active, list.length - 1)] : undefined
  const ghost = top
    ? top.userName.toLowerCase().startsWith(term)
      ? `${top.userName.slice(text.trimStart().length)}  ${top.groupName} · ${top.userPosition}`
      : `  → ${top.userName} ${top.groupName} · ${top.userPosition}`
    : ''

  // 드롭다운 자리 — 창(모달) 몸통 스크롤에 잘리지 않게 화면 기준으로 띄운다.
  const [rect, setRect] = useState<{ left: number; top: number; width: number } | null>(null)
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const r = input.current?.getBoundingClientRect()
      if (r) setRect({ left: r.left, top: r.bottom + 2, width: r.width })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open])
  useEffect(() => {
    listBox.current?.querySelector<HTMLElement>('[data-active="1"]')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const pick = (user: DocumentApprover | undefined, composing: boolean) => {
    if (!user) return
    props.onPick(user)
    setActive(0)
    if (composing && input.current) {
      // 한글 조합 중이면 값을 비워도 조합 글자가 다시 들어온다 — 칸을 한 번 놓았다 잡아 조합을 끝낸다.
      const el = input.current
      el.blur()
      setText('')
      requestAnimationFrame(() => {
        setText('')
        el.focus()
      })
    } else setText('')
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const composing = e.nativeEvent.isComposing
    if (e.key === 'ArrowDown') {
      if (composing) return
      e.preventDefault()
      setOpen(true)
      setActive((a) => Math.min(a + 1, list.length - 1))
    } else if (e.key === 'ArrowUp') {
      if (composing) return
      e.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    } else if (e.key === 'Tab' && !e.shiftKey && term) {
      // 회색 추천을 받아들인다 — 다음 칸으로 가지 않고 이 칸에 머문다(이어서 다음 사람).
      const typed = e.currentTarget.value.trim().toLowerCase()
      const best = typed === term ? top : rank(list, typed)[0]
      if (!best) return
      e.preventDefault()
      pick(best, composing)
    } else if (e.key === 'Enter') {
      if (!open || list.length === 0) return
      e.preventDefault()
      const typed = e.currentTarget.value.trim().toLowerCase()
      pick(composing && typed !== term ? rank(list, typed)[0] : list[Math.min(active, list.length - 1)], composing)
    } else if (e.key === 'Escape' && (open || text)) {
      e.preventDefault()
      e.stopPropagation() // 창이 닫히지 않게
      setText('')
      setOpen(false)
    }
  }

  // 아래 자리가 없으면 입력칸 위로.
  useLayoutEffect(() => fitList(listBox.current, input.current?.getBoundingClientRect()))

  const listStyle: CSSProperties | undefined = rect
    ? { position: 'fixed', left: rect.left, top: rect.top, width: rect.width, right: 'auto', zIndex: 1300 }
    : undefined

  return (
    <div className={ui.comboWrap}>
      <div className={ui.comboField}>
        {ghost && text ? (
          <div className={`${ui.input} ${ui.comboGhost}`} aria-hidden="true">
            <span style={{ visibility: 'hidden' }}>{text}</span>
            {ghost}
            <span className={ui.suggestTab} style={{ marginRight: 6 }}>
              Tab
            </span>
          </div>
        ) : null}
        <input
          ref={input}
          className={`${ui.input} ${ui.comboInput}`}
          role="combobox"
          aria-expanded={open}
          aria-label="결재자 찾기"
          autoComplete="off"
          value={text}
          placeholder={props.loading ? '결재자 목록을 불러오는 중…' : '이름·부서·직책으로 찾기 — 회색 추천은 Tab 으로 넣기'}
          disabled={props.disabled}
          onFocus={() => {
            setOpen(true)
            setActive(0)
          }}
          onBlur={() => setOpen(false)}
          onChange={(e) => {
            setText(e.target.value)
            setOpen(true)
            setActive(0)
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      {open && !props.disabled && listStyle
        ? createPortal(
            <div ref={listBox} className={ui.comboList} style={listStyle} role="listbox">
              {list.length === 0 ? (
                <div className={ui.comboEmpty}>{props.approvers.length === 0 ? '결재자 목록이 없습니다' : '찾는 사람이 없습니다'}</div>
              ) : null}
              {list.map((user, i) => (
                <div
                  key={user.userId}
                  role="option"
                  aria-selected={i === active}
                  data-active={i === active ? '1' : undefined}
                  className={`${ui.comboItem} ${i === active ? ui.comboActive : ''}`}
                  onMouseDown={(e) => {
                    e.preventDefault() // 칸에서 포커스를 빼지 않는다 — 이어서 다음 사람을 친다.
                    pick(user, false)
                  }}
                  onMouseEnter={() => setActive(i)}
                >
                  <span className={ui.comboLabel}>
                    {user.userName} <span className={ui.cellMuted}>{user.groupName} · {user.userPosition}</span>
                  </span>
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  )
}

/* ───────────── 자주 쓰는 결재선 ───────────── */

function FavoriteBar(props: {
  approvers: DocumentApprover[]
  chosen: ChosenApprover[]
  onChange: (next: ChosenApprover[]) => void
  disabled?: boolean
  onError: (err: unknown) => void
}) {
  const prefs = useMyPmPrefs()
  const save = useSaveApprovalFav()
  const list: ApprovalFavorite[] = prefs.data?.view?.approvalFav ?? []
  const [menu, setMenu] = useState<{ index: number; x: number; y: number } | null>(null)
  const labelOf = (f: ApprovalFavorite) => f.label || f.auto

  const apply = async (f: ApprovalFavorite) => {
    const byId = new Map(props.approvers.map((a) => [a.userId, a]))
    const next: ChosenApprover[] = []
    const missing: string[] = []
    for (const item of f.items) {
      const user = byId.get(item.userId)
      if (user) next.push({ user, role: item.role })
      else missing.push(item.name)
    }
    const same =
      next.length === props.chosen.length && next.every((n, i) => n.user.userId === props.chosen[i]?.user.userId && n.role === props.chosen[i]?.role)
    if (same) return
    if (props.chosen.length > 0) {
      const ok = await askConfirm({
        title: '결재선 바꾸기',
        message: `지금 결재선을 '${labelOf(f)}' 결재선으로 바꿀까요?`,
        detail: '지금 고른 사람·순서·역할은 지워집니다.',
        confirmLabel: '바꾸기',
      })
      if (!ok) return
    }
    props.onChange(next)
    if (missing.length > 0) props.onError(new Error(`하이웍스 결재자 목록에 없어 뺐습니다: ${missing.join(', ')}`))
  }

  const add = () => {
    if (props.chosen.length === 0) return
    save.mutate([
      ...list,
      {
        id: favId(),
        auto: favAutoName(props.chosen),
        items: props.chosen.map((c) => ({
          userId: c.user.userId,
          role: c.role,
          name: c.user.userName,
          group: c.user.groupName,
          position: c.user.userPosition,
        })),
      },
    ])
  }

  return (
    <div className={ui.langFavBar} style={{ marginTop: 6, marginBottom: 8 }}>
      <span className={ui.langFavTitle}>자주 쓰는 결재선</span>
      {list.length === 0 ? <span className={ui.hint}>결재선을 고른 뒤 [+ 추가] 를 누르면 여기에 저장됩니다.</span> : null}
      {list.map((f, i) => (
        <button
          key={f.id}
          type="button"
          className={ui.langChip}
          disabled={props.disabled}
          title={favTitle(f)}
          onClick={() => void apply(f)}
          onContextMenu={(e) => {
            e.preventDefault()
            setMenu({ index: i, x: e.clientX, y: e.clientY })
          }}
        >
          {labelOf(f)}
        </button>
      ))}
      <button
        type="button"
        className={ui.langChipAdd}
        style={{ marginLeft: 'auto' }}
        disabled={props.disabled || !prefs.data || props.chosen.length === 0}
        title={props.chosen.length === 0 ? '결재선을 먼저 골라 주세요' : '지금 결재선(결재자·합의·재무합의·참조, 순서 포함)을 저장합니다'}
        onClick={add}
      >
        + 추가
      </button>

      {menu && list[menu.index] ? (
        <RenameMenu
          x={menu.x}
          y={menu.y}
          label={labelOf(list[menu.index]!)}
          auto={list[menu.index]!.auto}
          onClose={() => setMenu(null)}
          onRename={(label) => {
            save.mutate(list.map((f, i) => (i === menu.index ? { ...f, label: label.trim() || null } : f)))
            setMenu(null)
          }}
          onDelete={() => {
            save.mutate(list.filter((_, i) => i !== menu.index))
            setMenu(null)
          }}
        />
      ) : null}
    </div>
  )
}

/* ───────────── 고른 결재선 (끌어다 놓아 순서 바꾸기) ───────────── */

function ChosenTable(props: { chosen: ChosenApprover[]; onChange: (next: ChosenApprover[]) => void; disabled?: boolean }) {
  const { chosen, onChange, disabled } = props
  const [drag, setDrag] = useState<number | null>(null)
  /** 놓을 자리 — 이 번호의 줄 앞(0 ~ chosen.length). */
  const [drop, setDrop] = useState<number | null>(null)

  const finish = () => {
    if (drag !== null && drop !== null && drop !== drag && drop !== drag + 1) {
      const next = [...chosen]
      const [item] = next.splice(drag, 1)
      if (item) next.splice(drop > drag ? drop - 1 : drop, 0, item)
      onChange(next)
    }
    setDrag(null)
    setDrop(null)
  }

  if (chosen.length === 0) return <p className={ui.placeholder}>결재선이 비어 있습니다. 위 칸에서 사람을 찾아 넣어 주세요.</p>

  const line = '0 2px 0 #EC9820'
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className={ui.table}>
        <tbody>
          {chosen.map((c, index) => {
            const shadow = drag === null ? undefined : drop === index ? `inset ${line}` : drop === index + 1 && index === chosen.length - 1 ? `inset 0 -2px 0 #EC9820` : undefined
            return (
              <tr
                key={c.user.userId}
                draggable={!disabled}
                onDragStart={(e) => {
                  // 역할 고르기 칸에서 시작한 끌기는 줄 옮기기가 아니다.
                  if ((e.target as HTMLElement).closest('select,button')) {
                    e.preventDefault()
                    return
                  }
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('text/plain', String(index))
                  setDrag(index)
                }}
                onDragOver={(e) => {
                  if (drag === null) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  const r = e.currentTarget.getBoundingClientRect()
                  setDrop(e.clientY < r.top + r.height / 2 ? index : index + 1)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  finish()
                }}
                onDragEnd={() => {
                  setDrag(null)
                  setDrop(null)
                }}
                style={{ opacity: drag === index ? 0.45 : 1, boxShadow: shadow, cursor: disabled ? undefined : 'grab' }}
              >
                <td style={{ width: 22, color: '#9aa0a6', textAlign: 'center', userSelect: 'none' }} title="끌어다 놓아 순서 바꾸기">
                  ⠿
                </td>
                <td style={{ width: 24 }}>{index + 1}</td>
                <td className={ui.cellClamp}>
                  {c.user.userName} <span className={ui.cellMuted}>{c.user.groupName} · {c.user.userPosition}</span>
                </td>
                <td style={{ width: 130 }}>
                  <select
                    className={ui.select}
                    value={c.role}
                    onChange={(e) => onChange(chosen.map((x, i) => (i === index ? { ...x, role: e.target.value as ApprovalRole } : x)))}
                    disabled={disabled}
                  >
                    {(Object.keys(APPROVAL_ROLE_LABEL) as ApprovalRole[]).map((role) => (
                      <option key={role} value={role}>
                        {APPROVAL_ROLE_LABEL[role]}
                      </option>
                    ))}
                  </select>
                </td>
                <td style={{ width: 56 }}>
                  <button type="button" className={`${ui.btn} ${ui.btnSm} ${ui.btnGhost}`} onClick={() => onChange(chosen.filter((_, i) => i !== index))} disabled={disabled}>
                    빼기
                  </button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
