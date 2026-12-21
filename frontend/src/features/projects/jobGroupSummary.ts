/**
 * 프로젝트 상세 [그룹] 탭의 묶기·요약 (팀장님 2026-11-30). 화면 파일과 나눈 것은 시험에서 바로 부르기 위해서다.
 */
import type { JobRow } from '../../apis/neotms.types'
import type { CodeText } from '../../apis/neotms.codes'
/** 인계 요약에 필요한 것만 — 브라우저 전용 모듈(pmsheet.api)을 끌어오지 않게(서버 쪽 타입 검사가 시험 파일을 함께 읽는다). */
type PmHandover = { status: number }
import { groupNumber } from '../../apis/jobGroupCode'

/** 그룹 한 줄. `code` 가 '' 이면 '그룹 없음'. */
export interface JobGroupLine {
  code: string
  jobs: JobRow[]
}

/** 작업들을 그룹 코드별로 묶는다 — 번호 순, '그룹 없음' 은 맨 끝 (팀장님 2026-11-30). */
export function groupJobs(jobs: readonly JobRow[]): JobGroupLine[] {
  const by = new Map<string, JobRow[]>()
  for (const j of jobs) {
    const code = j.jobGroup ?? ''
    const list = by.get(code)
    if (list) list.push(j)
    else by.set(code, [j])
  }
  return [...by.entries()]
    .map(([code, list]) => ({ code, jobs: list }))
    .sort((a, b) => (a.code === '' ? 1 : b.code === '' ? -1 : groupNumber(a.code) - groupNumber(b.code)))
}

/** 같은 값은 한 번만, 빈 값은 빼고. */
export const uniq = (values: readonly (string | null | undefined)[]): string[] => [...new Set(values.map((v) => (v ?? '').trim()).filter(Boolean))]

/**
 * 언어 페어 요약 — 출발어가 같으면 '한국어 → 영어, 인도네시아어'.
 *
 * **묶기 전에 이름으로 바꾼다.** 코드로 묶고 나중에 글자만 바꾸면 안 된다 — `LANG_000002` 와
 * `LANG_000007` 이 한 출발어 아래 모이는 것까지는 같지만, 이름이 없는 코드가 섞였을 때 그 코드가
 * 어느 줄에 들어갔는지가 달라진다. 보이는 글자를 기준으로 묶는 쪽이 화면과 일치한다.
 */
export function langSummary(jobs: readonly JobRow[], names: CodeText): string {
  const bySrc = new Map<string, string[]>()
  for (const j of jobs) {
    if (!j.jobSlang && !j.jobElang) continue
    const src = names.name(j.jobSlang)
    const tgt = names.name(j.jobElang)
    const list = bySrc.get(src) ?? []
    if (tgt && !list.includes(tgt)) list.push(tgt)
    bySrc.set(src, list)
  }
  return [...bySrc.entries()].map(([src, tgts]) => [src, tgts.join(', ')].filter(Boolean).join(' → ')).join(' / ')
}

/** 진행 상태 요약 — '진행 2 · 완료 1'. */
export function stateSummary(jobs: readonly JobRow[]): string {
  const counts = new Map<string, number>()
  for (const j of jobs) {
    const s = j.jobState || '-'
    counts.set(s, (counts.get(s) ?? 0) + 1)
  }
  return [...counts.entries()].map(([s, n]) => `${s} ${String(n)}`).join(' · ')
}

/** 인계 요약 — '인계 2 · 미 인계 1'. */
export function handoverSummary(jobs: readonly JobRow[], handoverOf: ReadonlyMap<string, PmHandover>): string {
  const label = (h: PmHandover | undefined) =>
    !h ? '미 인계' : h.status === 1 ? '인계' : h.status === 0 ? '인계 대기' : h.status === 2 ? '수정요청' : '기타'
  const counts = new Map<string, number>()
  for (const j of jobs) {
    const l = label(handoverOf.get(j.id))
    counts.set(l, (counts.get(l) ?? 0) + 1)
  }
  return [...counts.entries()].map(([s, n]) => `${s} ${String(n)}`).join(' · ')
}

/** 가장 이른 마감일 (그룹의 마감). */
export const earliest = (jobs: readonly JobRow[]): string | null =>
  jobs.map((j) => j.jobEday).filter((d): d is string => !!d).sort()[0] ?? null

