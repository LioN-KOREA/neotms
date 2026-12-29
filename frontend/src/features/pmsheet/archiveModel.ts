/**
 * '완료 업무' 시트의 묶음 줄 (팀장님 2026-11-26).
 *
 *   * 행은 인계일 순(인계일이 없으면 옮긴 때).
 *   * 'yyyy년 mm월' 라벨 줄이 그 달의 행을 묶는다 — 그 달의 행이 들어오면 저절로 생긴다.
 *   * 올해가 지난 해는 'yyyy년 상반기 / 하반기' 줄이 한 단계 위에서 1~6월 · 7~12월 라벨을 묶는다.
 *   * 라벨 줄은 [+]/[−] 로 접고 편다(접힌 줄의 아래는 보이지 않는다).
 *
 * 이 파일은 화면 코드를 가져오지 않는다 — 서버 테스트가 그대로 시험한다.
 */

export interface ArchiveLike {
  id: string
  handoverAt: string | null
  archivedAt: string
}

export type ArchiveLine<T extends ArchiveLike> =
  | { kind: 'half'; id: string; label: string; count: number; depth: 0 }
  | { kind: 'month'; id: string; label: string; count: number; depth: 0 | 1; parent: string | null; past?: boolean }
  | { kind: 'row'; id: string; row: T; no: number; parents: string[] }

/** ISO 시각의 한국 날짜의 연·월. */
export function kstYearMonth(iso: string): { year: number; month: number } | null {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return null
  const d = new Date(t + 9 * 3600_000)
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 }
}

export const halfId = (year: number, month: number) => `h:${String(year)}-${month <= 6 ? '1' : '2'}`
export const monthId = (year: number, month: number) => `m:${String(year)}-${String(month).padStart(2, '0')}`

/**
 * 같은 인계일이면 보관 순서(id) — 숫자로 비교한다('99' 다음 '100'). 별도관리 프로젝트 묶음은 한 번에 차례로
 * 보관되므로 이 순서가 곧 묶음 안의 순서다 (팀장님 2026-12-01).
 */
const byId = (a: string, b: string): number => {
  const x = Number(a)
  const y = Number(b)
  if (Number.isFinite(x) && Number.isFinite(y) && x !== y) return x - y
  return a < b ? -1 : a > b ? 1 : 0
}

/** [전년 라벨링] (팀장님 2026-12-29) — 지난해를 고른 단위 줄 하나로만 묶는다. 안 고르면 반기 줄 안에 월 줄. */
export type PastUnit = 'half' | 'quarter' | 'month'
export const PAST_UNITS: readonly { value: PastUnit; label: string }[] = [
  { value: 'half', label: '반기별' },
  { value: 'quarter', label: '분기별' },
  { value: 'month', label: '월별' },
]

/** 지난해 행이 들어갈 반기·분기 묶음. */
function pastGroup(unit: 'half' | 'quarter', year: number, month: number): { id: string; label: string } {
  if (unit === 'half') return { id: halfId(year, month), label: `${String(year)}년 ${month <= 6 ? '상반기' : '하반기'}` }
  const q = Math.ceil(month / 3)
  return { id: `q:${String(year)}-${String(q)}`, label: `${String(year)}년 ${String(q)}분기` }
}

/** 줄 목록을 만든다. `thisYear` 보다 앞선 해만 반기 줄이 생긴다. */
export function archiveLines<T extends ArchiveLike>(
  rows: readonly T[],
  thisYear: number,
  /** 별도관리 프로젝트의 끝 띠 — 행으로 세지 않는다 (팀장님 2026-12-16). */
  isBand: (row: T) => boolean = () => false,
  pastUnit: PastUnit | null = null,
): ArchiveLine<T>[] {
  const dated = rows
    .map((row) => ({ row, ym: kstYearMonth(row.handoverAt ?? row.archivedAt) ?? { year: thisYear, month: 1 }, at: row.handoverAt ?? row.archivedAt }))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : byId(a.row.id, b.row.id)))
  /** 그 달의 행이 들어갈 윗줄(반기·분기)과 월 줄. 월 줄이 없으면 month = null. */
  const placeOf = (ym: { year: number; month: number }) => {
    const past = ym.year < thisYear
    const top = past && pastUnit !== 'month' ? pastGroup(pastUnit ?? 'half', ym.year, ym.month) : null
    const month = !past || pastUnit === null || pastUnit === 'month' ? monthId(ym.year, ym.month) : null
    return { past, top, month }
  }
  const counts = new Map<string, number>()
  for (const { row, ym } of dated) {
    if (isBand(row)) continue
    const { top, month } = placeOf(ym)
    for (const id of [top?.id, month]) if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const out: ArchiveLine<T>[] = []
  let topNow: string | null = null
  let monthNow: string | null = null
  let no = 0
  for (const { row, ym } of dated) {
    const { past, top, month } = placeOf(ym)
    if (top && top.id !== topNow) out.push({ kind: 'half', id: top.id, label: top.label, count: counts.get(top.id) ?? 0, depth: 0 })
    topNow = top?.id ?? null
    if (month && month !== monthNow) {
      out.push({
        kind: 'month',
        id: month,
        label: `${String(ym.year)}년 ${String(ym.month).padStart(2, '0')}월`,
        count: counts.get(month) ?? 0,
        depth: top ? 1 : 0,
        parent: top?.id ?? null,
        ...(past ? { past: true } : {}),
      })
    }
    monthNow = month
    if (!isBand(row)) no += 1
    out.push({ kind: 'row', id: row.id, row, no, parents: [top?.id, month].filter((x): x is string => !!x) })
  }
  return out
}

