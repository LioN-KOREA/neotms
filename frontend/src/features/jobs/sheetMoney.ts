/**
 * 영업 업무 워크시트에서 물량·단가·할인액을 고칠 때의 작업 금액 (팀장님 2026-12-04).
 *
 * 작업 창(JobFormModal)과 같은 계산을 한 작업에 대해서만 한다:
 *   합계(공급가액) = 액면 물량 × 단가 − 할인 (고정가격이면 단가 칸이 금액, 무료면 0)
 *   원화 금액 = 합계 (원화 작업만), 세액 = 공급가액의 10% 원 미만 반올림 (영세율 원화는 0)
 *
 * 시트에서 고치지 않는 작업 — 작업 창에서 고친다:
 *   * 비언어 작업 (물량·단가가 없다)
 *   * 외화 작업 (환율·정산 여부가 얽힌다)
 *   * 부가세 포함 단가 작업 (포함 총액을 역산한다)
 * 금액 칸(합계)은 시트에서 직접 고치지 않는다 — 늘 위 계산의 결과다.
 * 가져오는 것이 없다(DOM·API 없음) — 서버 쪽 테스트가 그대로 시험한다.
 */
import { centsText, lineSubtotal, toCents, type PriceMode } from './targetPricing'
import { vatOf } from './vat'

/** 계산에 필요한 작업 값 (JobRow 의 일부). */
export interface SheetMoneyJob {
  jobType?: string | null
  jobSlang?: string | null
  coinCode?: string | null
  jobPriceVatIncl?: boolean | null
  jobVolume?: string | null
  jobRawVolume?: string | null
  jobBasis?: string | null
  jobPrice?: string | null
  jobPriceMode?: string | null
  jobPriceDis?: string | null
  jobPriceVat?: string | null
  jobPriceKsum?: string | null
}

export type SheetMoneyKey = 'salesVolume' | 'salesPrice' | 'salesDis'

export interface SheetMoneyPatch {
  jobVolume?: string | null
  jobRawVolume?: string | null
  jobPrice?: string | null
  jobPriceDis?: string | null
  jobPriceSum: string
  jobPriceKsum: string
  jobPriceVat: string
}

/** 이 작업을 시트에서 고칠 수 없으면 그 이유. 고칠 수 있으면 null. */
export function sheetMoneyBlock(job: SheetMoneyJob, linguistic: boolean): string | null {
  if (!linguistic) return '비언어 작업의 금액은 작업 창에서 고칩니다.'
  if ((job.coinCode ?? 'KRW').trim().toUpperCase() !== 'KRW') return '외화 작업의 금액은 작업 창에서 고칩니다.'
  if (job.jobPriceVatIncl) return '부가세 포함 단가 작업의 금액은 작업 창에서 고칩니다.'
  return null
}

const plain = (v: string | null | undefined) => (v ?? '').replace(/,/g, '').trim()

/**
 * 고친 칸 하나를 반영한 저장 값. `value` 는 쉼표 없는 숫자 글자('' 이면 비움 — 할인은 0, 물량·단가는 0).
 * 계산할 수 없으면 `{ error }`.
 */
export function sheetMoneyPatch(
  job: SheetMoneyJob,
  linguistic: boolean,
  key: SheetMoneyKey,
  value: string,
): SheetMoneyPatch | { error: string } {
  const blocked = sheetMoneyBlock(job, linguistic)
  if (blocked) return { error: blocked }
  const v = plain(value)
  if (toCents(v) === null) return { error: `'${value}' 는 숫자가 아닙니다.` }
  if (v.startsWith('-')) return { error: '음수는 넣을 수 없습니다.' }

  const mode = ((job.jobPriceMode as PriceMode | null) ?? 'unit') as PriceMode
  let face = plain(job.jobVolume)
  let price = plain(job.jobPrice)
  let dis = plain(job.jobPriceDis)
  const out: Partial<SheetMoneyPatch> = {}
  if (key === 'salesVolume') {
    face = v
    out.jobVolume = v || null
    // 기준이 1(단어당·글자당)이면 원래 물량도 같은 값 — 아니면 원래 물량은 그대로 두고 액면만 고친다(작업 창의 '손으로 고친 액면').
    const basis = Number(plain(job.jobBasis) || '1')
    if (basis === 1) out.jobRawVolume = v || null
  } else if (key === 'salesPrice') {
    price = v
    out.jobPrice = v || null
  } else {
    dis = v
    out.jobPriceDis = v && toCents(v) !== 0n ? v : null
  }
  const sub = lineSubtotal(face, price, mode)
  if (sub === null) return { error: '물량·단가를 계산할 수 없습니다.' }
  const disCents = toCents(dis) ?? 0n
  const sum = sub - disCents
  if (sum < 0n) return { error: '할인액이 금액보다 큽니다.' }
  // 영세율 원화(외화였다가 원화로 환산한 작업) — 세액 0 이 저장돼 있고 금액이 있는 작업은 세액을 계속 0 으로.
  const zeroRated = toCents(job.jobPriceVat) === 0n && (toCents(job.jobPriceKsum) ?? 0n) !== 0n && job.jobPriceVat !== null && job.jobPriceVat !== undefined
  const vat = zeroRated ? 0n : vatOf(sum)
  return { ...out, jobPriceSum: centsText(sum), jobPriceKsum: centsText(sum), jobPriceVat: centsText(vat) }
}
