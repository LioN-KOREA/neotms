/**
 * 카카오 인계 [인계 받기] — 받는 PM 시트의 '카카오' 라벨 안에 넣는다 (팀장님 2026-12-16). 라벨이 없으면 만든다.
 * 작업(job)은 만들지 않고 직접 입력 행으로. 화면을 가져오지 않는다 (jest 가 그대로 시험).
 */
import type { PmFreeRow, PmLabel } from '../../apis/pmsheet.types'
import { planRestore } from '../pmsheet/archiveActions'
import { applySlots, freePosOf, insertSlots, isFreeRowId, layoutPositions, liveFreeRows, slotsOf } from '../pmsheet/freeRows'
import { labelSpans } from '../pmsheet/labels'
import { KAKAO_NAME } from './kakaoModel'

export function planKakaoAccept(input: {
  jobs: readonly { jobId: string; ordNo: number | null; mergedInto?: string | null; cusCodeName?: string | null }[]
  freeRows: readonly PmFreeRow[] | undefined
  labels: readonly PmLabel[] | undefined
  items: readonly Record<string, string>[]
  newLabelId: string
}): { freeRows: PmFreeRow[]; labels: PmLabel[]; jobPos: Map<string, number>; positions: number[] } {
  const ids = new Set(input.jobs.map((j) => j.jobId))
  const jobs = input.jobs.filter((j) => !(j.mergedInto && ids.has(j.mergedInto)))
  const live = liveFreeRows(input.freeRows)
  const { posOf } = layoutPositions(jobs.map((j) => ({ jobId: j.jobId, ordNo: j.ordNo })), live)
  const order = slotsOf(posOf, live)
  const labels = [...(input.labels ?? [])]
  const spans = labelSpans(order, live, labels)
  const nameOf = (slot: string) =>
    isFreeRowId(slot) ? live.find((f) => f.pos === freePosOf(slot))?.values.cusCodeName : jobs.find((j) => j.jobId === slot)?.cusCodeName
  const found = spans.find((s) => (nameOf(s.start) ?? '').trim() === KAKAO_NAME)
  const n = input.items.length

  if (found) {
    // 끝 행 바로 앞에 끼운다 — 아래 행은 밀린다.
    const widened = insertSlots(order, found.endIdx, n)
    const placed = applySlots(widened, live)
    const positions = Array.from({ length: n }, (_v, i) => found.endIdx + i)
    const freeRows = [...placed.freeRows, ...input.items.map((values, i): PmFreeRow => ({ pos: positions[i]!, values: { ...values } }))].sort((a, b) => a.pos - b.pos)
    return { freeRows, labels, jobPos: placed.jobPos, positions }
  }

  const inside = new Set(spans.flatMap((s) => s.members))
  const plan = planRestore(jobs, live, [n + 2], (slot) => inside.has(slot))
  const [start, ...rest] = plan.slots
  const end = rest[n]!
  const made: PmFreeRow[] = [
    { pos: start!, values: { cusCodeName: KAKAO_NAME }, label: { id: input.newLabelId, role: 'start' } },
    ...input.items.map((values, i): PmFreeRow => ({ pos: rest[i]!, values: { ...values } })),
    { pos: end, values: {}, label: { id: input.newLabelId, role: 'end' } },
  ]
  return {
    freeRows: [...plan.freeRows, ...made].sort((a, b) => a.pos - b.pos),
    labels: [...labels, { id: input.newLabelId, jobId: null, place: null }],
    jobPos: plan.jobPos,
    positions: rest.slice(0, n),
  }
}
