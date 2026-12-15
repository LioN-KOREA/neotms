-- 046: 작업 진행상태에서 '일부청구'·'전체청구' 를 뺀다 (팀장님 2026-12-15).
--
-- 1. neotms_billing_sync_project(pid, actor) — 청구·정산 탭 저장, 청구 요청 발행·입금 처리 뒤 서버가 부르던 함수.
--    지금까지는 발행이 있으면 프로젝트의 작업을 모두 '일부청구'/'전체청구' 로 바꿨다. 이제 아무것도 바꾸지 않는다
--    (청구는 프로젝트의 청구상태 neotms_project_bill_state 가 말한다). 부르는 쪽 코드가 그대로여도 되게 함수는 남긴다.
-- 2. 지금 '일부청구'·'전체청구' 인 작업 → '완료' (팀장님 결정).
--
-- 다시 실행해도 된다.

CREATE OR REPLACE FUNCTION neotms_billing_sync_project(pid bigint, actor text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  -- 2026-12-15 (db/046): 작업 진행상태를 바꾸지 않는다.
  RETURN;
END $$;

UPDATE job SET job_state = '완료', updated_at = now()
 WHERE job_state IN ('일부청구', '전체청구');
