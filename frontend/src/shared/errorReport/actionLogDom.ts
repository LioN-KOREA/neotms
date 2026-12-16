/**
 * 오류 보고용 행동 기록 — 화면(DOM)에서 모으는 쪽 (팀장님 2026-12-15). 기록 저장은 actionLog.ts.
 * (actionLog.ts 는 테스트·서버 타입 검사가 불러오므로 DOM 을 쓰지 않는다.)
 */
import { clip, logAction, logError } from './actionLog'

/* -------------------------------------------------------------------------- */
/* 화면에서 모으기                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 오류 보고 단추·창 자체에서 일어난 일은 기록하지 않는다 (data-error-report 안). 보고 창의 ×·취소·전송은 Modal 이 그리므로
 * 본문 표시(data-error-report-body)를 품은 창도 뺀다 — 다른 창의 머리줄에도 단추가 있어 단추 유무로는 가리지 않는다.
 */
const insideReport = (el: Element | null) =>
  !!el?.closest('[data-error-report]') || !!el?.closest('[role="dialog"]')?.querySelector('[data-error-report-body]')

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
