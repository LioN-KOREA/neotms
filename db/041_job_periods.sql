-- =====================================================================
-- 041 -- 과업 일자 목록 job.job_periods (팀장님 2026-12-10, MICE 작업 창)
-- =====================================================================
-- MICE 작업은 과업 일자를 여러 개 등록한다 (예: 3/4, 3/10~3/12, 4/2).
-- 한 줄 = { "start": "YYYY-MM-DD", "end": "YYYY-MM-DD", "oneDay": true|false }.
-- 하루 일정(oneDay)이면 end = start 로 저장한다.
-- job_sday / job_eday 는 그대로 두고, 화면이 "가장 이른 시작일 / 가장 늦은 완료일" 로
-- 맞춰 저장한다 -- 목록·시트·리포트는 지금처럼 그 두 칸을 읽는다.
-- 빈 배열 = 과업 일자를 따로 적지 않은 작업 (번역·IMC 작업과 예전 작업 모두).
-- 다시 실행해도 된다.
ALTER TABLE job ADD COLUMN IF NOT EXISTS job_periods jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN job.job_periods IS
  '과업 일자 목록 (db/041, MICE 작업): [{start, end, oneDay}], 날짜는 YYYY-MM-DD. job_sday/job_eday 는 가장 이른 start / 가장 늦은 end.';
