/**
 * 앱 안의 확인·안내·입력 창 (팀장님 2026-12-02) — 브라우저 기본 `confirm`·`alert`·`prompt` 를 쓰지 않는다.
 *
 * 어디서든 `await askConfirm({...})` / `await showAlert({...})` / `await askText({...})` 로 부른다.
 * 창은 `<DialogHost />`(AppRoot 에 하나) 가 body 맨 끝에 그려서 다른 모달보다 늘 위에 뜬다.
 * 여러 개가 겹치면 차례로 하나씩 보여 준다.
 */
import type { ReactNode } from 'react'

export type DialogTone = 'question' | 'warn' | 'danger' | 'info'

export interface ConfirmOptions {
  title?: string
  message: ReactNode
  detail?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  tone?: DialogTone
}

export interface AlertOptions {
  title?: string
  message: ReactNode
  detail?: ReactNode
  okLabel?: string
  tone?: DialogTone
}

export interface TextOptions {
  title?: string
  message: ReactNode
  initial?: string
  placeholder?: string
  confirmLabel?: string
  /** 고를 수 있는 값 — 입력칸 아래에 단추로 보이고, 누르면 그 값이 들어간다 (직접 써도 된다). */
  suggestions?: readonly string[]
}

export type DialogRequest =
  | { id: number; kind: 'confirm'; opts: ConfirmOptions; resolve: (ok: boolean) => void }
  | { id: number; kind: 'alert'; opts: AlertOptions; resolve: () => void }
  | { id: number; kind: 'text'; opts: TextOptions; resolve: (v: string | null) => void }

let queue: DialogRequest[] = []
let seq = 0
const listeners = new Set<() => void>()
export const emit = () => listeners.forEach((l) => l())
const push = (r: DialogRequest) => {
  queue = [...queue, r]
  emit()
}
export const done = (id: number) => {
  queue = queue.filter((r) => r.id !== id)
  emit()
}

/** 예/아니오 — 확인을 누르면 true. 닫기·Esc·취소는 false. */
export function askConfirm(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => push({ id: ++seq, kind: 'confirm', opts, resolve }))
}

/** 알림 — [확인] 하나. 닫히면 끝난다. */
export function showAlert(opts: AlertOptions): Promise<void> {
  return new Promise((resolve) => push({ id: ++seq, kind: 'alert', opts, resolve }))
}

/** 한 줄 입력 — 확인이면 적은 글(앞뒤 공백 그대로), 취소면 null. */
export function askText(opts: TextOptions): Promise<string | null> {
  return new Promise((resolve) => push({ id: ++seq, kind: 'text', opts, resolve }))
}

/** DialogHost 가 줄을 읽고 지켜본다. */
export const dialogQueue = () => queue
export function subscribeDialogs(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}
/** 남은 창을 모두 '취소' 로 끝낸다 (DialogHost 가 사라질 때). */
export function cancelAllDialogs(): void {
  for (const r of queue) {
    if (r.kind === 'confirm') r.resolve(false)
    else if (r.kind === 'text') r.resolve(null)
    else r.resolve()
  }
  queue = []
  emit()
}

/**
 * 예전 confirm 문구(여러 줄) → 확인 창. 첫 줄은 굵은 질문, 나머지 줄은 아래 설명 칸 (줄바꿈 그대로).
 */
export function askConfirmText(text: string, opts: Omit<ConfirmOptions, 'message' | 'detail'> = {}): Promise<boolean> {
  const [first, ...rest] = text.split('\n')
  const detail = rest.join('\n').trim()
  return askConfirm({ ...opts, message: first ?? '', detail: detail || undefined })
}
