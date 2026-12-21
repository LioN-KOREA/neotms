/**
 * 의뢰메일 양식 채우기 (팀장님 2026-12-01).
 *
 * 양식은 팀장님이 주신 하이웍스 메일 그대로다(`mail/requestMail.ko.html`, `.en.html` — 값 자리에
 * `{{...}}`). 여기서는 PO 값으로 자리를 채워 제목과 본문을 만든다. 본문은 편집창에서 그대로 고칠 수 있고,
 * 고친 그대로 나간다.
 *
 * - PO 가 여럿이면 표의 칸마다 `PO번호: 내용` 을 줄바꿈으로 잇는다. 영문 제목은 PO 번호를 `/` 로,
 *   국문 제목은 납기를 `, ` 로 잇는다.
 * - 서명은 보내는 사람의 정보(내 정보)다. 영문 서명은 영문 이름, 없으면 국문 이름.
 * - 원본·작업파일 형식 칸은 `data-neotms-field` 로 표시해 두어, 편집창의 체크를 바꾸면 그 칸만 고친다.
 * - 첨부 파일 링크는 서버가 `<!--neotms-attachments-->` 자리에 넣는다.
 */
import type { PurchaseOrderRow } from '@/apis/neotms.types'
import { l10nSignatureHtml, replaceSignatureTable } from '@/features/projects/billingRequestMail'

export type MailLang = 'ko' | 'en'

export interface MailSender {
  name: string | null
  nameEng: string | null
  position: string | null
  phone: string | null
  email: string | null
  l10n?: boolean
}

/**
 * 코드 → 사람이 읽는 이름.
 *
 * 메일에 나가는 글자는 **반드시 이것을 거친다**. `sys_code.code` 는 레거시 식별자(`UNIT_000001`)
 * 이고 번역가에게 보낼 글자가 아니다 — 코드를 그대로 끼워 넣으면 '3,000 UNIT_000001' 이 나가고,
 * 그건 조용히 틀리는 쪽이다(메일은 보내고 나서야 보인다).
 */
export interface MailNames {
  /** 언어 코드 → 영문 이름 (sys_code.code_eng_name). 없으면 코드 그대로. */
  langEng: (code: string) => string
  /** 업무 종류 코드 → 영문 이름. */
  workEng: (code: string) => string
  /** 코드 → 한글 이름 (sys_code.code_name). 없으면 코드 그대로. */
  nameKo: (domain: string, code: string) => string
}

export const FORMAT_FIELDS = ['originalFormats', 'workspaceFormats'] as const
export type FormatField = (typeof FORMAT_FIELDS)[number]

const WEEK_KO = ['일', '월', '화', '수', '목', '금', '토'] as const
const MONTH_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const

export const esc = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const ymd = (day: string | null): { y: number; m: number; d: number; w: number } | null => {
  const [y, m, d] = (day ?? '').split('-').map(Number)
  if (!y || !m || !d) return null
  // 날짜에는 시간대가 없다 — UTC 로 요일을 구한다 (서버 NeotmsHandoverMail 과 같은 이유).
  return { y, m, d, w: new Date(Date.UTC(y, m - 1, d)).getUTCDay() }
}
const hm = (time: string | null): { h: number; min: number } | null => {
  const [h, min] = (time ?? '').split(':').map(Number)
  return h === undefined || Number.isNaN(h) || !time ? null : { h, min: min || 0 }
}
const pad = (n: number) => String(n).padStart(2, '0')

/** 국문 본문 납기: `2026-12-05(금) 18:00` (24시 형식). */
export function deadlineKo(day: string | null, time: string | null): string {
  const d = ymd(day)
  if (!d) return '-'
  const t = hm(time)
  return `${String(d.y)}-${pad(d.m)}-${pad(d.d)}(${WEEK_KO[d.w] ?? ''})${t ? ` ${pad(t.h)}:${pad(t.min)}` : ''}`
}
/** 국문 제목 납기: `12/05(금) 18시` / `12/05(금) 18시 30분` / `12/05(금)`. */
export function deadlineKoShort(day: string | null, time: string | null): string {
  const d = ymd(day)
  if (!d) return '-'
  const t = hm(time)
  return `${pad(d.m)}/${pad(d.d)}(${WEEK_KO[d.w] ?? ''})${t ? ` ${String(t.h)}시${t.min ? ` ${String(t.min)}분` : ''}` : ''}`
}
/** 영문 납기: `June 25, 10 AM (KST)` / `June 25, 6:30 PM (KST)` / `June 25 (KST)`. */
export function deadlineEn(day: string | null, time: string | null): string {
  const d = ymd(day)
  if (!d) return '-'
  const t = hm(time)
  const date = `${MONTH_EN[d.m - 1] ?? ''} ${String(d.d)}`
  if (!t) return `${date} (KST)`
  const half = t.h < 12 ? 'AM' : 'PM'
  const h12 = t.h % 12 === 0 ? 12 : t.h % 12
  return `${date}, ${String(h12)}${t.min ? `:${pad(t.min)}` : ''} ${half} (KST)`
}

const num = (v: string | null): string => {
  const raw = (v ?? '').replace(/,/g, '').trim()
  if (!raw) return '-'
  const n = Number(raw)
  return Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : raw
}

const FORMAT_LABEL: Record<MailLang, Record<string, string>> = {
  ko: { PDF: 'PDF', PPT: 'PPT', WORD: 'WORD', HWP: 'HWP', SDLPPX: 'sdlppx', OTHERS: '기타' },
  en: { PDF: 'PDF', PPT: 'PPT', WORD: 'WORD', HWP: 'HWP', SDLPPX: 'sdlppx', OTHERS: 'Others' },
}
/** 형식 칸 글: `PDF, WORD`, 없으면 `-`. */
export function formatsText(lang: MailLang, formats: readonly string[]): string {
  return formats.length ? formats.map((f) => FORMAT_LABEL[lang][f] ?? f).join(', ') : '-'
}

