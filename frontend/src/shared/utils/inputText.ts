/**
 * 입력칸 글자 다루기 — 24시간 시각, 세 자리 쉼표 숫자.
 *
 * 화면 코드(DOM)를 가져오지 않는다 — 서버 쪽 테스트가 그대로 시험한다.
 */

/**
 * 적은 글자를 `HH:MM` 으로. 알아볼 수 없으면 null, 비었으면 ''.
 *   23 → 23:00 · 9 → 09:00 · 930 → 09:30 · 2330 → 23:30 · 9:5 → 09:05 · 18.30 → 18:30
 */
export function parseTimeText(text: string): string | null {
  // '15시', '15시 30분' 처럼 말로 적은 것도 (팀장님 2026-12-29).
  const t = text.trim().replace(/\s*시\s*/, ':').replace(/\s*분$/, '').replace(/:$/, '')
  if (t === '' || t === '-') return '' // '-' = 비움 (IMC·MICE 빈 시각 표시, 2026-12-10)
  let h: number
  let m: number
  const parts = /^(\d{1,2})\s*[:.\s]\s*(\d{1,2})$/.exec(t)
  if (parts) {
    h = Number(parts[1])
    m = Number(parts[2])
  } else if (/^\d{1,2}$/.test(t)) {
    h = Number(t)
    m = 0
  } else if (/^\d{3,4}$/.test(t)) {
    h = Number(t.slice(0, t.length - 2))
    m = Number(t.slice(-2))
  } else return null
  if (h > 23 || m > 59) return null
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** 한 시간 앞뒤로. 분은 그대로, 00시·23시에서 멈춘다. 비어 있으면 `fallback` 의 시(時)에서 시작. */
export function shiftHour(value: string, delta: number, fallback: string): string {
  const base = parseTimeText(value) || parseTimeText(fallback) || '09:00'
  const h = Math.min(23, Math.max(0, Number(base.slice(0, 2)) + (value ? delta : 0)))
  const m = value ? base.slice(3) : '00'
  return `${String(h).padStart(2, '0')}:${m}`
}

/** 숫자 글자에서 쉼표·공백을 뺀다 (저장·계산용). */
export const stripNumberText = (text: string) => text.replace(/[,\s]/g, '')

/**
 * 세 자리 쉼표를 넣어 보여 준다. 정수 부분만 묶고 소수 부분은 적은 그대로.
 * 숫자가 아닌 글자는 버린다 (부호 `-` 와 소수점 하나는 남김).
 */
export function groupNumberText(text: string): string {
  let raw = stripNumberText(text).replace(/[^\d.-]/g, '')
  const negative = raw.startsWith('-')
  raw = raw.replace(/-/g, '')
  const dot = raw.indexOf('.')
  const int = dot < 0 ? raw : raw.slice(0, dot)
  const frac = dot < 0 ? null : raw.slice(dot + 1).replace(/\./g, '')
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${negative ? '-' : ''}${grouped}${frac === null ? '' : `.${frac}`}`
}

/**
 * 소수점 아래가 모두 0 이면 지운다 — `1500.00` → `1500`, `12.50` → `12.5` (팀장님 2026-12-02 숫자 칸 규칙).
 * 숫자 모양이 아니면 그대로.
 */
export function trimZeroFraction(text: string): string {
  const t = text.trim()
  if (!/^-?[\d,]*\.\d*$/.test(t)) return text
  return t.replace(/0+$/, '').replace(/\.$/, '')
}

/**
 * 한국 전화번호에 하이픈을 넣는다 — 숫자만 쳐도 칠 때마다 (팀장님 2026-12-02).
 *   01012345678 → 010-1234-5678 · 0212345678 → 02-1234-5678 · 0311234567 → 031-123-4567 · 15881234 → 1588-1234
 * 숫자·하이픈·공백·괄호 말고 다른 글자(+82, 내선 등)가 있거나 12자리를 넘으면 손대지 않는다.
 */
export function formatPhoneKr(text: string): string {
  if (/[^\d\s()-]/.test(text)) return text
  const d = text.replace(/\D/g, '')
  if (d.length > 11) return text
  if (d.startsWith('02')) {
    const r = d.slice(2)
    if (r.length === 0) return d
    if (r.length <= 3) return `02-${r}`
    if (r.length <= 7) return `02-${r.slice(0, 3)}-${r.slice(3)}`
    return `02-${r.slice(0, 4)}-${r.slice(4)}`
  }
  if (/^1[5-9]/.test(d) && d.length <= 8) return d.length <= 4 ? d : `${d.slice(0, 4)}-${d.slice(4)}`
  if (d.length <= 3) return d
  if (d.length <= 7) return `${d.slice(0, 3)}-${d.slice(3)}`
  if (d.length <= 10) return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`
  return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`
}
