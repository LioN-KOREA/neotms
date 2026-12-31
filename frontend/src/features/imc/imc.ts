/**
 * IMC 사용자 화면 공용 계산 (팀장님 2026-12-07, db/031).
 *
 * - 프로젝트 분야 'IMC' — PRJCAT 안에서 **이름이** IMC 인 코드(dev 는 F4). 환경마다 코드 값이 달라도 맞게 이름으로 찾는다.
 * - 세부작업 합계 — 액면 예산(공급가/포함가 입력)·실 예산(공급가)·차액.
 * - IMC PO 공제 — 미공제 / 부가세 공제 / 3.3% 공제, 홈택스 방식.
 *
 * 금액은 모두 센트(원 × 100) bigint — `features/jobs/vat.ts` 와 같다.
 */
import type { CodeRow, JobSubtask } from '../../apis/neotms.types'
import { todayKst } from '../../shared/utils/format'
import { splitInclusive, vatOf } from '../jobs/vat'

/** PRJCAT 중 이름이 `name` 인 코드(대소문자 무시). 없으면 null. */
export function fieldCodeByName(codes: readonly CodeRow[] | undefined, name: string): string | null {
  const want = name.trim().toUpperCase()
  const row = (codes ?? []).find((r) => r.codeParent === 'PRJCAT' && (r.codeName ?? r.code).trim().toUpperCase() === want)
  return row?.code ?? null
}

/** PRJCAT 중 이름이 'IMC' 인 코드. 없으면 null. */
export function imcFieldCode(codes: readonly CodeRow[] | undefined): string | null {
  return fieldCodeByName(codes, 'IMC')
}

/**
 * 프로젝트 창 모양 (팀장님 2026-12-08) — [번역 ⇄] 토글 탭으로 번역 → IMC → MICE 를 돌아가며 고른다.
 * MICE 는 아직 전용 창이 없어 IMC 창과 같다(총괄PM 여러 명). 분야 기본값은 같은 이름의 PRJCAT 코드.
 */
export type ProjectKind = 'translation' | 'imc' | 'mice'
export const PROJECT_KINDS: readonly ProjectKind[] = ['translation', 'imc', 'mice']
export const PROJECT_KIND_LABEL: Record<ProjectKind, string> = { translation: '번역', imc: 'IMC', mice: 'MICE' }

/** 다음 모양 — 번역 → IMC → MICE → 번역. */
export function nextProjectKind(kind: ProjectKind): ProjectKind {
  return PROJECT_KINDS[(PROJECT_KINDS.indexOf(kind) + 1) % PROJECT_KINDS.length]!
}

/** 그 모양의 분야 기본 코드 (PRJCAT 이름 '번역'·'IMC'·'MICE'). 없으면 null. */
export function kindFieldCode(kind: ProjectKind, codes: readonly CodeRow[] | undefined): string | null {
  return fieldCodeByName(codes, PROJECT_KIND_LABEL[kind])
}

/** 저장된 분야로 처음 모양 정하기 — IMC 면 IMC, MICE 면 MICE, 나머지는 번역. */
export function kindOfField(prjField: string | null | undefined, codes: readonly CodeRow[] | undefined): ProjectKind {
  const f = (prjField ?? '').trim()
  if (!f) return 'translation'
  if (f === kindFieldCode('imc', codes) || f.toUpperCase() === 'IMC') return 'imc'
  if (f === kindFieldCode('mice', codes) || f.toUpperCase() === 'MICE') return 'mice'
  return 'translation'
}

/** 분야가 IMC 인 프로젝트인가 — 견적서 생성·인계 버튼을 숨긴다. */
export function isImcProject(prjField: string | null | undefined, codes: readonly CodeRow[] | undefined): boolean {
  const code = imcFieldCode(codes)
  return !!prjField && (prjField === code || prjField.trim().toUpperCase() === 'IMC')
}

