// 임시 (2026-12-21, 진우 님 요청): dev DB 에 JOBCAT_0000NN 바꿈이 아직 적용되지 않아 옛 코드 이름으로 되돌렸다. 적용하는 날 커밋 a56d248 의 값으로 다시 바꾼다.
/**
 * 작업 창의 업무 분류 목록 (팀장님 2026-12-10, db/040). DB 는 JOBCAT 하나의 목록이고, 창이 보여 줄 것만 고른다.
 * 이미 저장된 다른 값은 CodeSelect 가 그대로 보여 준다(고른 값은 늘 목록에 남음).
 */
export const MICE_JOB_CATEGORIES = ['mice_export', 'mice_training', 'mice_event', 'mice_promotion', 'mice_meeting'] as const
export const IMC_JOB_CATEGORIES = [
  'online_marketing',
  'offline_marketing',
  'online_offline_marketing',
  'event_ceremony_management',
] as const

export function jobCategoriesFor(mice: boolean): readonly string[] {
  return mice ? MICE_JOB_CATEGORIES : IMC_JOB_CATEGORIES
}
