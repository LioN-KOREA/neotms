/**
 * 청구 요청 메일 양식 (팀장님 2026-12-07). 가져오는 것이 없다 — 서버 쪽 테스트(jest)가 그대로 시험한다.
 *
 *   안녕하세요, [이름] [직위]입니다.
 *   아래와 같이 [청구방식] 발행(세금계산서·현금영수증)/청구(나라빌)/(카드결제는 없음) 요청드리니 확인해주시기 바랍니다.
 *   • 프로젝트 코드 / • 프로젝트 매출액 '공급가액 / 부가세포함가' / • 발행·청구·결제 요청액 / (발행·결제요청일 — 적었을 때만) / (• 비고 — 메모가 있을 때만)
 *   추가 문의사항이나 … / 감사합니다. / - [이름] 드림 / [서명]
 *
 * 서명은 의뢰메일 국문 양식(requestMail.ko.html)의 서명 표를 그대로 잘라 쓴다 — 양식 글을 인자로 받는다.
 */

/** '2026-12-14' → '2026-12-14(월)'. 날짜에는 시간대가 없어 UTC 로 요일을 구한다 (의뢰메일 deadlineKo 와 같은 모양). */
const dayWithWeekday = (day: string): string => {
  const [y, m, d] = day.split('-').map(Number)
  if (!y || !m || !d) return day
  return `${day}(${'일월화수목금토'[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? ''})`
}

export interface BillingMailSender {
  name: string | null
  position: string | null
  phone: string | null
  email: string | null
  /** L10N 역할이면 서명은 고정 L10N 서명만 (팀장님 2026-12-17). */
  l10n?: boolean
}

export interface BillingMailFacts {
  method: string
  prjCode: string
  customer: string
  /** 프로젝트 매출액 (공급가 합). */
  salesTotal: number
  /** 프로젝트 매출 부가세 (작업 세액 합) — 매출액 줄의 부가세포함가 (팀장님 2026-12-07). */
  salesVat: number
  /** 요청액 (공급가). */
  amount: number
  /** 요청액의 부가세 — 요청액 줄의 부가세포함가 (팀장님 2026-12-07). */
  amountVat: number
  /** 영세율 요청 (팀장님 2026-12-17) — 요청액 줄에 공급가액만 적는다. */
  vatZero?: boolean
  dueDay: string | null
  memo: string | null
  sender: BillingMailSender
}

export const escHtml = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const won = (n: number) => `${n.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}원`

/**
 * 방식에 붙는 말 — 세금계산서·현금영수증은 발행, 나라빌은 청구, 카드결제는 없음(요청액 줄은 결제).
 * `title` 은 메일 제목 [] 안 — 세금계산서 발행 요청 / 나라빌 청구 요청 / 카드결제 확인 요청 / 현금영수증 발행 요청.
 */
export function methodVerb(method: string): { phrase: string; amountWord: string; dayWord: string; title: string } {
  if (method === '나라빌') return { phrase: '나라빌 청구', amountWord: '청구 요청액', dayWord: '청구요청일', title: '나라빌 청구 요청' }
  if (method === '카드결제') return { phrase: '카드결제', amountWord: '결제 요청액', dayWord: '결제요청일', title: '카드결제 확인 요청' }
  return { phrase: `${method} 발행`, amountWord: '발행 요청액', dayWord: '발행요청일', title: `${method} 발행 요청` }
}

/** 창의 날짜 칸 이름 — 카드결제는 결제요청일, 나머지는 발행요청일 (팀장님 2026-12-07). */
export const dueDayLabel = (method: string) => (method === '카드결제' ? '결제요청일' : '발행요청일')

/** 제목 — 세금계산서: '세금계산서 발행 - 라이온' (2026-12-17), 그 밖: '[나라빌 청구 요청] PRJ_000031 라이온 — 1,000,000원(공급가액)' (2026-12-07). */
export function billingMailSubject(f: Pick<BillingMailFacts, 'method' | 'prjCode' | 'customer' | 'amount'>): string {
  // 세금계산서는 '세금계산서 발행 - 업체명' (팀장님 2026-12-17). 나라빌·카드결제·현금영수증은 아래 기존 모양.
  if (f.method === '세금계산서') return `세금계산서 발행 - ${f.customer}`.replace(/\s+/g, ' ').trim()
  return `[${methodVerb(f.method).title}] ${f.prjCode} ${f.customer} — ${won(f.amount)}(공급가액)`.replace(/\s+/g, ' ').trim()
}

