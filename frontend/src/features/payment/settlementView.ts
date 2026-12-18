/**
 * 정산 확인 화면 도우미 (팀장님 2026-12-15) — 날짜 단추·업체 거르기. 가져오는 것이 없다 — jest 가 그대로 시험한다.
 */

export type QuickRange = 'thisYear' | 'lastYear' | 'thisMonth' | 'lastMonth'
export const QUICK_RANGES: readonly { value: QuickRange; label: string }[] = [
  { value: 'thisYear', label: '금년' },
  { value: 'lastYear', label: '작년' },
  { value: 'thisMonth', label: '금월' },
  { value: 'lastMonth', label: '작월' },
]

const pad = (n: number) => String(n).padStart(2, '0')
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()

/** 오늘(YYYY-MM-DD) 기준 날짜 범위. */
export function quickRange(kind: QuickRange, today: string): { from: string; to: string } {
  const y = Number(today.slice(0, 4))
  const m = Number(today.slice(5, 7))
  if (kind === 'thisYear') return { from: `${String(y)}-01-01`, to: `${String(y)}-12-31` }
  if (kind === 'lastYear') return { from: `${String(y - 1)}-01-01`, to: `${String(y - 1)}-12-31` }
  const yy = kind === 'thisMonth' ? y : m === 1 ? y - 1 : y
  const mm = kind === 'thisMonth' ? m : m === 1 ? 12 : m - 1
  return { from: `${String(yy)}-${pad(mm)}-01`, to: `${String(yy)}-${pad(mm)}-${pad(lastDay(yy, mm))}` }
}

/** 지금 범위가 어느 단추와 같은지 (단추를 눌린 모양으로). */
export function matchQuick(from: string, to: string, today: string): QuickRange | null {
  return QUICK_RANGES.find((q) => {
    const r = quickRange(q.value, today)
    return r.from === from && r.to === to
  })?.value ?? null
}

/** 기간 단추 ‹연› ‹반기› ‹분기› ‹월› (팀장님 2026-12-15) — 가운데 = 오늘이 든 기간, ‹ › = 지금 '부터' 날짜가 든 기간의 앞·뒤. */
export type PeriodUnit = 'year' | 'half' | 'quarter' | 'month' | 'day'
export const PERIOD_UNITS: readonly { value: PeriodUnit; label: string; months: number }[] = [
  { value: 'year', label: '연', months: 12 },
  { value: 'half', label: '반기', months: 6 },
  { value: 'quarter', label: '분기', months: 3 },
  { value: 'month', label: '월', months: 1 },
]
/** 리포트 날짜 단추 ‹연›‹월›‹일› (팀장님 2026-12-18) — 일 = 하루 단위. */
export const REPORT_PERIOD_UNITS: readonly { value: PeriodUnit; label: string }[] = [
  { value: 'year', label: '연' },
  { value: 'month', label: '월' },
  { value: 'day', label: '일' },
]
const monthsOf = (unit: PeriodUnit) => PERIOD_UNITS.find((u) => u.value === unit)?.months ?? 1
/** 하루 단위 이동 — 가져오는 것 없이 UTC 로 센다. */
const shiftDay = (day: string, n: number) => {
  const d = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)) + n))
  return `${String(d.getUTCFullYear())}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s)

/** `day` 가 든 기간을 `step` 만큼 앞(-)·뒤(+)로 옮긴 범위. */
export function periodRange(unit: PeriodUnit, day: string, step = 0): { from: string; to: string } {
  if (unit === 'day') {
    const d = shiftDay(day, step)
    return { from: d, to: d }
  }
  const n = monthsOf(unit)
  const y = Number(day.slice(0, 4))
  const m = Number(day.slice(5, 7))
  const start = (y * 12 + Math.floor((m - 1) / n) * n) + step * n // 0 부터 센 달
  const end = start + n - 1
  const ys = Math.floor(start / 12), ms = (start % 12) + 1
  const ye = Math.floor(end / 12), me = (end % 12) + 1
  return { from: `${String(ys)}-${pad(ms)}-01`, to: `${String(ye)}-${pad(me)}-${pad(lastDay(ye, me))}` }
}

/** ‹ › — 지금 '부터' 날짜(없거나 못 읽으면 오늘)가 든 기간에서 한 칸 옮긴다. */
export function stepPeriod(unit: PeriodUnit, from: string, dir: -1 | 1, today: string): { from: string; to: string } {
  return periodRange(unit, isDay(from) ? from : today, dir)
}

/** 지금 범위가 딱 한 기간과 같으면 그 단위 (단추를 눌린 모양으로). 큰 단위부터 본다. */
export function matchPeriod(from: string, to: string, units: readonly { value: PeriodUnit }[] = PERIOD_UNITS): PeriodUnit | null {
  if (!isDay(from) || !isDay(to)) return null
  return units.find((u) => {
    const r = periodRange(u.value, from)
    return r.from === from && r.to === to
  })?.value ?? null
}

export type SettleFilter = '' | '미정산' | '정산완료'
export const SETTLE_FILTERS: readonly { value: SettleFilter; label: string }[] = [
  { value: '', label: '전체' },
  { value: '미정산', label: '미정산' },
  { value: '정산완료', label: '정산완료' },
]

export type SearchField = 'customer' | 'state' | 'sales'
export const SEARCH_FIELDS: readonly { value: SearchField; label: string }[] = [
  { value: 'customer', label: '거래처명' },
  { value: 'state', label: '상태' },
  { value: 'sales', label: '영업담당자' },
]

type Row = { customerName: string; state: string; salesName: string | null }

/** 정산상태 토글 (미정산 = 청구 대기·장기 미수) + 고른 칸 검색어 (띄어쓰기·대소문자 무시). */
export function filterCustomers<T extends Row>(rows: readonly T[], settle: SettleFilter, field: SearchField, q: string): T[] {
  const key = (s: string) => s.replace(/\s+/g, '').toLowerCase()
  const needle = key(q)
  return rows.filter((r) => {
    if (settle === '미정산' && r.state === '정산 완료') return false
    if (settle === '정산완료' && r.state !== '정산 완료') return false
    if (!needle) return true
    const hay = field === 'customer' ? r.customerName : field === 'state' ? r.state : (r.salesName ?? '')
    return key(hay).includes(needle)
  })
}

/** 등록일시 → 'YYYY-MM-DD HH:mm' (한국 시각). */
export function stamp(iso: string | null): string {
  if (!iso) return ''
  const t = new Date(iso)
  if (Number.isNaN(t.getTime())) return iso
  const k = new Date(t.getTime() + 9 * 3600 * 1000).toISOString()
  return `${k.slice(0, 10)} ${k.slice(11, 16)}`
}
