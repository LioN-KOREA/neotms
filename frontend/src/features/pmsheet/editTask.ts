/* 편집업무 등록 — 비고에 `* 선편집: 01.05(화) 15시 / 민혜인` 한 줄을 넣는다 (팀장님 2026-12-29). */
import { parseTimeText } from '../../shared/utils/inputText'
import { normalizeDay } from '../payment/settlePaste'

export type EditKind = '선' | '후'

/** [진행상태 수정] 을 켰을 때 바꾸는 진행 상태. */
export const editState = (kind: EditKind) => `${kind}편집 중` as const

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토']
const weekday = (iso: string) => WEEKDAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()]!

/** 적은 글 → 'YYYY-MM-DD'. 해를 안 적었으면 오늘에서 가장 가까운 해 (12월 말의 1/5 는 내년). 못 읽으면 null. */
export function readEditDay(raw: string, today: string): string | null {
  // 입력칸의 'm/d(요일)' 모양을 다시 읽을 때를 위해 요일은 뗀다.
  const text = raw.trim().replace(/\s*\([일월화수목금토]\)$/, '')
  const year = Number(today.slice(0, 4))
  const now = normalizeDay(text, year)
  if (!now) return null
  // 해를 바꿔 읽었을 때 결과의 해가 따라 바뀌면, 해를 안 적은 글이다.
  if (normalizeDay(text, year - 4)?.slice(0, 4) !== String(year - 4)) return now
  const near = [year - 1, year, year + 1]
    .map((y) => normalizeDay(text, y))
    .filter((d): d is string => !!d)
    .sort((a, b) => Math.abs(Date.parse(a) - Date.parse(today)) - Math.abs(Date.parse(b) - Date.parse(today)))
  return near[0] ?? now
}

/** 입력칸에 보이는 모양 `1/5(화)`. */
export const inputDay = (iso: string) => `${String(Number(iso.slice(5, 7)))}/${String(Number(iso.slice(8, 10)))}(${weekday(iso)})`

/** 적은 시간 → 'HH:MM' ('15', '15시', '15시 30분', '1530'). 빈 글은 '', 못 읽으면 null. */
export function readEditTime(raw: string): string | null {
  return parseTimeText(raw.trim().replace(/\s*시\s*/, ':').replace(/\s*분$/, '').replace(/:$/, ''))
}

export function editTaskLine(v: { kind: EditKind; day: string; time: string; person: string }): string {
  const day = v.day ? `${v.day.slice(5, 7)}.${v.day.slice(8, 10)}(${weekday(v.day)})` : ''
  const time = !v.time ? '' : v.time.endsWith(':00') ? `${String(Number(v.time.slice(0, 2)))}시` : v.time
  const due = [day, time].filter(Boolean).join(' ')
  const rest = [due, v.person.trim()].filter(Boolean).join(' / ')
  return `* ${v.kind}편집:${rest ? ` ${rest}` : ''}`
}

/** `*` 줄이 있으면 마지막 `*` 줄 바로 아래, 없으면 맨 아래. */
export function insertEditTask(remark: string, line: string): string {
  const lines = remark.replace(/\r\n?/g, '\n').split('\n')
  while (lines.length > 0 && !lines[lines.length - 1]!.trim()) lines.pop()
  let last = -1
  lines.forEach((l, i) => {
    if (l.startsWith('*')) last = i
  })
  lines.splice(last >= 0 ? last + 1 : lines.length, 0, line)
  return lines.join('\n')
}
