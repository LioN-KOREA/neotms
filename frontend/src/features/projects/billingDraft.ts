/**
 * 프로젝트 [청구·정산] 탭의 입력 상태 (팀장님 2026-12-04, db/026).
 *
 *   * 청구: 청구 유형(세금계산서 발행·나라빌 청구·현금영수증 발행) / 발행일 / 청구액 — 줄을 여러 개 둘 수 있다.
 *   * 정산: 정산 유형(카드결제·계좌송금) / 정산일 / 정산액 — 같은 모양.
 *   * 유형을 고르면 그 줄의 금액은 남은 잔액 전부로 채워진다(고칠 수 있음). 금액은 잔액 안에서만 — 넘으면 잔액으로 줄인다.
 *   * 잔액이 0 이면 줄 추가를 막는다.
 * 금액은 공급가(원화). 청구·정산할 금액 = 매출액 − 선결제 소진액.
 * 가져오는 것이 없다(DOM·API 없음) — 서버 쪽 테스트가 그대로 시험한다.
 */

export type BillingKind = 'bill' | 'settle'

export interface DraftLine {
  /** '' = 유형을 고르지 않은 줄 (저장하지 않는다). */
  method: string
  day: string
  /** 쉼표 없는 숫자 글자. */
  amount: string
  /** 청구요청 처리로 생긴 줄 (db/027) — 저장해도 이어지게 그대로 들고 다닌다. */
  requestId?: string | null
}

export interface DraftPart {
  lines: DraftLine[]
}

export interface BillingDraft {
  bill: DraftPart
  settle: DraftPart
}

export interface SavedLine {
  kind: string
  method: string
  day: string | null
  amount: string | null
  requestId?: string | null
}

const emptyLine = (): DraftLine => ({ method: '', day: '', amount: '' })
const round2 = (n: number) => Math.round(n * 100) / 100
const num = (t: string) => Number(t.replace(/,/g, '')) || 0
const text = (n: number) => String(round2(n))

/** 저장된 줄 → 입력 상태. 금액이 없는 줄(옛 '전액')은 청구·정산할 금액 전부로. */
export function draftFromLines(lines: readonly SavedLine[], due: number): BillingDraft {
  const part = (kind: BillingKind): DraftPart => {
    const mine = lines.filter((l) => l.kind === kind)
    return {
      lines:
        mine.length > 0
          ? mine.map((l) => ({
              method: l.method,
              day: l.day ?? '',
              amount: l.amount === null || l.amount === '' ? text(due) : text(Number(l.amount)),
              ...(l.requestId ? { requestId: l.requestId } : {}),
            }))
          : [emptyLine()],
    }
  }
  return { bill: part('bill'), settle: part('settle') }
}

/** 유형을 고른 줄의 금액 합. */
export function partSum(part: DraftPart, except?: number): number {
  return round2(part.lines.reduce((a, l, i) => a + (l.method && i !== except ? num(l.amount) : 0), 0))
}

/** 합계와 잔액. */
export function partTotals(part: DraftPart, due: number): { amount: number; left: number } {
  const amount = partSum(part)
  return { amount, left: round2(due - amount) }
}

/** `i` 번째 줄에 적을 수 있는 가장 큰 금액 = 청구·정산할 금액 − 다른 줄의 합. */
export function lineMax(part: DraftPart, i: number, due: number): number {
  return Math.max(0, round2(due - partSum(part, i)))
}

/** 유형을 바꾼다 — 고르지 않은 상태에서 고르면 금액을 남은 잔액 전부로, '' 로 되돌리면 날짜·금액을 비운다. */
export function setMethod(part: DraftPart, i: number, method: string, due: number): DraftPart {
  return {
    lines: part.lines.map((l, j) => {
      if (j !== i) return l
      if (!method) return emptyLine()
      return { ...l, method, amount: l.method ? l.amount : text(lineMax(part, i, due)) }
    }),
  }
}

/** 금액을 적는다 — 잔액(그 줄에 적을 수 있는 최대)을 넘으면 최대로 줄인다. */
export function setAmount(part: DraftPart, i: number, amount: string, due: number): DraftPart {
  const max = lineMax(part, i, due)
  const v = amount.replace(/,/g, '').trim()
  const fixed = v !== '' && Number(v) > max ? text(max) : v
  return { lines: part.lines.map((l, j) => (j === i ? { ...l, amount: fixed } : l)) }
}

/** 줄을 더할 수 있는지 — 잔액이 남아 있을 때만. */
export function canAddLine(part: DraftPart, due: number): boolean {
  return partTotals(part, due).left > 0
}

export function addLine(part: DraftPart): DraftPart {
  return { lines: [...part.lines, emptyLine()] }
}

