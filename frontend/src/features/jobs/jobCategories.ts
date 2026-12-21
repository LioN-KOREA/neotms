/**
 * 작업 창의 업무 분류 목록 (팀장님 2026-12-10, db/040). DB 는 JOBCAT 하나의 목록이고, 창이 보여 줄 것만 고른다.
 * 이미 저장된 다른 값은 CodeSelect 가 그대로 보여 준다(고른 값은 늘 목록에 남음).
 *
 * **코드다, 이름이 아니다.** 저장되는 값은 `sys_code.code` 이고 옆에 보이는 한국어는 유지보수 화면에서
 * 고칠 수 있는 라벨이다. 전에는 두 값이 같았고(`mice_export`·`online_marketing`), 2026-12-21 의
 * 코드 정리로 JOBCAT 자식들이 `JOBCAT_0000NN` 으로 바뀌었다 — 그래서 여기 적힌 값이 틀리면 드롭다운이
 * **빈 채로** 뜬다(아무것도 기록되지 않는다). db/002_initial_seeding.sql 의 JOBCAT 블록과 같아야 한다.
 */

/** 수출 / 연수 / 행사 / 홍보 / 회의 — MICE 작업이 고를 수 있는 다섯. */
export const MICE_JOB_CATEGORIES = [
  'JOBCAT_000005',
  'JOBCAT_000006',
  'JOBCAT_000007',
  'JOBCAT_000008',
  'JOBCAT_000009',
] as const

/** 온라인홍보 / 오프라인홍보 / 온오프라인홍보 / 행사운영 — IMC 작업이 고를 수 있는 넷. */
export const IMC_JOB_CATEGORIES = [
  'JOBCAT_000001',
  'JOBCAT_000002',
  'JOBCAT_000003',
  'JOBCAT_000004',
] as const

export function jobCategoriesFor(mice: boolean): readonly string[] {
  return mice ? MICE_JOB_CATEGORIES : IMC_JOB_CATEGORIES
}