/** 청구 요청 메일 제목 앞의 '[법인명] ' (팀장님 2026-12-24 — 프로젝트에 설정된 법인). */
export function withCorpTag(subject: string, corp: string | null | undefined): string {
  // '(주)' 는 뺀다 — 팀장님 예시: [워드캣], [라이온코리아].
  const name = corp?.replace('(주)', '').trim()
  return name ? `[${name}] ${subject}` : subject
}

/** 비고 기본값 (팀장님 2026-12-24) — 세금계산서 요청만, 고객사 담당자 메일이 있을 때. */
export function billingMemoDefault(method: string, name: string | null | undefined, email: string | null | undefined): string {
  const mail = email?.trim()
  if (method !== '세금계산서' || !mail) return ''
  return `세금계산서 발행 메일 주소: ${name?.trim() ?? ''} <${mail}>`.replace(':  <', ': <')
}

const P = 'font-family:&quot;맑은 고딕&quot;,sans-serif;font-size:14px;line-height:1.6;margin:0;'
const para = (html: string) => `<p style="${P}">${html}</p>`
const blank = para('<br>')
/** 블릿 줄은 굵게 (팀장님 2026-12-07). */
const bullet = (label: string, value: string) => para(`<b>•&nbsp;${escHtml(label)}: ${escHtml(value).replace(/\n/g, '<br>')}</b>`)
const withVat = (supply: number, vat: number) => `${won(supply)}(공급가액) / ${won(supply + vat)}(부가세포함가)`


/**
 * L10N 역할 메일 서명 (팀장님 2026-12-17) — L10N 사용자가 보내는 모든 메일은 이름·직함을 채우지 않고 이 고정 서명만 쓴다.
 * 로고는 `public/l10n-sign-logo.png` (팀장님이 주신 sign_162163_6816_1736237237.jpg). 하이웍스 서명 표를 그대로 옮겼다.
 */
const L10N_LOGO_FILE = 'l10n-sign-logo.png'
const SIG_FONT = 'font-family:&quot;맑은 고딕&quot;,sans-serif;'
const sigLabel = (t: string) => `<p style="margin:0;"><span style="font-family:Arial;font-size:12px;color:rgb(255,165,0);font-weight:700;">${t}</span></p>`
const sigText = (t: string, size = '8.5pt') => `<p style="margin:0;"><span style="${SIG_FONT}font-size:${size};color:rgb(0,0,0);">${t}</span></p>`

export function l10nSignatureHtml(logoUrl: string): string {
  const logo = logoUrl.replace(/[^/]*$/, L10N_LOGO_FILE)
  const cell = 'color:rgb(0,0,0);text-align:left;vertical-align:top;padding:0;border:none;'
  const row = (label: string, value: string) =>
    `<tr><td style="${cell}width:64px;">${sigLabel(label)}</td><td style="${cell}width:285px;">${value}</td></tr>`
  return (
    `<table style="border-collapse:collapse;width:577px;margin:5px;${SIG_FONT}font-size:16px;color:rgb(0,0,0);" data-template-id="0"><tbody>` +
    `<tr><td style="padding:5px;width:26px;border-top:4px solid rgb(255,172,0);border-bottom:1px solid rgb(0,0,0);" rowspan="5">&nbsp;</td>` +
    `<td style="padding:5px;width:200px;border-top:4px solid rgb(255,172,0);border-bottom:1px solid rgb(0,0,0);" rowspan="5"><img src="${escHtml(logo)}" width="164" height="110" alt="LioNKOREA" style="vertical-align:bottom;width:164px;height:110px;"></td>` +
    `<td style="padding:0;border-top:4px solid rgb(255,172,0);" colspan="2"><table style="border-collapse:collapse;width:332px;"><tbody><tr>` +
    `<td style="padding:5px;vertical-align:bottom;border:none;"><p style="margin:0;"><span style="${SIG_FONT}font-size:12px;font-weight:700;">Phoebe Jaeyeon Yu</span></p><p style="margin:0;"><span style="${SIG_FONT}font-size:12px;font-weight:700;">Paul Juon Kim</span></p><p style="margin:0;"><span style="${SIG_FONT}font-size:12px;font-weight:700;">Simon Donghyeok Im</span></p></td>` +
    `<td style="padding:5px;vertical-align:middle;border:none;"><p style="margin:0;line-height:1;"><span style="${SIG_FONT}font-size:11px;font-weight:700;">PM |&nbsp;Language Solutions</span></p></td>` +
    `</tr></tbody></table></td></tr>` +
    row('Phone:', sigText('+82-70-5096-0015 (Phoebe)') + sigText('+82-70-5096-0071 (Paul)') + sigText('+82-70-5138-0373&nbsp;(Simon)')) +
    row('E-mail:', `<p style="margin:0;"><a href="mailto:global@lion-korea.com" style="text-decoration:underline;color:rgb(22,63,199);"><span style="${SIG_FONT}font-size:8.5pt;color:rgb(0,0,0);">global@lion-korea.com</span></a></p>`) +
    row('Website:', sigText('www.lion-korea.com', '11px')) +
    `<tr><td style="${cell}width:64px;">${sigLabel('Address:')}</td><td style="${cell}width:285px;border-bottom:1px solid rgb(0,0,0);">${sigText('#508, Daerung Post Tower 5-cha, 68, Digital-ro 9-gil, Geumcheon-gu, Seoul, Republic of Korea', '11px')}</td></tr>` +
    `</tbody></table>`
  )
}

