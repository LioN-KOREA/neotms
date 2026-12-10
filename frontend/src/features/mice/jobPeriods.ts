/**
 * MICE 작업 창의 과업 일자 (팀장님 2026-12-10, db/041 job.job_periods).
 * 여러 줄을 등록하고, 줄마다 '하루 일정' 이면 완료일 칸을 막고 저장할 때 완료일 = 시작일.
 * 작업의 시작일·완료일(job_sday·job_eday)은 가장 이른 시작일 · 가장 늦은 완료일로 맞춘다.
 * (이 파일은 jest 가 바로 읽으므로 '@/' import 를 쓰지 않는다.)
 */
export interface PeriodLine {
  start: string
  end: string
  oneDay: boolean
}

export const blankPeriod = (start = '', end = ''): PeriodLine => ({ start, end, oneDay: false })

/** 저장할 줄 — 시작일이 빈 줄은 버리고, 하루 일정은 완료일 = 시작일. */
export function periodsToSave(lines: readonly PeriodLine[]): { start: string; end: string | null; oneDay: boolean }[] {
  return lines
    .filter((l) => l.start)
    .map((l) => ({ start: l.start, end: l.oneDay ? l.start : l.end || null, oneDay: l.oneDay }))
}

/** 작업 전체 기간 — 가장 이른 시작일 · 가장 늦은 완료일(완료일이 없으면 시작일로 셈). 줄이 없으면 null. */
export function periodSpan(lines: readonly PeriodLine[]): { start: string; end: string } | null {
  const saved = periodsToSave(lines)
  if (saved.length === 0) return null
  let start = saved[0]!.start
  let end = saved[0]!.end ?? saved[0]!.start
  for (const p of saved) {
    if (p.start < start) start = p.start
    const e = p.end ?? p.start
    if (e > end) end = e
  }
  return { start, end }
}

/** 저장된 줄을 창으로 — 없으면 작업의 시작일·완료일 한 줄. */
export function periodsFromJob(
  saved: readonly { start: string; end: string | null; oneDay: boolean }[] | undefined,
  start: string,
  end: string,
): PeriodLine[] {
  if (saved && saved.length > 0) return saved.map((p) => ({ start: p.start, end: p.oneDay ? '' : (p.end ?? ''), oneDay: p.oneDay }))
  return [blankPeriod(start, end)]
}
