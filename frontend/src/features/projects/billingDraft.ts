/**
 * 프로젝트 [청구·정산] 탭의 입력 상태 (팀장님 2026-12-04, db/026).
 *
 *   * 청구 파트: 청구일 / 청구 여부(미청구·세금계산서 발행·나라빌 청구·현금영수증 발행) / 청구액 / 잔액
 *   * 정산 파트: 정산일 / 정산 여부(미정산·카드결제·계좌송금) / 정산액 / 잔액
 *   * '일부 청구'·'일부 정산' 에 체크하면 여러 줄 — 방식마다 금액을 나눠 적는다. 체크하지 않으면 한 줄, 금액은 전액.
 * 금액은 공급가(원화). 청구·정산할 금액 = 매출액 − 선결제 소진액.
 * 가져오는 것이 없다(DOM·API 없음) — 서버 쪽 테스트가 그대로 시험한다.
 */

export type BillingKind = 'bill' | 'settle'

export interface DraftLine {
  /** '' = 미청구 / 미정산 (일부가 아닐 때만). */
  method: string
  day: string
  /** 일부일 때 적는 금액(쉼표 없는 숫자 글자). 일부가 아니면 쓰지 않는다(전액). */
  amount: string
}

export interface DraftPart {
  partial: boolean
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
}

const emptyLine = (): DraftLine => ({ method: '', day: '', amount: '' })

/** 저장된 줄 → 입력 상태. 줄이 둘 이상이거나 금액이 적힌 줄이 있으면 '일부'. */
export function draftFromLines(lines: readonly SavedLine[]): BillingDraft {
  const part = (kind: BillingKind): DraftPart => {
    const mine = lines.filter((l) => l.kind === kind)
    const partial = mine.length > 1 || mine.some((l) => l.amount !== null && l.amount !== '')
    return {
      partial,
      lines:
        mine.length > 0
          ? mine.map((l) => ({ method: l.method, day: l.day ?? '', amount: l.amount === null ? '' : String(Number(l.amount)) }))
          : [emptyLine()],
    }
  }
  return { bill: part('bill'), settle: part('settle') }
}

/** 입력 상태 → 저장할 줄. 방식을 고르지 않은 줄은 빠진다. 금액이 숫자가 아니면 `{ error }`. */
export function linesFromDraft(d: BillingDraft): { kind: BillingKind; method: string; day: string | null; amount: string | null }[] | { error: string } {
  const out: { kind: BillingKind; method: string; day: string | null; amount: string | null }[] = []
  for (const kind of ['bill', 'settle'] as const) {
    const part = d[kind]
    const lines = part.partial ? part.lines : part.lines.slice(0, 1)
    for (const l of lines) {
      if (!l.method) continue
      let amount: string | null = null
      if (part.partial) {
        const t = l.amount.replace(/,/g, '').trim()
        if (!/^\d{1,16}(\.\d{1,2})?$/.test(t)) return { error: `${kind === 'bill' ? '청구액' : '정산액'}을 숫자로 적어 주세요.` }
        amount = t
      }
      out.push({ kind, method: l.method, day: l.day || null, amount })
    }
  }
  return out
}

/** 청구·정산할 금액 = 매출액 − 선결제 소진액 (0 아래로 내려가지 않음). */
export function dueOf(salesTotal: string | number, prepayCovered: string | number): number {
  return Math.max(0, round2(Number(salesTotal) - Number(prepayCovered)))
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** 한 파트의 금액 합과 잔액. 일부가 아니면 방식을 골랐을 때 전액(잔액 0). */
export function partTotals(part: DraftPart, due: number): { amount: number; left: number } {
  if (!part.partial) {
    const on = !!part.lines[0]?.method
    return { amount: on ? due : 0, left: on ? 0 : due }
  }
  const sum = part.lines.reduce((a, l) => a + (l.method ? Number(l.amount.replace(/,/g, '')) || 0 : 0), 0)
  return { amount: round2(sum), left: round2(due - sum) }
}

/** '일부' 를 켜거나 끈다. 켤 때 첫 줄에 방식이 있으면 그 줄의 금액을 남은 전액으로 채운다. */
export function togglePartial(part: DraftPart, on: boolean, due: number): DraftPart {
  if (on === part.partial) return part
  if (on) {
    const first = part.lines[0] ?? emptyLine()
    return { partial: true, lines: [{ ...first, amount: first.method && !first.amount ? String(due) : first.amount }] }
  }
  return { partial: false, lines: [{ ...(part.lines.find((l) => l.method) ?? part.lines[0] ?? emptyLine()), amount: '' }] }
}

/** 일부 줄을 하나 더 — 금액은 남은 잔액으로 채워 둔다. */
export function addLine(part: DraftPart, due: number): DraftPart {
  const left = partTotals(part, due).left
  return { ...part, lines: [...part.lines, { method: '', day: '', amount: left > 0 ? String(left) : '' }] }
}