/** 칸 하나: PO 가 하나면 내용만, 여럿이면 `PO번호: 내용` 을 줄바꿈으로. */
const cell = (pos: readonly PurchaseOrderRow[], value: (po: PurchaseOrderRow) => string): string =>
  pos.length === 1
    ? esc(value(pos[0]!))
    : `<span style="display:inline-block;line-height:1.7;">${pos.map((po) => `${esc(po.poCode)}: ${esc(value(po))}`).join('<br>')}</span>`

const uniq = (xs: readonly string[]) => [...new Set(xs.filter(Boolean))]

/** 국문 서명 이름은 글자 사이를 띄운다 (`김 재 윤`) — 양식 그대로. */
const spacedKo = (name: string) => (/^[가-힣]{2,4}$/.test(name) ? name.split('').join(' ') : name)

export interface MailFacts {
  pos: readonly PurchaseOrderRow[]
  customer: string
  sender: MailSender
  originalFormats: readonly string[]
  workspaceFormats: readonly string[]
  logoUrl: string
}

/*
 * 국문 제목의 작업 종류. 영문 제목(`workEng`)과 달리 **코드를 그대로 이어 붙이고 있었다** —
 * 번역가에게 "…까지 WORK_000002 요청" 이라는 제목의 메일이 나갔다는 뜻이다. 위 `MailNames` 주석이
 * 바로 그 사고를 막으려고 적혀 있는데 이 한 줄만 그 길을 비껴갔다.
 */
const workKo = (pos: readonly PurchaseOrderRow[], names: MailNames) =>
  uniq(pos.map((p) => (p.poWorkCode?.trim() ? names.nameKo('WORK', p.poWorkCode.trim()) : ''))).join('/') || '번역'

export function requestMailSubject(lang: MailLang, f: MailFacts, names: MailNames): string {
  const pos = f.pos
  const translator = pos[0]?.poTranName?.trim() || ''
  if (lang === 'ko') {
    const deadlines = uniq(pos.map((p) => deadlineKoShort(p.poEday, p.poEdayTime))).join(', ')
    return `(라이온코리아) ${translator} 번역가님 - ${deadlines}까지 ${workKo(pos, names)} 요청 (${f.customer || '-'})`
  }
  const work = uniq(pos.map((p) => (p.poWorkCode?.trim() ? names.workEng(p.poWorkCode.trim()) : ''))).join('/') || 'Translation'
  const pm = f.sender.nameEng?.trim() || f.sender.name?.trim() || ''
  return `(LioNKorea) ${work} Request_${pos.map((p) => p.poCode).join('/')}_${pm}_${f.customer || '-'}`
}

export function requestMailBody(lang: MailLang, template: string, f: MailFacts, names: MailNames): string {
  const pos = f.pos
  const s = f.sender
  const lname = (code: string | null) => (code ? (lang === 'en' ? names.langEng(code) : names.nameKo('LANG', code)) : '?')
  const fields: Record<string, string> = {
    translator: esc(pos[0]?.poTranName?.trim() || ''),
    pmName: esc(lang === 'en' ? s.nameEng?.trim() || s.name?.trim() || '' : s.name?.trim() || ''),
    languages: cell(pos, (p) => (p.poSlang || p.poElang ? `${lname(p.poSlang)} → ${lname(p.poElang)}` : '-')),
    volume: cell(pos, (p) => {
      const n = num(p.poVolume)
      if (n === '-' || lang === 'en') return n
      const unit = p.poUnitCode?.trim()
      return `${n} ${unit ? names.nameKo('UNIT', unit) : '단어수'}`
    }),
    deadline: cell(pos, (p) => (lang === 'en' ? deadlineEn(p.poEday, p.poEdayTime) : deadlineKo(p.poEday, p.poEdayTime))),
    originalFormats: `<span data-neotms-field="originalFormats">${esc(formatsText(lang, f.originalFormats))}</span>`,
    workspaceFormats: `<span data-neotms-field="workspaceFormats">${esc(formatsText(lang, f.workspaceFormats))}</span>`,
    sigName: esc(lang === 'en' ? s.nameEng?.trim() || s.name?.trim() || '' : spacedKo(s.name?.trim() || '')),
    sigPosition: esc(s.position?.trim() || 'PM'),
    sigPhone: esc(s.phone?.trim() || '-'),
    sigEmail: esc(s.email?.trim() || '-'),
    logoUrl: esc(f.logoUrl),
  }
  const body = template.replace(/\{\{(\w+)\}\}/g, (all, key: string) => fields[key] ?? all)
  // L10N 역할은 고정 L10N 서명만 (팀장님 2026-12-17)
  return s.l10n ? replaceSignatureTable(body, lang === 'en' ? 'Thank you. :)' : '드림', l10nSignatureHtml(f.logoUrl)) : body
}

/** 보내기 전에 편집용 표시만 걷어 낸다 — 받는 사람에게는 필요 없는 속성. */
export const cleanForSend = (html: string): string => html.replace(/\sdata-neotms-field="[^"]*"/g, '')

/** 같은 번역가인지 가르는 열쇠 — 번역가 id, 없으면 이름. */
export const translatorKey = (po: PurchaseOrderRow): string => po.translatorId ?? `name:${po.poTranName?.trim() ?? ''}`

/** 고른 PO 들이 한 번역가의 것인가. */
export const sameTranslator = (pos: readonly PurchaseOrderRow[]): boolean => new Set(pos.map(translatorKey)).size <= 1