/* -------------------------------------------------------------------------- */
/* 금액 글자 ↔ 센트                                                             */
/* -------------------------------------------------------------------------- */

/** '1,234.5' → 123450n. 비었거나 숫자가 아니면 null. */
export function toCents(text: string | null | undefined): bigint | null {
  const t = (text ?? '').replace(/,/g, '').trim()
  if (!/^-?\d+(\.\d{1,2})?$/.test(t)) return null
  const neg = t.startsWith('-')
  const [w, f = ''] = t.replace('-', '').split('.')
  const v = BigInt(w!) * 100n + BigInt((f + '00').slice(0, 2))
  return neg ? -v : v
}

/** 123450n → '1234.5' (서버로 보내는 글자 — 쉼표 없음). */
export function centsToText(c: bigint): string {
  const neg = c < 0n
  const a = neg ? -c : c
  const w = a / 100n
  const f = a % 100n
  const frac = f === 0n ? '' : `.${f.toString().padStart(2, '0').replace(/0$/, '')}`
  return `${neg ? '-' : ''}${w.toString()}${frac}`
}

/* -------------------------------------------------------------------------- */
/* 세부작업                                                                     */
/* -------------------------------------------------------------------------- */

/** 액면 예산의 공급가 — 포함가로 넣었으면 홈택스 방식으로 공급가를 낸다. */
export function faceSupply(s: Pick<JobSubtask, 'face' | 'faceVatIncl'>): bigint | null {
  const c = toCents(s.face)
  if (c === null) return null
  return s.faceVatIncl ? splitInclusive(c).supply : c
}

/** 실 예산의 공급가 — 포함가로 넣었으면(팀장님 2026-12-08) 홈택스 방식으로 공급가를 낸다. */
export function realSupply(s: Pick<JobSubtask, 'real' | 'realVatIncl'>): bigint | null {
  const c = toCents(s.real)
  if (c === null) return null
  return s.realVatIncl ? splitInclusive(c).supply : c
}

/** 차액 = 액면 예산(공급가) − 실 예산(공급가). 둘 중 하나라도 비면 null. */
export function subtaskDiff(s: JobSubtask): bigint | null {
  const f = faceSupply(s)
  const r = realSupply(s)
  return f === null || r === null ? null : f - r
}

export type SubtaskTotals = { face: bigint; real: bigint; diff: bigint }

/** 공급가 기준 합계. */
export function subtaskTotals(rows: readonly JobSubtask[]): SubtaskTotals {
  let face = 0n
  let real = 0n
  for (const r of rows) {
    face += faceSupply(r) ?? 0n
    real += realSupply(r) ?? 0n
  }
  return { face, real, diff: face - real }
}

/** 공급가 → 부가세 포함가 (공급가 + 세액, 원 미만 반올림). 보기 토글용. */
export function withVat(supply: bigint): bigint {
  return supply + vatOf(supply)
}

/** 화면에 보일 세부작업 — MICE 계산 칸 설정 줄(kind 'calc')은 뺀다 (2026-12-10). */
export function visibleSubtasks(rows: readonly JobSubtask[] | null | undefined): JobSubtask[] {
  return (rows ?? []).filter((r) => r.kind !== 'calc')
}

/** 빈 줄인가 (저장할 때 뺀다). */
export function isBlankSubtask(s: JobSubtask): boolean {
  return !s.major.trim() && !s.minor.trim() && !(s.face ?? '').trim() && !(s.real ?? '').trim()
}

/* -------------------------------------------------------------------------- */
/* IMC PO 공제 (팀장님 2026-12-07 — 홈택스 방식)                                 */
/* -------------------------------------------------------------------------- */

/** 'etc' = 8.8% 공제(기타소득) — MICE 만: PO 와 PO 없는 지출 줄 (팀장님 2026-12-24·29). */
export type DeductKind = 'none' | 'vat' | 'wht' | 'etc'

