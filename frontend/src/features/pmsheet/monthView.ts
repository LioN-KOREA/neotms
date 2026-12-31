/**
 * 내 업무 [월별 라벨링] (팀장님 2026-12-31) — `buildEntries` 결과를 **보기만** 월별로 다시 묶는다.
 * 저장된 자리는 바꾸지 않으므로 끄면 원래 시트 그대로다.
 *
 *   * PM 은 인계일, 영업은 착수일 기준. 달 오름차순 → '날짜 없음' → 빈 줄 몇 개 → 구분선과 그 아래(그대로).
 *   * 별도관리 묶음은 시작 행의 달에 통째로 (아카이빙과 같은 규칙).
 *   * 지난 달은 처음에 접고, 이번 달·앞으로의 달·날짜 없음은 편다.
 *
 * 화면 코드를 가져오지 않는다 — jest 가 그대로 시험한다 (`sheetModel` 의 Entry 모양만 본다).
 */
export const NO_DATE = 'none'
/** 월 줄 id — 묶음 안의 월 머리행(`m:<행>`)과 겹치지 않게. */
export const monthLineId = (month: string) => `m:all-${month}`
export const monthOpenByDefault = (month: string, nowYm: string) => month === NO_DATE || month >= nowYm

type Role = { id: string; role: string }
type Body =
  | { kind: 'data'; row: { jobId: string }; label?: Role }
  | { kind: 'free'; id: string; values: Record<string, string>; label?: Role }
type Line = Body | { kind: 'month'; id: string; label: string; month?: string; open?: boolean }
type BodyOf<E extends Line> = Exclude<E, { kind: 'month' }>

interface MonthArgs<E extends Line> {
  /** 그 행의 기준 날짜 'YYYY-MM-DD' — 없으면 ''. */
  dateOf: (entry: BodyOf<E>) => string
  /** 적은 것이 있는 빈 줄 (직접 입력 줄). */
  hasContent: (entry: BodyOf<E>) => boolean
  /** 구분선 행 id 들. */
  dividerIds: ReadonlySet<string>
  /** 구분선 아래 작업 (필터 중에는 구분선이 없어 이것으로 가른다). */
  zoneJobs?: ReadonlySet<string>
  /** 위쪽에 남길 빈 줄 수. */
  blanks?: number
}

const idOf = (e: Body) => (e.kind === 'data' ? e.row.jobId : e.id)

/** 월 줄을 넣어 다시 늘어놓는다 (접기 전 — 모든 행이 들어 있다). */
export function arrangeByMonth<E extends Line>(entries: readonly E[], args: MonthArgs<E>): E[] {
  const body = (e: E) => e as BodyOf<E>
  const cut = entries.findIndex((e) => e.kind === 'free' && args.dividerIds.has(e.id))
  const head = cut < 0 ? entries : entries.slice(0, cut)
  const tail: E[] = cut < 0 ? [] : entries.slice(cut)

  interface Unit {
    items: E[]
    label: string | null
  }
  const units: Unit[] = []
  const blanks: E[] = []
  let pending: E[] = []
  for (const e of head) {
    const b = e as unknown as Line
    /* 묶음 안의 월 머리행은 바로 다음 행과 함께 간다. */
    if (b.kind === 'month') {
      pending.push(e)
      continue
    }
    if (b.kind === 'data' && args.zoneJobs?.has(b.row.jobId)) {
      tail.push(e)
      continue
    }
    const label = b.label?.id ?? null
    const last = units[units.length - 1]
    if (label && last?.label === label) last.items.push(...pending, e)
    else if (!label && b.kind === 'free' && !args.hasContent(body(e))) blanks.push(e)
    else units.push({ label, items: [...pending, e] })
    pending = []
  }

  const rows = (u: Unit) => u.items.filter((e) => (e as Line).kind !== 'month').map(body)
  const dated = units.map((unit, i) => {
    /* 묶음은 시작 행의 날짜, 없으면 날짜가 있는 첫 행. */
    const day = rows(unit).map((e) => args.dateOf(e)).find((d) => d !== '') ?? ''
    return { unit, day, i }
  })
  dated.sort((a, b) => (a.day || '9999').localeCompare(b.day || '9999') || a.i - b.i)

  const countOf = (u: Unit) => rows(u).filter((e) => {
    const b = e as unknown as Body
    return (b.kind === 'data' || args.hasContent(e)) && !(u.label && b.label?.role === 'end')
  }).length
  const counts = new Map<string, number>()
  for (const d of dated) {
    const month = d.day.slice(0, 7) || NO_DATE
    counts.set(month, (counts.get(month) ?? 0) + countOf(d.unit))
  }

  const out: E[] = []
  let now = ''
  for (const d of dated) {
    const month = d.day.slice(0, 7) || NO_DATE
    if (month !== now) {
      now = month
      const name = month === NO_DATE ? '날짜 없음' : `${month.slice(0, 4)}년 ${month.slice(5, 7)}월`
      out.push({ kind: 'month', id: monthLineId(month), label: `${name} · ${String(counts.get(month) ?? 0)}건`, month } as unknown as E)
    }
    out.push(...d.unit.items)
  }
  return [...out, ...blanks.slice(0, args.blanks ?? 5), ...tail]
}

/** 접은 달의 행을 빼고 월 줄에 [+]/[−] 상태를 단다. 빈 줄·구분선 아래는 그대로. */
export function foldMonths<E extends Line>(entries: readonly E[], isOpen: (month: string) => boolean, dividerIds: ReadonlySet<string>, hasContent: (entry: BodyOf<E>) => boolean): E[] {
  const out: E[] = []
  let open = true
  let below = false
  for (const e of entries) {
    const b = e as unknown as Line
    if (b.kind === 'month') {
      if (b.month) {
        open = isOpen(b.month)
        out.push({ ...e, open })
        continue
      }
    } else if (b.kind === 'free' && dividerIds.has(b.id)) below = true
    const blank = b.kind === 'free' && !b.label && !hasContent(e as BodyOf<E>)
    if (below || blank || open) out.push(e)
  }
  return out
}

/** 행(작업 id·'f:자리') → 들어 있는 달. */
export function monthsOfRows<E extends Line>(entries: readonly E[], dividerIds: ReadonlySet<string>, hasContent: (entry: BodyOf<E>) => boolean): Map<string, string> {
  const out = new Map<string, string>()
  let month = ''
  for (const e of entries) {
    const b = e as unknown as Line
    if (b.kind === 'month') {
      if (b.month) month = b.month
      continue
    }
    if (b.kind === 'free' && dividerIds.has(b.id)) break
    if (month && (b.kind === 'data' || b.label || hasContent(e as BodyOf<E>))) out.set(idOf(b), month)
  }
  return out
}
