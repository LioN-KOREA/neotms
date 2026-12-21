/**
 * 견적서 내용과 계산 (팀장님 2026-12-01) — 화면·PDF·XLSX 가 함께 쓴다. React 없는 순수 함수.
 *
 * 양식은 `LioNKOREA_견적서_샘플.xlsx` 그대로다.
 *   - 품목 줄: 서비스 항목 · 언어 · 마감일 · 페이지 · 단가 · 금액(= 페이지 × 단가).
 *   - 아래: 합계(금액 합) → 절사(작업 할인액 합) → 공급가액(합계 − 절사) → 부가세(공급가액의 10%, 원화만)
 *     → 총합계(공급가액 + 부가세).
 *   - 자동 칸(금액·합계·절사·공급가액·부가세·총합계)은 손으로 적을 수도 있다. 적으면 그 값을 쓰고(override),
 *     그 아래 칸들은 그 값으로 다시 계산한다. 비우면 다시 자동.
 *   - 서비스 항목 · 언어 · 마감일은 바로 윗줄과 같으면 칸을 합친다.
 */
import type { CustomerContact, JobRow } from '../../apis/neotms.types'
import { codeText, type CodeText } from '../../apis/neotms.codes'

export interface QuoteLine {
  item: string
  lang: string
  deadline: string
  volume: string
  price: string
  /** 손으로 적은 금액. null 이면 페이지 × 단가. */
  amount: string | null
  /** 단가·금액이 부가세 포함 (팀장님 2026-12-02, db/023) — 단가 옆에 'VAT 포함', 아래 합계에서 세액을 역산. */
  vatIncl?: boolean
}

/** 손으로 적은 아래 칸들 — 없으면 자동. */
export interface QuoteOverrides {
  volume?: string
  sum?: string
  discount?: string
  supply?: string
  vat?: string
  total?: string
}

export interface QuoteDoc {
  v: 1
  issueDay: string
  delivery: string
  payMethod: string
  terms: string
  company: string
  customer: string
  customerPhone: string
  customerEmail: string
  staff: string
  staffPhone: string
  staffEmail: string
  /** 통화 — 원화(KRW)만 부가세가 붙는다. */
  coin: string
  lines: QuoteLine[]
  /** 절사 자동값 — 고른 작업들의 할인액 합 (만들 때 정해진다). */
  discountAuto: string
  /** 그중 부가세 포함 단가 작업의 할인액 합 (db/023) — 포함 금액에서 빼고 역산한다. */
  discountInclAuto?: string
  overrides: QuoteOverrides
  payInfo: string
  note: string
  /** 만들 때 고른 작업 (참고용). */
  jobIds: string[]
  /** 만들 때 작업의 견적 관련 값 — 다시 열 때 작업이 바뀌었는지 본다 (팀장님 2026-12-01). */
  jobKeys?: Record<string, string>
}

/** 회사 고정 정보 — 샘플 그대로. */
export const COMPANY = {
  bizNo: '119-86-74800',
  name: '㈜라이온코리아',
  ceo: '이 경 민',
  address: '서울특별시 금천구 디지털로9길 68,\n대륭포스트타워5차 508호',
  fax: '02-861-8440',
} as const

export const DEFAULT_PAY_INFO = '은행명       기업은행 (Industrial Bank of Korea)\n계좌정보:    943-002444-01-019\n예금주       ㈜ 라이온코리아'
export const DEFAULT_NOTE =
  '※ 견적 산출 기준\n한국어 > 다국어 800자(공백포함) = 1페이지\n다국어 > 한/다국어 250단어 = 1페이지\n중국/일본어 > 한/다국어 700자(공백포함) = 1페이지'

/* -------------------------------------------------------------------------- */
/* 숫자                                                                        */
/* -------------------------------------------------------------------------- */

/** 칸 글자 → 수. 쉼표·공백은 무시, 비었거나 수가 아니면 null. */
export function num(text: string | null | undefined): number | null {
  const t = (text ?? '').replace(/[,\s]/g, '')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}