export const DEDUCT_KINDS: readonly { value: DeductKind; label: string; rate: string }[] = [
  { value: 'none', label: '미공제', rate: '0' },
  { value: 'vat', label: '부가세 공제', rate: '10' },
  { value: 'wht', label: '3.3% 공제', rate: '3.3' },
]

/** MICE PO 의 공제 분류 — IMC 목록에 8.8% 가 더 있다. */
export const MICE_DEDUCT_KINDS: readonly { value: DeductKind; label: string; rate: string }[] = [...DEDUCT_KINDS, { value: 'etc', label: '8.8% 공제', rate: '8.8' }]

/**
 * 붙여넣은 글 → 공제 분류 (팀장님 2026-12-10). 목록 항목 글이면(띄어쓰기·'%' 무시) 그 항목, 아니면 null.
 * 예: '부가세 공제'·'부가세공제'·'부가세' → vat, '3.3% 공제'·'3.3%'·'3.3' → wht, '미공제'·'공제 없음' → none.
 */
export function deductFromText(text: string): DeductKind | null {
  const t = text.replace(/[\s%]/g, '')
  if (!t) return null
  if (t === '미공제' || t === '공제없음' || t === '없음') return 'none'
  if (t === '부가세공제' || t === '부가세' || t === 'VAT공제') return 'vat'
  if (t === '3.3공제' || t === '3.3' || t === '2.2공제' || t === '2.2' || t === '원천공제' || t === '3.3원천' || t === '2.2원천') return 'wht'
  if (t === '8.8공제' || t === '8.8' || t === '8.8원천') return 'etc'
  return null
}

/** 저장된 po_tax(율) → 공제 분류. */
export function deductFromRate(rate: string | number | null | undefined): DeductKind {
  const n = Number(rate ?? 0)
  if (Math.abs(n - 10) < 1e-9) return 'vat'
  if (Math.abs(n - 3.3) < 1e-9 || Math.abs(n - 2.2) < 1e-9) return 'wht'
  if (Math.abs(n - 8.8) < 1e-9) return 'etc'
  return 'none'
}

/** 사업소득 원천징수 세율이 바뀌는 날 — 이 날 **지급분부터** 2.2% (경영지원부 2026-12-31). 서버 purchase-orders/NeotmsWht.ts 와 짝. */
export const WHT_CHANGE_DAY = '2027-01-01'

/** 지급일(yyyy-mm-dd) → 세율. 지급일이 비어 있으면 오늘. */
export const whtRate = (day: string | null | undefined, today: string = todayKst()): '2.2' | '3.3' => ((day || today).slice(0, 10) >= WHT_CHANGE_DAY ? '2.2' : '3.3')

/** 보이는 세율 — 저장된 po_tax 가 원천징수율이면 그것, 아니면 지급일로. */
export const shownWhtRate = (stored: string | number | null | undefined, day: string | null | undefined): '2.2' | '3.3' =>
  Number(stored) === 2.2 ? '2.2' : Number(stored) === 3.3 ? '3.3' : whtRate(day)

/** 공제 분류 이름 — 원천징수는 세율을 넣어서. */
export const deductName = (kind: DeductKind, rate: '2.2' | '3.3'): string =>
  kind === 'wht' ? `${rate}% 공제` : (MICE_DEDUCT_KINDS.find((d) => d.value === kind)?.label ?? '')

/** 그 지급일의 선택 목록 — value 는 같고 원천징수의 이름·율만 다르다. */
export const deductChoices = (list: typeof DEDUCT_KINDS, day: string | null | undefined) =>
  list.map((d) => (d.value === 'wht' ? { ...d, label: deductName('wht', whtRate(day)), rate: whtRate(day) } : d))

/** 저장할 po_tax. */
export const deductRate = (kind: DeductKind, day: string | null | undefined): string =>
  kind === 'wht' ? whtRate(day) : (MICE_DEDUCT_KINDS.find((d) => d.value === kind)?.rate ?? '0')