export function removeLine(part: DraftPart, i: number): DraftPart {
  const lines = part.lines.filter((_, j) => j !== i)
  return { lines: lines.length > 0 ? lines : [emptyLine()] }
}

/** 입력 상태 → 저장할 줄. 유형을 고르지 않은 줄은 빠진다. 금액이 숫자가 아니거나 합이 넘치면 `{ error }`. */
export function linesFromDraft(
  d: BillingDraft,
  due: number,
): { kind: BillingKind; method: string; day: string | null; amount: string | null; requestId?: string | null }[] | { error: string } {
  const out: { kind: BillingKind; method: string; day: string | null; amount: string | null; requestId?: string | null }[] = []
  for (const kind of ['bill', 'settle'] as const) {
    const word = kind === 'bill' ? '청구액' : '정산액'
    for (const l of d[kind].lines) {
      if (!l.method) continue
      const t = l.amount.replace(/,/g, '').trim()
      if (!/^\d{1,16}(\.\d{1,2})?$/.test(t)) return { error: `${word}을 숫자로 적어 주세요.` }
      out.push({ kind, method: l.method, day: l.day || null, amount: t, ...(l.requestId ? { requestId: l.requestId } : {}) })
    }
    if (partSum(d[kind]) > due + 0.001) return { error: `${word} 합계가 청구·정산할 금액보다 큽니다.` }
  }
  return out
}

/** 청구·정산할 금액 = 매출액 − 선결제 소진액 (0 아래로 내려가지 않음). */
export function dueOf(salesTotal: string | number, prepayCovered: string | number): number {
  return Math.max(0, round2(Number(salesTotal) - Number(prepayCovered)))
}

/** 서버 청구·정산 응답에서 청구·정산할 금액. */
export function dueOfBilling(b: { salesTotal: string; prepayCovered: string }): number {
  return dueOf(b.salesTotal, b.prepayCovered)
}

/* ── 확정한 줄 표 (팀장님 2026-12-07) — 입력란은 새로 적을 때만, [확인] 을 누르면 바로 저장되어 표로 간다. ── */

/** 빈 입력 상태 (청구·정산 모두 빈 줄 하나). */
export function emptyDraft(): BillingDraft {
  return { bill: { lines: [emptyLine()] }, settle: { lines: [emptyLine()] } }
}

/** 유형을 고른 입력 줄이 있는지 — [확인] 을 누르지 않고 닫으려 할 때 묻는다. */
export function hasUnconfirmed(d: BillingDraft, kind?: BillingKind): boolean {
  const kinds: BillingKind[] = kind ? [kind] : ['bill', 'settle']
  return kinds.some((k) => d[k].lines.some((l) => !!l.method))
}

/** 저장된 줄의 금액 — 금액이 없는 옛 '전액' 줄은 청구·정산할 금액 전부. */
export function savedAmount(l: SavedLine, due: number): number {
  return l.amount === null || l.amount === '' ? due : round2(Number(l.amount))
}

/** 저장된 줄들의 합. */
export function savedSum(lines: readonly SavedLine[], due: number): number {
  return round2(lines.reduce((a, l) => a + savedAmount(l, due), 0))
}

/**
 * 줄마다 일부/전체 — 앞줄부터 누적해서 청구·정산할 금액에 닿는 줄부터 '전체', 그 전은 '일부' (팀장님 2026-12-07).
 * 청구할 금액이 0 이면 모두 '전체'.
 */
export function lineStates(lines: readonly SavedLine[], due: number): ('일부' | '전체')[] {
  let sum = 0
  return lines.map((l) => {
    sum = round2(sum + savedAmount(l, due))
    return sum >= due - 0.005 ? '전체' : '일부'
  })
}

/** [확인] — 입력한 줄을 저장된 줄 뒤에 붙인 전체 목록. 고른 줄이 없거나 금액이 틀리면 `{ error }`. */
export function confirmLines(
  saved: readonly SavedLine[],
  kind: BillingKind,
  part: DraftPart,
  due: number,
): SavedLine[] | { error: string } {
  const left = Math.max(0, round2(due - savedSum(saved.filter((l) => l.kind === kind), due)))
  const word = kind === 'bill' ? '청구' : '정산'
  const draft: BillingDraft = { bill: { lines: [] }, settle: { lines: [] }, [kind]: part }
  const made = linesFromDraft(draft, left)
  if ('error' in made) return made
  if (made.length === 0) return { error: `${word} 유형을 골라 주세요.` }
  if (made.some((l) => !(Number(l.amount) > 0))) return { error: `${word}액을 적어 주세요.` }
  return [...saved.map((l) => ({ ...l })), ...made]
}
