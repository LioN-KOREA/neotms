/**
 * 부가세(세액) 계산 (팀장님 2026-11-30, db/017_job_vat.sql).
 *
 * 홈택스와 같은 방식으로 한다 — 2023년 말부터 홈택스는 합계(부가세 포함)에서 공급가액을 낼 때
 * **원 미만 반올림** 하고, 세액은 합계 − 공급가액이다(그 전에는 버림이었다). 그래서
 *
 * - 부가세 포함금액에서: 공급가액 = round(포함금액 ÷ 1.1), 세액 = 포함금액 − 공급가액
 *   (예: 10,000 → 9,091 + 909, 20,000 → 18,182 + 1,818)
 * - 공급가액에서: 세액 = round(공급가액 × 10%)
 *
 * 금액은 모두 센트(원 × 100) 단위 bigint — `targetPricing.ts` 와 같다. 세액·공급가액은 원 단위로 떨어진다.
 * 원화(KRW) 작업만 세액이 있다. 외화와, 외화였다가 원화로 환산한 작업은 영세율이다.
 */

/** 공급가액(센트)의 세액(센트) — 10% 원 미만 반올림. */
export function vatOf(supply: bigint): bigint {
  // supply/10 을 원 단위로 반올림: (supply + 500) / 1000 * 100 (양수 기준).
  const neg = supply < 0n
  const a = neg ? -supply : supply
  const v = ((a + 500n) / 1000n) * 100n
  return neg ? -v : v
}

/** 부가세 포함금액(센트)을 공급가액·세액으로 — 홈택스 방식. */
export function splitInclusive(total: bigint): { supply: bigint; vat: bigint } {
  // 공급가액(원) = round(total센트 × 10 / 11 / 100) = floor((20·total + 1100) / 2200) — 정수만으로 정확히.
  const neg = total < 0n
  const a = neg ? -total : total
  const won = (20n * a + 1100n) / 2200n
  const supply = (neg ? -won : won) * 100n
  return { supply, vat: total - supply }
}

/**
 * 작업마다의 세액. 합계 세액이 정해졌으면(부가세 포함금액 세팅) 끝전은 첫 작업에서 맞춘다 —
 * 할인 끝수가 첫 작업에 가는 것과 같다(`planJobs`).
 */
export function splitVat(sums: readonly bigint[], total?: bigint | null): bigint[] {
  const each = sums.map((s) => vatOf(s))
  if (total === undefined || total === null || each.length === 0) return each
  const natural = each.reduce((a, b) => a + b, 0n)
  each[0] = each[0]! + (total - natural)
  return each
}