/**
 * 지출금액(공제 전) → 세액·공제 후 금액.
 *
 * - 미공제: 세액 0, 공제 후 = 지출금액.
 * - 부가세 공제: 지출금액을 부가세 포함가로 보고 공급가액 = round(지출 ÷ 1.1)(원 미만 반올림),
 *   세액 = 지출 − 공급가액, 공제 후 = 공급가액. (홈택스 2023년 말 이후 방식 — vat.ts 와 같다)
 * - 원천징수(사업소득): 소득세 = 지출 × 3%(2027-01-01 지급분부터 2%) 의 10원 미만 절사, 지방소득세 = 소득세 × 10% 의 10원 미만 절사.
 *   소액부징수는 없다(2024-07 부터). 세액 = 소득세 + 지방소득세, 공제 후 = 지출 − 세액. day = 지급일(비면 오늘).
 * - 8.8% 공제(기타소득): 지급액 125,000원 이하면 0(과세최저한), 아니면 소득세 = 지출 × 8%, 지방소득세 = 소득세 × 10% (각각 10원 미만 절사).
 */
export function deduct(amount: bigint, kind: DeductKind, day: string | null | undefined): { tax: bigint; after: bigint; incomeTax: bigint; localTax: bigint } {
  if (kind === 'vat') {
    const { supply, vat } = splitInclusive(amount)
    return { tax: vat, after: supply, incomeTax: 0n, localTax: 0n }
  }
  if (kind === 'wht' && amount > 0n) {
    const floor10 = (cents: bigint): bigint => (cents / 1000n) * 1000n // 10원 = 1000센트 미만 절사
    const incomeTax = floor10((amount * (whtRate(day) === '2.2' ? 2n : 3n)) / 100n)
    const localTax = floor10(incomeTax / 10n)
    const tax = incomeTax + localTax
    return { tax, after: amount - tax, incomeTax, localTax }
  }
  if (kind === 'etc' && amount > OTHER_INCOME_FLOOR) {
    const floor10 = (cents: bigint): bigint => (cents / 1000n) * 1000n
    const incomeTax = floor10((amount * 8n) / 100n)
    const localTax = floor10(incomeTax / 10n)
    const tax = incomeTax + localTax
    return { tax, after: amount - tax, incomeTax, localTax }
  }
  return { tax: 0n, after: amount, incomeTax: 0n, localTax: 0n }
}

/** 기타소득 과세최저한 — 지급액 125,000원(센트) 이하는 떼지 않는다. */
export const OTHER_INCOME_FLOOR = 12_500_000n

/**
 * MICE PO 공제 (팀장님 2026-12-24) — 3.3%·8.8% 는 세액을 계산해 보여 주되,
 * '공제 후 금액'(PO 비용·원가)은 지출금액 그대로. 부가세 공제·미공제는 deduct 와 같다.
 */
export function miceDeduct(amount: bigint, kind: DeductKind, day: string | null | undefined) {
  const c = deduct(amount, kind, day)
  return kind === 'wht' || kind === 'etc' ? { ...c, after: amount } : c
}

/** 저장된 PO 의 금액(지출금액)·분류·지출일자가 그대로면 저장된 세율·세액·공제 후 금액. 아니면 null(다시 계산). */
export function keptTax(
  orig: { poTax?: string | null; poTaxPrice?: string | null; poTaxSum?: string | null; poPriceSum?: string | null; poMoneyDay?: string | null } | undefined,
  kind: DeductKind,
  amount: bigint,
  day: string,
): { rate: string; tax: string; after: string } | null {
  if (!orig || orig.poTaxSum == null || orig.poTaxPrice == null || orig.poPriceSum == null) return null
  if (deductFromRate(orig.poTax) !== kind || toCents(orig.poTaxSum) !== amount || (orig.poMoneyDay ?? '').slice(0, 10) !== day) return null
  return { rate: orig.poTax ?? '0', tax: orig.poTaxPrice, after: orig.poPriceSum }
}