/** 본문 html 안에서 `marker` 뒤 첫 `<table` 부터 마지막 `</table>` 까지(서명 표)를 `signature` 로 바꾼다. 못 찾으면 그대로. */
export function replaceSignatureTable(html: string, marker: string, signature: string): string {
  const after = html.indexOf(marker)
  const start = after < 0 ? -1 : html.indexOf('<table', after)
  const end = html.lastIndexOf('</table>')
  if (start < 0 || end < start) return html
  return html.slice(0, start) + signature + html.slice(end + '</table>'.length)
}
/** 의뢰메일 국문 양식에서 서명 표만 잘라 칸을 채운다. 못 찾으면 ''. */
export function signatureHtml(template: string, sender: BillingMailSender, logoUrl: string): string {
  if (sender.l10n) return l10nSignatureHtml(logoUrl)
  const after = template.indexOf('드림')
  const start = after < 0 ? -1 : template.indexOf('<table', after)
  const end = template.lastIndexOf('</table>')
  if (start < 0 || end < start) return ''
  const name = sender.name?.trim() || ''
  const fields: Record<string, string> = {
    sigName: escHtml(/^[가-힣]{2,4}$/.test(name) ? name.split('').join(' ') : name),
    sigPosition: escHtml(sender.position?.trim() || ''),
    sigPhone: escHtml(sender.phone?.trim() || '-'),
    sigEmail: escHtml(sender.email?.trim() || '-'),
    logoUrl: escHtml(logoUrl),
  }
  return template.slice(start, end + '</table>'.length).replace(/\{\{(\w+)\}\}/g, (all, key: string) => fields[key] ?? all)
}

export function billingMailBody(f: BillingMailFacts, signature: string): string {
  const name = f.sender.name?.trim() || ''
  const position = f.sender.position?.trim() || ''
  const v = methodVerb(f.method)
  const lines = [
    para(escHtml(`안녕하세요, ${[name, position].filter(Boolean).join(' ')}입니다.`)),
    para(escHtml(`아래와 같이 ${v.phrase} 요청드리니 확인해주시기 바랍니다.`)),
    blank,
    bullet('프로젝트 코드', f.prjCode),
    bullet('프로젝트 매출액', withVat(f.salesTotal, f.salesVat)),
    bullet(v.amountWord, f.vatZero ? `${won(f.amount)}(공급가액 · 영세율)` : withVat(f.amount, f.amountVat)),
  ]
  // 발행·결제 요청일은 요일까지 — '2026-12-14(월)' (팀장님 2026-12-10, 의뢰메일 납기와 같은 모양)
  if (f.dueDay) lines.push(bullet(v.dayWord, dayWithWeekday(f.dueDay)))
  const memo = f.memo?.trim()
  if (memo) lines.push(bullet('비고', memo))
  lines.push(
    blank,
    para('추가 문의사항이나 요청사항이 있으시면 언제든 편히 말씀 주시기 바랍니다.'),
    blank,
    para('감사합니다.'),
    para(escHtml(`- ${name} 드림`)),
    blank,
  )
  return `<div style="font-family:&quot;맑은 고딕&quot;,sans-serif;font-size:14px;">${lines.join('')}${signature}</div>`
}

/* -------------------------------------------------------------------------- */
/* L10N 역할 — 세금계산서 발행 요청 메일 (팀장님 2026-12-17)                      */
/* -------------------------------------------------------------------------- */

