/**
 * MICE PO 등록 (팀장님 2026-12-10, db/042) — 줄 모양·검사·저장 내용. 화면은 MicePoModal.tsx.
 *   대분류 / 소분류 / 지출일자 / 협력업체 / 지출내역 / 지출금액(부가세 포함) / 공제방식 / 공제 후 금액 / 결제방식 / 지출자명
 * 한 줄 = PO 하나 (IMC PO 와 같다). 공제 계산은 IMC 와 같은 deduct (부가세 공제 = 공급가).
 * 3.3%·8.8% 는 세액만 계산하고 공제 후 금액 = 지출금액 (miceDeduct, 팀장님 2026-12-24).
 * (jest 가 바로 읽으므로 '@/' import 를 쓰지 않는다.)
 */
import type { PurchaseOrderRow } from '../../apis/neotms.types'
import { normalizeAmount, normalizeDay } from '../payment/settlePaste'
import { centsToText, deductFromRate, deductRate, keptTax, miceDeduct, toCents, type DeductKind } from '../imc/imc'

/** 결제방식 목록 — 그 밖의 글은 '직접 입력'. 처음엔 비어 있고, 비면 저장되지 않는다. */
export const MICE_PAY_METHODS = ['계좌이체', '법인카드'] as const

export interface MiceLine {
  poId?: string
  major: string
  minor: string
  /** 보이는 날짜 글 — 칸을 떠나면 yyyy.mm.dd. */
  day: string
  iso?: string
  vendor: string
  memo: string
  /** 지출금액(부가세 포함) 글. */
  amount: string
  kind: DeductKind
  pay: string
  /** 결제방식을 '직접 입력' 으로 치는 중. */
  payCustom: boolean
  spender: string
  /** 여러 PO 수정 창(작업별 구역)에서 이 줄의 작업 (팀장님 2026-12-10). */
  jobId?: string
}

/** 공제방식 기본 = 부가세 공제. 지출자명 기본 = 작성자. */
export function blankMiceLine(spender: string): MiceLine {
  return { major: '', minor: '', day: '', vendor: '', memo: '', amount: '', kind: 'vat', pay: '', payCustom: false, spender }
}

/** 지출자명·공제방식만 있는 줄은 빈 줄로 본다. */
export function isBlankMiceLine(l: MiceLine): boolean {
  return ![l.major, l.minor, l.day, l.vendor, l.memo, l.amount, l.pay].some((v) => v.trim())
}

/** yyyy-mm-dd → yyyy.mm.dd */
export function dotDay(iso: string): string {
  return iso.replace(/-/g, '.')
}

/** 날짜 글 읽기 — 어떤 모양이든(normalizeDay). 해가 없으면 올해. */
export function readMiceDay(text: string, year = new Date().getFullYear()): string | null {
  const t = text.trim()
  if (!t) return null
  return normalizeDay(t.replace(/^(\d{4})\.(\d{1,2})\.(\d{1,2})\.?$/, '$1-$2-$3'), year)
}

/** 칸을 떠날 때 — 읽히면 yyyy.mm.dd 로, 못 읽으면 그대로(빨간 표시). */
export function withMiceDay(l: MiceLine, text: string): MiceLine {
  const iso = readMiceDay(text)
  return iso ? { ...l, day: dotDay(iso), iso } : { ...l, day: text, iso: undefined }
}

export function miceLineIso(l: MiceLine): string | null {
  if (l.iso && dotDay(l.iso) === l.day) return l.iso
  return readMiceDay(l.day)
}

/** 결제방식 글 → 목록 값이면 그대로, 아니면 직접 입력. */
export function payFromText(text: string): { pay: string; payCustom: boolean } {
  const t = text.trim()
  const hit = MICE_PAY_METHODS.find((m) => m === t || m.replace(/\s/g, '') === t.replace(/\s/g, ''))
  return hit ? { pay: hit, payCustom: false } : { pay: t, payCustom: t !== '' }
}

/** 줄 금액(센트)과 공제 결과. 금액이 없으면 null. */
export function miceLineCalc(l: MiceLine) {
  const a = toCents(normalizeAmount(l.amount) ?? '')
  return a === null ? null : { amount: a, ...miceDeduct(a, l.kind, l.iso) }
}

export function miceLineFromPo(p: PurchaseOrderRow): MiceLine {
  const iso = p.poMoneyDay ?? p.poSday ?? ''
  const pay = payFromText(p.poPayMethod ?? '')
  return {
    poId: p.id,
    jobId: p.jobId,
    major: p.poMajor ?? '',
    minor: p.poSubtask ?? '',
    ...(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? { day: dotDay(iso), iso } : { day: iso }),
    vendor: p.poVendor ?? '',
    memo: p.poName ?? '',
    amount: p.poTaxSum ?? p.poPriceSum ?? '',
    kind: deductFromRate(p.poTax),
    ...pay,
    spender: p.poSpender ?? '',
  }
}

/** 검사 — 저장할 줄과 첫 문제. 결제방식이 빈 줄 번호(빨간 표시용)도 돌려준다. */
export function checkMiceLines(lines: readonly MiceLine[]) {
  const rows: { line: MiceLine; day: string; amount: bigint }[] = []
  const noPay: number[] = []
  let problem: string | null = null
  lines.forEach((l, i) => {
    if (isBlankMiceLine(l)) return
    const n = String(i + 1)
    const day = miceLineIso(l)
    const c = miceLineCalc(l)
    if (!l.pay.trim()) noPay.push(i)
    if (problem) return
    if (!day) problem = `${n}행: 지출일자를 읽을 수 없습니다 (예: 1210, 2026.12.10).`
    else if (!c || c.amount <= 0n) problem = `${n}행: 지출금액을 넣어 주세요.`
    else if (!l.pay.trim()) problem = `${n}행: 결제방식을 골라 주세요.`
    else rows.push({ line: l, day, amount: c.amount })
  })
  if (!problem && rows.length === 0) problem = '등록할 줄이 없습니다.'
  return { rows, problem, noPay }
}

/** PO 저장 내용 (po_type 'MICE'). */
export function micePoInput(
  l: MiceLine,
  day: string,
  amount: bigint,
  ctx: { orig?: PurchaseOrderRow; jobCategory?: string | null; moneyState: string | null; content: string | null },
) {
  const c = miceDeduct(amount, l.kind, day)
  const kept = keptTax(ctx.orig, l.kind, amount, day)
  const after = kept?.after ?? centsToText(c.after)
  const t = (v: string) => v.trim() || null
  return {
    poName: t(l.memo),
    poWorkCode: ctx.orig?.poWorkCode ?? '기타',
    poType: 'MICE',
    poCategory: ctx.jobCategory ?? ctx.orig?.poCategory ?? null,
    poMajor: t(l.major),
    poSubtask: t(l.minor),
    poVendor: t(l.vendor),
    poPayMethod: t(l.pay),
    poSpender: t(l.spender),
    translatorId: ctx.orig?.translatorId ?? null,
    poCoinCode: 'KRW',
    poCoinRate: null,
    poPriceSum: after,
    poPriceKsum: after,
    poTax: kept?.rate ?? deductRate(l.kind, day),
    poTaxPrice: kept?.tax ?? centsToText(c.tax),
    poTaxSum: centsToText(amount),
    poSday: day,
    poEday: day,
    poMoneyDay: day,
    poMoneyState: ctx.moneyState,
    poContent: ctx.content,
  }
}
