/**
 * 오류 보고용 행동 기록 (팀장님 2026-12-15, db/047).
 *
 * 이 브라우저 창에서 사람이 한 일을 최근 것만 메모리에 쌓아 두었다가, [오류 보고] 를 보낼 때 함께 보낸다.
 *   * 행동 (actions): 화면 이동 · 단추/링크/탭/시트 칸 누름 · 입력칸 값 바꿈(비밀번호는 값 대신 '(비밀번호)') ·
 *     Ctrl 단축키 · 서버에 저장한 요청(POST·PATCH·PUT·DELETE) — 보낼 때는 마지막 30개 (관리 화면은 10개 먼저, 더 보기).
 *   * 오류 (errors): 서버가 실패로 답한 요청 · 화면에 뜬 오류 알림 · 스크립트 오류 — 보낼 때는 마지막 20개.
 * 서버로는 [전송] 할 때만 간다. 새로 고침하면 비워진다.
 *
 * 테스트가 import 하므로 '@/' 경로를 쓰지 않는다.
 */

export type LogItem = { at: string; kind: string; text: string }

const KEEP = 40
export const SEND_ACTIONS = 30
export const SEND_ERRORS = 20

const actions: LogItem[] = []
const errors: LogItem[] = []

export const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n)}…` : t
}

const stamp = () => {
  const d = new Date()
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`
}

function push(list: LogItem[], kind: string, text: string) {
  const item = { at: stamp(), kind, text: clip(text, 300) }
  const last = list[list.length - 1]
  // 같은 일이 연달아 오면 (예: 같은 칸 여러 번) 하나로.
  if (last && last.kind === item.kind && last.text === item.text) {
    last.at = item.at
    return
  }
  list.push(item)
  if (list.length > KEEP) list.splice(0, list.length - KEEP)
}

export const logAction = (kind: string, text: string) => push(actions, kind, text)
export const logError = (kind: string, text: string) => push(errors, kind, text)

/** 보낼 몫 — 행동 마지막 30개, 오류 마지막 20개. */
export function snapshotLog(): { actions: LogItem[]; errors: LogItem[] } {
  return { actions: actions.slice(-SEND_ACTIONS).map((a) => ({ ...a })), errors: errors.slice(-SEND_ERRORS).map((e) => ({ ...e })) }
}

/** 시험용. */
export function clearLog() {
  actions.length = 0
  errors.length = 0
}

/** 서버 요청 하나 — 저장류는 행동으로, 실패는 오류로 (neotms.client.ts 가 부른다). */
export function logApi(method: string, path: string, status: number, message?: string) {
  const m = method.toUpperCase()
  const p = path.split('?')[0] ?? path
  if (status >= 400 || status === 0) logError('서버 오류', `${m} ${p} → ${status || '연결 실패'}${message ? ` ${message}` : ''}`)
  else if (m !== 'GET' && m !== 'HEAD') logAction('저장 요청', `${m} ${p} → ${status}`)
}