/** 접힌 묶음을 빼고 보이는 줄만. */
export function visibleLines<T extends ArchiveLike>(lines: readonly ArchiveLine<T>[], collapsed: ReadonlySet<string>): ArchiveLine<T>[] {
  return lines.filter((line) => {
    if (line.kind === 'half') return true
    if (line.kind === 'month') return !(line.parent && collapsed.has(line.parent))
    return !line.parents.some((p) => collapsed.has(p))
  })
}

/** 처음 열 때 접어 둘 묶음 — 지난해의 반기 줄. 올해의 달은 펼친다. */
export function defaultCollapsed<T extends ArchiveLike>(lines: readonly ArchiveLine<T>[]): Set<string> {
  return new Set(lines.filter((l) => l.kind === 'half').map((l) => l.id))
}

/** [당월 외 모두 접기] — `now` 가 속한 달(한국 날짜)만 펼치고 다른 월·반기 줄은 접는다 (팀장님 2026-12-29). */
export function collapsedExceptMonth<T extends ArchiveLike>(lines: readonly ArchiveLine<T>[], now: Date): Set<string> {
  const ym = kstYearMonth(now.toISOString())
  const keep = ym ? monthId(ym.year, ym.month) : ''
  return new Set(lines.filter((l) => l.kind !== 'row' && l.id !== keep).map((l) => l.id))
}

/**
 * 열 필터 (팀장님 2026-12-16) — 접힌 묶음 안의 행까지 모두 찾는다. 별도관리 프로젝트(`groupOf`)는 한 행만 맞아도
 * 묶음 전체(끝 띠 포함). 걸러진 뒤 비는 월·반기 줄은 빼고, 건수는 보이는 것으로 다시 센다. 행 번호는 그대로.
 */
export function filterLines<T extends ArchiveLike>(
  lines: readonly ArchiveLine<T>[],
  filters: Readonly<Record<string, readonly string[]>>,
  textOf: (row: T, key: string) => string,
  groupOf: (row: T) => string | null,
  isBand: (row: T) => boolean = () => false,
): ArchiveLine<T>[] {
  const active = Object.entries(filters).filter(([, allowed]) => allowed.length > 0)
  if (active.length === 0) return [...lines]
  const hits = lines.flatMap((l) => (l.kind === 'row' && !isBand(l.row) && active.every(([key, allowed]) => allowed.includes(textOf(l.row, key))) ? [l.row] : []))
  const ids = new Set(hits.map((r) => r.id))
  const groups = new Set(hits.flatMap((r) => groupOf(r) ?? []))
  const rows = lines.flatMap((l) => {
    if (l.kind !== 'row') return []
    const group = groupOf(l.row)
    return ids.has(l.row.id) || (!!group && groups.has(group)) ? [l] : []
  })
  const counts = new Map<string, number>()
  for (const l of rows) if (!isBand(l.row)) for (const p of l.parents) counts.set(p, (counts.get(p) ?? 0) + 1)
  const kept = new Set(rows.map((l) => l.id))
  const heads = new Set(rows.flatMap((l) => l.parents))
  return lines.flatMap((l): ArchiveLine<T>[] => {
    if (l.kind === 'row') return kept.has(l.id) ? [l] : []
    return heads.has(l.id) ? [{ ...l, count: counts.get(l.id) ?? 0 }] : []
  })
}
