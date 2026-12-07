/**
 * 인보이스 제출 메일 양식 (팀장님 2026-12-07). 가져오는 것이 없다 — jest 가 그대로 시험한다.
 *
 *   받는 사람 lion-korea@lion-korea.com (기본) · 참조 · 숨은 참조(접힘) — 즐겨찾기는 다른 메일 창과 같다.
 *   제목: [0월] [벤더명] 인보이스 전달드립니다.     — 0월: 1~10일이면 전월, 그 뒤면 이번 달 (한국 시각)
 *   본문:
 *     안녕하세요, [이름] [직위]입니다.
 *
 *     [0월] [벤더명] 인보이스 전달드립니다.
 *     내역 이상 없으며, 지급 진행 부탁드리겠습니다.
 *
 *     감사합니다
 *     - [이름] 드림
 *
 *     [서명]
 *   인보이스 원본 파일은 서버가 첨부한다.
 */

export const INVOICE_MAIL_TO = 'lion-korea@lion-korea.com'

const esc = (v: string): string => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** '0월' — 1~10일이면 전월, 그 뒤면 이번 달 (한국 시각). */
export function invoiceMonth(now: Date): number {
  const k = new Date(now.getTime() + 9 * 3600 * 1000)
  const m = k.getUTCMonth() + 1
  return k.getUTCDate() <= 10 ? (m === 1 ? 12 : m - 1) : m
}

/** 벤더 이름 — PO 의 번역가 이름에서 '[거래처]' 같은 머리를 뗀다. */
export function vendorOf(name: string | null | undefined): string {
  return (name ?? '').replace(/^\s*\[[^\]]*\]\s*/, '').trim()
}

export function invoiceMailSubject(vendor: string, now: Date): string {
  return `[${String(invoiceMonth(now))}월] ${vendor} 인보이스 전달드립니다.`.replace(/\s+/g, ' ').trim()
}

const P = 'font-family:&quot;맑은 고딕&quot;,sans-serif;font-size:14px;line-height:1.6;margin:0;'
const para = (html: string) => `<p style="${P}">${html}</p>`
const blank = para('<br>')

export function invoiceMailBody(vendor: string, sender: { name: string | null; position: string | null }, now: Date, signature: string): string {
  const name = sender.name?.trim() || ''
  const position = sender.position?.trim() || ''
  const lines = [
    para(esc(`안녕하세요, ${[name, position].filter(Boolean).join(' ')}입니다.`)),
    blank,
    para(esc(invoiceMailSubject(vendor, now))),
    para('내역 이상 없으며, 지급 진행 부탁드리겠습니다.'),
    blank,
    para('감사합니다'),
    para(esc(`- ${name} 드림`)),
    blank,
  ]
  return `<div style="font-family:&quot;맑은 고딕&quot;,sans-serif;font-size:14px;">${lines.join('')}${signature}</div>`
}
