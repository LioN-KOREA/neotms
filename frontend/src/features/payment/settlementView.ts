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
