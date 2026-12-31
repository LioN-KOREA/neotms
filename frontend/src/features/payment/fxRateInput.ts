/** 환율 설정 입력 단위 (팀장님 2026-12-31): 엔화는 100엔당으로 치고 1엔당으로 저장한다. 10진 문자열로 옮겨 오차가 없다. */

export const unitOf = (code: string): 1 | 100 => (code === 'JPY' ? 100 : 1)

/** 소수점을 `places` 칸 옮긴다 (+ 오른쪽). 숫자 글이 아니면 null. */
function shift(value: string, places: number): string | null {
  const m = /^(\d+)(?:\.(\d*))?$/.exec(value.replace(/,/g, '').trim())
  if (!m) return null
  const whole = m[1] ?? ''
  const digits = whole + (m[2] ?? '')
  const point = whole.length + places
  const padded = '0'.repeat(Math.max(0, 1 - point)) + digits + '0'.repeat(Math.max(0, point - digits.length))
  const at = Math.max(point, 1)
  const int = padded.slice(0, at).replace(/^0+(?=\d)/, '')
  const frac = padded.slice(at).replace(/0+$/, '')
  return frac ? `${int}.${frac}` : int
}

/** 화면에 친 값(통화 단위당) → 저장 값(1 단위당). 0 이하·소수 여섯 자리 초과는 null. */
export function toPerOne(code: string, typed: string): string | null {
  const v = shift(typed, unitOf(code) === 100 ? -2 : 0)
  if (v === null || !(Number(v) > 0) || (v.split('.')[1]?.length ?? 0) > 6) return null
  return v
}

/** 저장 값(1 단위당) → 화면 값. 세 자리 쉼표, 소수는 있는 만큼. */
export function toShown(code: string, perOne: string | null): string {
  if (perOne === null) return ''
  const v = shift(perOne, unitOf(code) === 100 ? 2 : 0)
  if (v === null) return ''
  const [int = '0', frac] = v.split('.')
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return frac ? `${grouped}.${frac}` : grouped
}
