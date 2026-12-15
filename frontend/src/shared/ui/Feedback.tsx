import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { describeError } from '@/shared/utils/errors'
import { logError } from '@/shared/errorReport/actionLog'
import ui from './ui.module.css'

/** 오류 알림이 저절로 사라지기까지 (팀장님 2026-12-03: 사라지지 않던 알림 → 2초). */
export const ERROR_HIDE_MS = 2000
/** 완료 알림이 저절로 사라지기까지 (팀장님 2026-12-10). */
export const SUCCESS_HIDE_MS = 3000

/**
 * 떠 있는 알림 자리 (팀장님 2026-12-10 — "공간 잡아먹는 알림창 죄다 잠깐 뜨고 사라지는 알림창으로").
 * 화면 위쪽 가운데에 떠서 다른 칸을 밀어내지 않는다. 여러 개면 아래로 쌓인다. 창(모달) 위에도 보인다.
 */
function toastLayer(): HTMLElement {
  let el = document.getElementById('nt-toast-layer')
  if (!el) {
    el = document.createElement('div')
    el.id = 'nt-toast-layer'
    el.className = ui.toastLayer ?? ''
    document.body.appendChild(el)
  }
  return el
}

/**
 * 잠깐 떴다 사라지는 알림 하나. 글(key)이 바뀌면 다시 뜬다. 누르면 바로 닫힌다.
 * `ms` 가 없으면(null) 누를 때까지 남는다.
 */
function FloatingNotice(props: { tone: 'success' | 'error'; id: string; ms: number | null; onDone?: () => void; children: ReactNode }) {
  const { id, ms, onDone } = props
  const [hidden, setHidden] = useState<string | null>(null)
  useEffect(() => {
    if (ms === null) return
    const t = window.setTimeout(() => {
      setHidden(id)
      onDone?.()
    }, ms)
    return () => window.clearTimeout(t)
    // onDone 은 매 렌더 새 함수라 넣지 않는다 — 글이 바뀔 때만 다시 센다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, ms])
  if (hidden === id || typeof document === 'undefined') return null
  return createPortal(
    <div
      className={`${ui.alert} ${props.tone === 'error' ? ui.alertError : ui.alertSuccess} ${ui.toastItem}`}
      role={props.tone === 'error' ? 'alert' : 'status'}
      title="눌러서 닫기"
      onClick={() => {
        setHidden(id)
        onDone?.()
      }}
    >
      {props.children}
    </div>,
    toastLayer(),
  )
}

/** 알림 글을 비교용 열쇠로 — 글이 바뀌면 다시 뜨게. */
const keyOf = (node: ReactNode): string => (typeof node === 'string' || typeof node === 'number' ? String(node) : JSON.stringify(node, (_k, v: unknown) => (typeof v === 'object' && v !== null && '$$typeof' in v ? '[el]' : v)) ?? '')

/**
 * 오류 알림. 저장·삭제 같은 작업 실패 알림은 화면 위에 떠서 2초 뒤 저절로 사라진다 (팀장님 2026-12-03·12-10).
 * 화면을 아예 불러오지 못한 경우처럼 알림 말고는 보여 줄 것이 없을 때만 `sticky` 로 그 자리에 남긴다.
 * 같은 글은 한 번 사라지면 오류가 없어졌다가(다시 시도) 다시 날 때 또 보인다.
 */
export function ErrorNotice({ error, sticky = false, onDone }: { error: unknown; sticky?: boolean; onDone?: () => void }) {
  const text = error ? describeError(error) : null
  // 오류 보고용 기록 (팀장님 2026-12-15) — 화면에 뜬 오류 글.
  useEffect(() => {
    if (text) logError('화면 오류 알림', text)
  }, [text])
  if (text === null) return null
  if (sticky) {
    return (
      <div className={`${ui.alert} ${ui.alertError}`} role="alert">
        {text}
      </div>
    )
  }
  return (
    <FloatingNotice tone="error" id={text} ms={ERROR_HIDE_MS} onDone={onDone}>
      {text}
    </FloatingNotice>
  )
}

/** 완료 알림 — 자리를 차지하지 않고 위에 3초 떴다 사라진다 (팀장님 2026-12-10). `onDone` 으로 알림 상태를 비우면 같은 글도 다음에 또 뜬다. */
export function SuccessNotice({ children, onDone }: { children: ReactNode; onDone?: () => void }) {
  if (!children) return null
  return (
    <FloatingNotice tone="success" id={keyOf(children)} ms={SUCCESS_HIDE_MS} onDone={onDone}>
      {children}
    </FloatingNotice>
  )
}

export function InfoNotice({ children }: { children: ReactNode }) {
  if (!children) return null
  return (
    <div className={`${ui.alert} ${ui.alertInfo}`} role="note">
      {children}
    </div>
  )
}

interface TableStateProps {
  isLoading: boolean
  error: unknown
  isEmpty: boolean
  emptyText: string
  colSpan: number
}

/**
 * 표 본문의 "내용이 아닌 세 상태". 모든 목록이 같은 모양으로 그린다.
 *
 * 보여 줄 내용이 있으면 null 을 돌려주므로, 호출하는 쪽은 조건 없이 `<tbody>` 맨 위에 그대로
 * 둘 수 있다.
 */
export function TableState({ isLoading, error, isEmpty, emptyText, colSpan }: TableStateProps) {
  if (!isLoading && !error && !isEmpty) return null
  return (
    <tr>
      <td colSpan={colSpan} className={ui.placeholder}>
        {isLoading ? '불러오는 중…' : error ? describeError(error) : emptyText}
      </td>
    </tr>
  )
}

interface LoadMoreProps {
  hasNextPage: boolean
  isFetchingNextPage: boolean
  onClick: () => void
}

/**
 * '더 보기'.
 *
 * 페이지 번호가 없는 것은 UI 취향이 아니다 — 서버가 전체 건수를 주지 않기 때문이고, 주지 않는
 * 이유는 `COUNT(*)` 가 목록 쿼리보다 비싸기 때문이다(neotms.types.ts 의 `ListPage` 주석).
 *
 * 마지막 페이지에서는 버튼 대신 "마지막" 을 글자로 남긴다. 버튼이 그냥 사라지면 사용자는
 * 목록이 끝난 것인지 버튼을 못 찾은 것인지 알 수 없다.
 */
export function LoadMore({ hasNextPage, isFetchingNextPage, onClick }: LoadMoreProps) {
  return (
    <div className={ui.loadMore}>
      {hasNextPage ? (
        <button type="button" className={ui.btn} onClick={onClick} disabled={isFetchingNextPage}>
          {isFetchingNextPage ? '불러오는 중…' : '더 보기'}
        </button>
      ) : (
        <span className={ui.hint}>마지막 페이지입니다.</span>
      )}
    </div>
  )
}
