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

const clip = (s: string, n: number) => {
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

/* -------------------------------------------------------------------------- */
/* 화면에서 모으기                                                              */
/* -------------------------------------------------------------------------- */

/** 오류 보고 창 자체에서 일어난 일은 기록하지 않는다 (data-error-report 안). */
const insideReport = (el: Element | null) =>
  !!el?.closest('[data-error-report]') || !!el?.closest('[role="dialog"]')?.querySelector('[data-error-report]')

function labelOf(el: Element): string {
  const aria = el.getAttribute('aria-label') || el.getAttribute('title')
  if (aria) return aria
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    const id = el.id
    if (id) {
      const lab = document.querySelector(`label[for="${CSS.escape(id)}"]`)
      if (lab?.textContent?.trim()) return lab.textContent
    }
    const wrap = el.closest('label')
    if (wrap?.textContent?.trim()) return wrap.textContent
    return el.getAttribute('placeholder') || el.name || id || el.tagName.toLowerCase()
  }
  return el.textContent ?? ''
}

function describeClick(target: Element): { kind: string; text: string } | null {
  // ReactGrid 시트 칸 — 행·열 번호와 칸 글자.
  const cell = target.closest('.rg-cell')
  if (cell) {
    const r = cell.getAttribute('data-cell-rowidx')
    const c = cell.getAttribute('data-cell-colidx')
    return { kind: '시트 칸', text: `행 ${r ?? '?'} · 열 ${c ?? '?'}${cell.textContent?.trim() ? ` '${clip(cell.textContent, 40)}'` : ''}` }
  }
  const el = target.closest('button, a, [role="button"], [role="tab"], [role="menuitem"], [role="option"], summary, input[type="checkbox"], input[type="radio"], td, th')
  if (!el) return null
  const tag = el.tagName.toLowerCase()
  const kind =
    tag === 'a' ? '링크' : tag === 'td' || tag === 'th' ? '표 칸' : el.getAttribute('role') === 'tab' ? '탭' : tag === 'input' ? '체크' : '단추'
  const text = clip(labelOf(el), 60)
  if (!text) return null
  return { kind, text: tag === 'a' && el.getAttribute('href') ? `${text} (${el.getAttribute('href')})` : text }
}

let installed = false

/** 앱이 처음 뜰 때 한 번. */
export function installActionLog() {
  if (installed || typeof window === 'undefined') return
  installed = true
  document.addEventListener(
    'click',
    (e) => {
      const t = e.target instanceof Element ? e.target : null
      if (!t || insideReport(t)) return
      const d = describeClick(t)
      if (d) logAction(d.kind, d.text)
    },
    true,
  )
  document.addEventListener(
    'change',
    (e) => {
      const t = e.target
      if (!(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) || insideReport(t)) return
      if (t instanceof HTMLInputElement && (t.type === 'checkbox' || t.type === 'radio')) return // 누름으로 이미 적었다
      const value = t instanceof HTMLInputElement && t.type === 'password' ? '(비밀번호)' : `'${clip(t.value, 40)}'`
      logAction('입력', `${clip(labelOf(t), 40)} = ${value}`)
    },
    true,
  )
  document.addEventListener(
    'keydown',
    (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.length !== 1) return
      if (insideReport(e.target instanceof Element ? e.target : null)) return
      if (!/[zyscvxb]/i.test(e.key)) return
      logAction('단축키', `Ctrl+${e.shiftKey ? 'Shift+' : ''}${e.key.toUpperCase()}`)
    },
    true,
  )
  window.addEventListener('error', (e) => {
    logError('스크립트 오류', `${e.message}${e.filename ? ` @ ${e.filename.split('/').pop() ?? ''}:${e.lineno}` : ''}`)
  })
  window.addEventListener('unhandledrejection', (e) => {
    const r: unknown = e.reason
    logError('처리 안 된 오류', r instanceof Error ? r.message : String(r))
  })
}