const round2 = (n: number) => Math.round(n * 100) / 100
/** 보이는 모양 — 천 단위 쉼표, 소수는 둘째 자리까지 (0 이면 '-' 아닌 '0'). */
export function money(n: number | null): string {
  if (n === null) return ''
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

const WEEK_KO = ['일', '월', '화', '수', '목', '금', '토'] as const
/** 마감일: `12/05(금)`, 비었으면 '추후 협의'. 날짜에는 시간대가 없다 — UTC 로 요일을 구한다. */
export function deadlineText(day: string | null | undefined): string {
  const [y, m, d] = (day ?? '').slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return '추후 협의'
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}(${WEEK_KO[w] ?? ''})`
}

/* -------------------------------------------------------------------------- */
/* 계산                                                                        */
/* -------------------------------------------------------------------------- */

export interface QuoteTotals {
  amounts: number[]
  volume: number
  sum: number
  discount: number
  supply: number
  vat: number
  total: number
  /** 부가세 포함 줄이 있어 공급가액·부가세를 역산했는지 (엑셀은 그때 수식 대신 값). */
  inclusive: boolean
}

export const lineAuto = (l: QuoteLine): number => round2((num(l.volume) ?? 0) * (num(l.price) ?? 0))
export const lineAmount = (l: QuoteLine): number => (l.amount !== null && num(l.amount) !== null ? num(l.amount)! : lineAuto(l))

export function quoteTotals(doc: QuoteDoc): QuoteTotals {
  const o = doc.overrides
  const pick = (v: string | undefined, auto: number) => (v !== undefined && num(v) !== null ? num(v)! : auto)
  const amounts = doc.lines.map(lineAmount)
  const volume = pick(o.volume, round2(doc.lines.reduce((s, l) => s + (num(l.volume) ?? 0), 0)))
  const sum = pick(o.sum, round2(amounts.reduce((s, a) => s + a, 0)))
  const discount = pick(o.discount, num(doc.discountAuto) ?? 0)
  const krw = doc.coin === 'KRW'
  /*
   * 부가세 포함 단가 줄 (팀장님 2026-12-02, db/023) — 그 줄들의 금액(− 그 작업들의 할인)은 이미 부가세를 품고 있다.
   * 그 몫은 홈택스처럼 공급가액 = round(포함 ÷ 1.1), 세액 = 포함 − 공급가액 으로 나누고, 나머지 줄은 지금처럼 10%.
   */
  const inclAmt = krw ? round2(doc.lines.reduce((s, l, i) => s + (l.vatIncl ? amounts[i]! : 0), 0)) : 0
  const inclusive = inclAmt !== 0
  const inclNet = round2(inclAmt - Math.min(num(doc.discountInclAuto) ?? 0, discount))
  const inclSupply = Math.round((inclNet * 10) / 11)
  const inclVat = inclusive ? round2(inclNet - inclSupply) : 0
  const supply = pick(o.supply, round2(sum - discount - inclVat))
  // 홈택스 방식 — 공급가액의 10% 원 미만 반올림 (작업 부가세와 같은 규칙, jobs/vat.ts). 외화는 영세율.
  const vat = pick(o.vat, krw ? (inclusive ? Math.round((supply - inclSupply) * 0.1) + inclVat : Math.round(supply * 0.1)) : 0)
  const total = pick(o.total, round2(supply + vat))
  return { amounts, volume, sum, discount, supply, vat, total, inclusive }
}

/* -------------------------------------------------------------------------- */
/* 칸 합치기                                                                   */
/* -------------------------------------------------------------------------- */

export const MERGE_KEYS = ['item', 'lang', 'deadline'] as const
export type MergeKey = (typeof MERGE_KEYS)[number]

/**
 * 열마다 줄별 rowSpan — 바로 윗줄과 글이 같으면(빈 칸은 제외) 위 칸에 합친다.
 * 값: 0 = 위 칸에 합쳐져 그리지 않음, n ≥ 1 = 그 칸이 n 줄을 차지.
 */
export function mergeSpans(lines: readonly QuoteLine[], key: MergeKey): number[] {
  const out = lines.map(() => 1)
  let head = 0
  for (let i = 1; i < lines.length; i++) {
    const v = lines[i]![key].trim()
    if (v && v === lines[head]![key].trim()) {
      out[head]! += 1
      out[i] = 0
    } else head = i
  }
  return out
}

/* -------------------------------------------------------------------------- */
/* 만들기                                                                      */
/* -------------------------------------------------------------------------- */

export interface QuoteSeed {
  project: { cusCodeName: string | null; cusMgrName: string | null; prjName: string | null; customerContactId?: string | null }
  /** 프로젝트 고객사의 담당자들 — 프로젝트에 정한 담당자를 찾아 이름·연락처·이메일을 채운다. */
  contacts?: readonly CustomerContact[]
  jobs: readonly JobRow[]
  me: { name: string | null; position: string | null; phone: string | null; email: string | null } | null
  today: string
  /**
   * 코드 → 이름. 언어쌍·업무 분류 칸에 쓴다.
   *
   * ## 이 견적서는 **글자를 저장한다**
   *
   * `QuoteDoc.lines[].lang` 은 만들 때 한 번 계산되어 문서에 박히고, 그 뒤로 다시 계산되지
   * 않는다(담당자가 고칠 수 있는 칸이기 때문이다). 그래서 코드값을 그대로 넣으면
   * `LANG_000001 → LANG_000002` 가 **고객사에게 나간 문서 안에 남고**, 나중에 이 함수를 고쳐도
   * 이미 만든 견적서는 낫지 않는다 — 다시 만드는 수밖에 없다.
   *
   * 다른 화면의 코드 칸은 그릴 때마다 새로 읽으므로 고치면 그 순간 나아지지만, 이 칸만은 그렇지
   * 않다. 필수 필드로 둔 이유다.
   */
  names: CodeText
}

/** 작업 한 줄 — 물량·단가가 없고 합계만 있는 작업(비언어 등)은 금액을 그 합계로. */
export function lineOfJob(j: JobRow, prjName: string | null, names: CodeText): QuoteLine {
  const incl = !!j.jobPriceVatIncl && (j.coinCode || 'KRW') === 'KRW'
  return incl
    ? { ...lineOfJobBase(j, prjName, names, true), vatIncl: true }
    : lineOfJobBase(j, prjName, names, false)
}

function lineOfJobBase(j: JobRow, prjName: string | null, names: CodeText, incl: boolean): QuoteLine {
  /*
   * 서비스 항목 옆의 언어 칸 — 언어쌍이 있으면 그것, 없으면(MICE·IMC) 업무 분류.
   *
   * 셋 다 `sys_code` 코드값이므로 이름으로 바꾼다. `?` 는 한쪽만 정해진 작업에서 쓰던 표식 그대로
   * 둔다 — 견적서에 빈 칸을 두는 것보다 "아직 안 정해졌다" 가 읽히는 쪽이 낫다.
   */
  const lang =
    j.jobSlang || j.jobElang
      ? names.pair(j.jobSlang, j.jobElang, { missing: '?' })
      : names.name(j.jobCategory)
  const vol = num(j.jobVolume)
  const price = num(j.jobPrice)
  const plain = (n: number | null) => (n === null ? '' : String(round2(n)))
  // 부가세 포함 작업의 저장된 합계는 공급가액 — 포함 금액은 공급가액 + 세액.
  const sum = incl && num(j.jobPriceSum) !== null ? round2(num(j.jobPriceSum)! + (num(j.jobPriceVat) ?? 0)) : num(j.jobPriceSum)
  // 고정가격 작업 (팀장님 2026-12-02): 페이지 = 액면 물량, 단가는 비우고, 금액 = 고정가격(단가 칸에 적힌 금액).
  if (j.jobPriceMode === 'fixed') {
    return { item: j.jobName?.trim() || prjName?.trim() || '', lang, deadline: deadlineText(j.jobEday), volume: plain(vol), price: '', amount: price === null ? null : String(round2(price)) }
  }
  return {
    item: j.jobName?.trim() || prjName?.trim() || '',
    lang,
    deadline: deadlineText(j.jobEday),
    // 페이지 = 작업의 액면 물량(jobVolume).
    volume: plain(vol),
    price: plain(price),
    // 물량 × 단가에 할인이 섞이지 않은 '금액' 이 원칙 — 둘 다 없을 때만 작업 합계를 그대로 쓴다.
    amount: vol === null || price === null ? (sum === null ? null : String(round2(sum + (num(j.jobPriceDis) ?? 0)))) : null,
  }
}

/** 고른 작업 순서 — 작업 그룹, 그 안에서 작업 코드 순. */
export function sortJobs(jobs: readonly JobRow[]): JobRow[] {
  return [...jobs].sort((a, b) => (a.jobGroup ?? '~').localeCompare(b.jobGroup ?? '~') || a.jobCode.localeCompare(b.jobCode))
}

/** 견적서에 들어가는 작업 값 — 이 값이 바뀌면 '작업이 바뀌었다' 고 본다. */
export function jobKey(j: JobRow): string {
  const base = [j.jobName, j.jobSlang, j.jobElang, j.jobCategory, j.jobVolume, j.jobPrice, j.jobPriceDis, j.jobPriceSum, j.jobEday, j.coinCode]
  // 부가세 포함 표시는 켜진 작업만 더한다 — 예전 견적서의 키가 그대로 맞게.
  return JSON.stringify(j.jobPriceVatIncl ? [...base, 'vatIncl'] : base)
}

/**
 * 견적서를 만든 뒤 바뀐 작업 — 값이 달라졌거나 지워진 작업의 코드 (팀장님 2026-12-01: 다시 열 때 재생성 안내).
 * `complete` 가 거짓이면(작업 목록을 다 불러오지 않음) 목록에 없는 작업은 지운 것으로 치지 않는다.
 */
export function changedJobs(doc: QuoteDoc, jobs: readonly JobRow[], complete: boolean): string[] {
  const keys = doc.jobKeys
  if (!keys) return []
  const byId = new Map(jobs.map((j) => [j.id, j]))
  const out: string[] = []
  for (const [id, key] of Object.entries(keys)) {
    const j = byId.get(id)
    if (!j) {
      if (complete) out.push('(삭제된 작업)')
    } else if (jobKey(j) !== key) out.push(j.jobCode)
  }
  return out
}

/**
 * 프로젝트에 정한 업체 담당자 (팀장님 2026-12-02) — 연결된 담당자(customerContactId), 없으면 같은 이름의 담당자.
 * 고객사 담당자 목록에 없으면 null.
 */
export function projectContact(
  project: { cusMgrName: string | null; customerContactId?: string | null },
  contacts: readonly CustomerContact[] | undefined,
): CustomerContact | null {
  const list = contacts ?? []
  const byId = project.customerContactId ? list.find((c) => c.id === project.customerContactId) : undefined
  if (byId) return byId
  const name = project.cusMgrName?.trim()
  return name ? (list.find((c) => (c.name ?? '').trim().toLowerCase() === name.toLowerCase()) ?? null) : null
}

/** 견적서 고객 칸 — 이름 + 직책, 연락처·핸드폰 둘 다, 이메일 (팀장님 2026-12-02). */
export function contactQuoteFields(c: CustomerContact): Pick<QuoteDoc, 'customer' | 'customerPhone' | 'customerEmail'> {
  return {
    customer: [c.name?.trim(), c.position?.trim()].filter(Boolean).join(' '),
    customerPhone: [c.phone?.trim(), c.mobile?.trim()].filter(Boolean).join(' / '),
    customerEmail: c.email?.trim() ?? '',
  }
}

export function newQuoteDoc(seed: QuoteSeed): QuoteDoc {
  const jobs = sortJobs(seed.jobs)
  const contact = projectContact(seed.project, seed.contacts)
  const coins = new Set(jobs.map((j) => j.coinCode || 'KRW'))
  const me = seed.me
  return {
    v: 1,
    issueDay: seed.today,
    delivery: 'E-Mail',
    payMethod: '세금계산서',
    terms: 'N/A',
    company: seed.project.cusCodeName?.trim() ?? '',
    // 프로젝트 담당자가 고객사 담당자 목록에 있으면 그 정보로, 이름만 적혀 있으면 이름만, 없으면 빈칸.
    ...(contact ? contactQuoteFields(contact) : { customer: seed.project.cusMgrName?.trim() ?? '', customerPhone: '', customerEmail: '' }),
    staff: [me?.name?.trim(), me?.position?.trim()].filter(Boolean).join(' '),
    staffPhone: me?.phone?.trim() ?? '',
    staffEmail: me?.email?.trim() ?? '',
    coin: coins.size === 1 ? [...coins][0]! : 'KRW',
    lines: jobs.map((j) => lineOfJob(j, seed.project.prjName, seed.names)),
    discountAuto: String(round2(jobs.reduce((s, j) => s + (num(j.jobPriceDis) ?? 0), 0))),
    discountInclAuto: String(round2(jobs.reduce((s, j) => s + (j.jobPriceVatIncl ? (num(j.jobPriceDis) ?? 0) : 0), 0))),
    overrides: {},
    payInfo: DEFAULT_PAY_INFO,
    note: DEFAULT_NOTE,
    jobIds: jobs.map((j) => j.id),
    jobKeys: Object.fromEntries(jobs.map((j) => [j.id, jobKey(j)])),
  }
}

/** 목록에 보일 이름 — 첫 서비스 항목(+ 외 n건). */
export function quoteTitle(doc: QuoteDoc): string {
  const items = [...new Set(doc.lines.map((l) => l.item.trim()).filter(Boolean))]
  if (items.length === 0) return '견적서'
  return items.length === 1 ? items[0]! : `${items[0]!} 외 ${String(items.length - 1)}건`
}

/** 저장해 둔 doc 을 읽을 때 빠진 칸을 채운다 (앞으로 칸이 늘어도 옛 견적서가 열리게). */
export function normalizeDoc(raw: Partial<QuoteDoc> | null | undefined): QuoteDoc {
  /*
   * `jobs` 가 비어 있으므로 줄이 하나도 만들어지지 않고, 따라서 `names` 는 쓰이지 않는다 —
   * 빈 해석기를 넘긴다. 여기서 진짜 코드 목록을 요구하면 저장된 견적서를 여는 길에
   * `useCodes` 가 끼어들게 되고, 이 함수는 리액트 밖에서도 불린다.
   */
  const base = newQuoteDoc({ project: { cusCodeName: null, cusMgrName: null, prjName: null }, jobs: [], me: null, today: '', names: codeText(undefined) })
  const r = raw ?? {}
  return {
    ...base,
    ...r,
    lines: Array.isArray(r.lines) ? r.lines.map((l) => ({ ...lineOfBlank(), ...l })) : [],
    overrides: { ...(r.overrides ?? {}) },
    jobIds: Array.isArray(r.jobIds) ? r.jobIds : [],
    v: 1,
  }
}
export const lineOfBlank = (): QuoteLine => ({ item: '', lang: '', deadline: '', volume: '', price: '', amount: null })

/** 파일 이름 — `견적서_고객사_발행일`. */
export function quoteFileBase(doc: QuoteDoc): string {
  return ['견적서', doc.company, doc.issueDay].map((p) => p.replace(/[\\/:*?"<>|]/g, '').trim().replace(/\s+/g, '_')).filter(Boolean).join('_')
}
