import type { PmStyle } from '../../apis/pmsheet.types'

/**
 * 모든 사용자의 기본 열 꾸밈 (팀장님 2026-11-25) — 행ID·인계일·업무·PO·도착일·시간·납품일·진행 상태·
 * PRCODE 는 가운데, 비고는 자동 줄바꿈. 사용자가 그 열을 직접 꾸미면 그 값이 이긴다(속성마다).
 * '서식 지우기' 를 하면 이 기본값으로 돌아간다.
 */
export const DEFAULT_COLUMN_STYLES: Record<string, PmStyle> = Object.fromEntries([
  ...['rowNo', 'handoverAt', 'task', 'trPo', 'trEday', 'trTime', 'rvPo', 'rvEday', 'rvTime', 'jobEday', 'jobTime', 'pmState', 'prjCode'].map(
    (k) => [k, { align: 'center' } as PmStyle],
  ),
  ['remark', { wrap: 'wrap' } as PmStyle],
  // 영업 업무 워크시트 금액 칸 — 셀은 오른쪽 정렬 (팀장님 2026-12-03, 머리글은 늘 가운데).
  ...['salesVolume', 'salesPrice', 'salesDis', 'salesSum'].map((k) => [k, { align: 'right' } as PmStyle]),
  // 작업 그룹·진행 상태·착수일은 가운데 (팀장님 2026-12-04) — 빈 줄도 열 꾸밈을 따른다.
  ...['jobGroup', 'jobState', 'jobSday'].map((k) => [k, { align: 'center' } as PmStyle]),
])