/** 청구액 입력 기준 — 공급가 → 부·포 → 영세율 (팀장님 2026-12-17). 저장은 늘 공급가, 영세율이면 세액을 붙이지 않는다. */
export type BillingBasis = 'supply' | 'incl' | 'zero'

export interface L10nMailFacts {
  customer: string
  /** 발행요청일 'YYYY-MM-DD' — 없으면 메일에서 그 문장을 뺀다. */
  dueDay: string | null
  /** 오늘 'YYYY-MM-DD' — 발행요청일이 없을 때 제목의 월. */
  today: string
  basis: BillingBasis
  /** 요청액 (공급가). */
  amount: number
  /** 요청액의 부가세 (영세율이면 0). */
  amountVat: number
  contactName: string | null
  contactEmail: string | null
  /** 팀명·이름 — 보내는 사람. */
  team: string | null
  name: string | null
}

/** 'YYYY-MM-DD' → 월 숫자 (못 읽으면 null). */
const monthOf = (day: string | null): number | null => {
  const m = /^\d{4}-(\d{2})-\d{2}$/.exec(day ?? '')
  return m ? Number(m[1]) : null
}

/** 'YYYY-MM-DD' → 'mm/dd'. */
export const mmddOf = (day: string | null): string | null => {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(day ?? '')
  return m ? `${m[1]}/${m[2]}` : null
}

/** 제목 — '[세금계산서 발행 요청] {고객사명} - {당월: 12월}'. 월은 발행요청일의 월, 없으면 오늘의 월. */
export function l10nMailSubject(f: Pick<L10nMailFacts, 'customer' | 'dueDay' | 'today'>): string {
  const month = monthOf(f.dueDay) ?? monthOf(f.today) ?? new Date().getMonth() + 1
  return `[세금계산서 발행 요청] ${f.customer} - ${month}월`.replace(/\s+/g, ' ').trim()
}

/**
 * 본문 — 팀장님이 정한 양식 그대로.
 *   2. VAT 포함 유무: 영세율이면 '미포함', 그 외 '포함' / 영세율·공급가액 입력이면 '공급가액', 부가세 포함 입력이면 '부가세 포함' 금액.
 */
export function l10nMailBody(f: L10nMailFacts, signature = ''): string {
  /*
   * 한 팀만 쓴다. staff.mgr_team 은 여러 팀을 쉼표로 담을 수 있는데('MICE 1팀, MICE 2팀', 팀장님
   * 2026-12-31, 국장), 고객에게 나가는 메일에 '... 1팀, ... 2팀 홍길동입니다' 라고 적힐 수는 없다.
   * 첫 칸이 주 소속이다. 이 파일은 일부러 가져오는 것이 없어서(맨 위 주석) 여기서 직접 자른다
   * — 규칙 자체는 staff/teamSuggest 의 splitTeams 와 같다.
   */
  const team = (f.team ?? '').split(',')[0].trim()
  const name = f.name?.trim() || ''
  const zero = f.basis === 'zero'
  const shown = f.basis === 'incl' ? f.amount + f.amountVat : f.amount
  const amountLabel = f.basis === 'incl' ? '부가세 포함' : '공급가액'
  const contact = f.contactName?.trim() ? `${f.contactName.trim()}${f.contactEmail?.trim() ? ` <${f.contactEmail.trim()}>` : ''}` : '-'
  const day = mmddOf(f.dueDay)
  const lines = [
    para(escHtml('안녕하세요,')),
    para(escHtml(`${[team, name].filter(Boolean).join(' ')}입니다.`)),
    blank,
    para(escHtml('아래와 같이 세금계산서 발행 요청 드립니다.')),
    ...(day ? [para(escHtml(`발행 요청 일자는 ${day} 입니다.`))] : []),
    blank,
    para(escHtml('발행된 세금계산서 PDF 파일 첨부하시어 global@lion-korea.com로 회신 부탁드립니다.')),
    blank,
    para(escHtml(`1. 업체명: ${f.customer}`)),
    para(escHtml(`2. VAT 포함 유무: ${zero ? '미포함' : '포함'}, ${amountLabel} ${won(shown)}`)),
    para(escHtml(`3. 담당자: ${contact}`)),
    blank,
    para('감사합니다.'),
    para(escHtml(`${name} 드림`)),
  ]
  return `<div style="font-family:&quot;맑은 고딕&quot;,sans-serif;font-size:14px;">${lines.join('')}${signature ? blank + signature : ''}</div>`
}
