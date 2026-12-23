/** 칸 옆 상자들의 모양 — 여는 함수는 sheetPopups.ts. */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { normalizeUrl } from '@/shared/sheetLink'
import css from './SheetPopups.module.css'

export interface Anchor {
  left: number
  right: number
  top: number
  bottom: number
}

export interface LinkCardInfo {
  url: string
  /** 앱 안 이동. */
  onNavigate?: () => void
  onEdit?: () => void
  onRemove?: () => void
}

/** 화면 안으로 밀어 넣는다 — side: 칸의 오른쪽 / 아래. */
export function Box(props: { anchor: Anchor; side: 'right' | 'below'; className: string; children: ReactNode; onOutside?: () => void; onMouseEnter?: () => void; onMouseLeave?: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<CSSProperties>({ visibility: 'hidden', left: 0, top: 0 })
  useLayoutEffect(() => {
    const el = ref.current!
    const { anchor: a, side } = props
    const w = el.offsetWidth
    const h = el.offsetHeight
    let left = side === 'right' ? a.right + 4 : a.left
    let top = side === 'right' ? a.top : a.bottom + 4
    if (left + w > window.innerWidth - 8) left = side === 'right' ? a.left - w - 4 : window.innerWidth - w - 8
    if (top + h > window.innerHeight - 8) top = side === 'right' ? window.innerHeight - h - 8 : a.top - h - 4
    setPos({ left: Math.max(8, left), top: Math.max(8, top) })
  }, [props.anchor, props.side])
  const outside = props.onOutside
  useEffect(() => {
    if (!outside) return
    const down = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) outside()
    }
    // 연 바로 그 누름은 건너뛴다.
    const t = window.setTimeout(() => window.addEventListener('pointerdown', down, true), 0)
    window.addEventListener('wheel', down, true)
    return () => {
      window.clearTimeout(t)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('wheel', down, true)
    }
  }, [outside])
  return (
    <div ref={ref} className={`${css.box} ${props.className}`} style={pos} onMouseEnter={props.onMouseEnter} onMouseLeave={props.onMouseLeave} onContextMenu={(e) => e.stopPropagation()}>
      {props.children}
    </div>
  )
}

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
    <path d={d} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)

export function LinkCard(props: { info: LinkCardInfo; anchor: Anchor; onClose: () => void }) {
  const { info, anchor } = props
  const [copied, setCopied] = useState(false)
  const [close] = useState(() => props.onClose)
  useEffect(() => {
    const key = () => close()
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [close])
  const full = info.onNavigate ? `${window.location.origin}${info.url}` : info.url
  const run = (fn: () => void) => () => {
    close()
    fn()
  }
  return (
    <Box anchor={anchor} side="below" className={css.linkCard} onOutside={close}>
      <Icon d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM1.5 8h13M8 1.5c4 4 4 9 0 13M8 1.5c-4 4-4 9 0 13" />
      <a
        className={css.url}
        href={info.url}
        target={info.onNavigate ? undefined : '_blank'}
        rel={info.onNavigate ? undefined : 'noreferrer'}
        title={full}
        onClick={(e) => {
          if (info.onNavigate) {
            e.preventDefault()
            info.onNavigate()
          }
          close()
        }}
      >
        {info.url}
      </a>
      <button type="button" className={css.tool} title={copied ? '복사했습니다' : '링크 복사'} aria-label="링크 복사" onClick={() => void navigator.clipboard.writeText(full).then(() => setCopied(true))}>
        <Icon d={copied ? 'M3 8.5l3.5 3.5L13 4.5' : 'M5.5 5.5h8v9h-8ZM3 11V1.5h7.5'} />
      </button>
      {info.onEdit ? (
        <button type="button" className={css.tool} title="링크 수정" aria-label="링크 수정" onClick={run(info.onEdit)}>
          <Icon d="M10.5 2.5l3 3-8 8-3.5.5.5-3.5Z" />
        </button>
      ) : null}
      {info.onRemove ? (
        <button type="button" className={css.tool} title="링크 제거" aria-label="링크 제거" onClick={run(info.onRemove)}>
          <Icon d="M6 11l-.8.8a2.5 2.5 0 0 1-3.5-3.5L3.5 6.5M10 5l.8-.8a2.5 2.5 0 0 1 3.5 3.5l-1.8 1.8M2 2l12 12" />
        </button>
      ) : null}
    </Box>
  )
}

export function NoteEditor(props: { initial: string; anchor: Anchor; onDone: (text: string | null) => void }) {
  const [text, setText] = useState(props.initial)
  const latest = useRef(props.initial)
  const done = useRef(false)
  const [finish] = useState(() => (save: boolean) => {
    if (done.current) return
    done.current = true
    props.onDone(save ? latest.current.trim() : null)
  })
  const [outside] = useState(() => () => finish(true))
  return (
    <Box anchor={props.anchor} side="right" className={css.noteEdit} onOutside={outside}>
      <textarea
        ref={(el) => {
          if (el && !el.dataset.ready) {
            el.dataset.ready = '1'
            window.setTimeout(() => {
              el.focus()
              el.setSelectionRange(el.value.length, el.value.length)
            }, 0)
          }
        }}
        aria-label="메모"
        maxLength={2000}
        value={text}
        onChange={(e) => {
          latest.current = e.target.value
          setText(e.target.value)
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape') finish(false)
          else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) finish(true)
        }}
        onPaste={(e) => e.stopPropagation()}
        onCopy={(e) => e.stopPropagation()}
        onCut={(e) => e.stopPropagation()}
      />
    </Box>
  )
}

/** 시트(ReactGrid)가 단축키 직후 커서를 되가져가서, 한 박자 뒤에 옮긴다. */
const focusLater = (el: HTMLInputElement | null) => {
  if (!el || el.dataset.ready) return
  el.dataset.ready = '1'
  window.setTimeout(() => el.focus(), 30)
}

export function LinkDialog(props: { anchor: Anchor; text: string; url: string; textEditable: boolean; onSave: (text: string, url: string) => void; onClose: () => void }) {
  const [text, setText] = useState(props.text)
  const [url, setUrl] = useState(props.url)
  const ok = normalizeUrl(url)
  const save = () => {
    if (!ok) return
    props.onClose()
    props.onSave(props.textEditable ? text.trim() || ok : props.text, ok)
  }
  const keys = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') props.onClose()
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      save()
    }
  }
  const quiet = (e: React.ClipboardEvent) => e.stopPropagation()
  return (
    <Box anchor={props.anchor} side="below" className={css.linkDialog} onOutside={props.onClose}>
      {props.textEditable ? <input aria-label="표시할 글" placeholder="표시할 글 (비우면 주소)" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={keys} onPaste={quiet} onCopy={quiet} onCut={quiet} /> : null}
      <div className={css.row}>
        <input ref={focusLater} aria-label="링크 주소" placeholder="링크 주소 (https://…)" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={keys} onPaste={quiet} onCopy={quiet} onCut={quiet} />
        <button type="button" className={css.apply} disabled={!ok} onClick={save}>
          적용
        </button>
      </div>
      {url.trim() && !ok ? <p className={css.bad}>http 주소만 걸 수 있습니다.</p> : null}
    </Box>
  )
}

export const NoteView = (props: { anchor: Anchor; text: string }) => (
  <Box anchor={props.anchor} side="right" className={css.noteView!}>
    {props.text}
  </Box>
)
