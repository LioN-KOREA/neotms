/** 일괄 완료 (팀장님 2026-12-23): 인계일이 범위 안인 행을 '납품 완료' 로 — 대상 고르기. */

export const BULK_DONE_STATE = '납품 완료'

export interface BulkRow {
  id: string
  /** 인계일 `YYYY-MM-DD`. 없거나 날짜가 아니면 빈 글자. */
  day: string
  state: string
}

/** 이미 끝났거나 보류·취소, 별도 관리 표시 행은 그대로 둔다. */
const keeps = (state: string) => state === BULK_DONE_STATE || state === '홀딩/캔슬' || state.startsWith('별도 관리')

/**
 * @param labelEdges 별도 관리 라벨의 시작·끝 자리 — 라벨 상태는 소속 행에서 정해지므로 쓰지 않는다.
 */
export function bulkDoneTargets<T extends BulkRow>(rows: readonly T[], from: string, to: string, labelEdges: ReadonlySet<string>): T[] {
  return rows.filter((r) => r.day !== '' && r.day >= from && r.day <= to && !labelEdges.has(r.id) && !keeps(r.state.trim()))
}
