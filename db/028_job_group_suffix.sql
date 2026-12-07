-- =====================================================================
-- 028_job_group_suffix.sql — 작업 그룹 코드 뒤에 무작위 두 자리 (2026-12-07, 팀장님 요청)
--
-- 코드 = 알파벳 한 글자 + 회사 전체 번호 + 소문자·숫자 무작위 두 자리. 예: J6000a7, N6001k3.
--   * 번호(job_group_seq)는 그대로 — 번호만으로 이미 겹치지 않고, 뒤 두 자리는 경우의 수를 늘린다(36×36).
--   * 기존 코드('J6000' 모양)에도 두 자리를 붙인다. 같은 코드를 쓰던 작업들은 같은 두 자리를 받아 그룹이 유지된다.
--
-- 바뀌는 것: 함수 neotms_next_job_group (새 코드 모양), 새 함수 neotms_job_group_suffix, job.job_group 값.
-- 표 구조는 바뀌지 않는다. 다시 실행해도 안전하다 — 기존 코드 고치기는 한 번만 돈다(job.job_group 설명에 'db/028' 이 있으면 건너뜀).
--   ('X601708' 처럼 두 자리가 숫자뿐이면 옛 모양과 글자로는 구분되지 않으므로, 모양이 아니라 표시로 가른다.)
-- =====================================================================

BEGIN;

-- 소문자·숫자 무작위 두 자리.
CREATE OR REPLACE FUNCTION neotms_job_group_suffix() RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT substr('abcdefghijklmnopqrstuvwxyz0123456789', 1 + floor(random() * 36)::int, 1)
      || substr('abcdefghijklmnopqrstuvwxyz0123456789', 1 + floor(random() * 36)::int, 1)
$$;

-- 새 그룹 코드 하나 (번호를 하나 쓴다) — 014 의 함수에 두 자리만 더했다.
CREATE OR REPLACE FUNCTION neotms_next_job_group(p_staff bigint, p_project bigint) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v_letter text;
BEGIN
  v_letter := neotms_staff_group_letter(p_staff);
  IF v_letter IS NULL THEN
    v_letter := neotms_staff_group_letter((SELECT prj_mgr_id FROM project WHERE id = p_project));
  END IF;
  RETURN coalesce(v_letter, 'X') || nextval('job_group_seq')::text || neotms_job_group_suffix();
END $$;

-- 기존 코드: 코드마다 두 자리를 하나 뽑아 그 코드를 쓰는 작업 모두에 붙인다 (처음 한 번만).
DO $$
BEGIN
  IF coalesce(col_description('job'::regclass, (SELECT attnum FROM pg_attribute WHERE attrelid = 'job'::regclass AND attname = 'job_group')), '') NOT LIKE '%db/028%' THEN
    WITH old AS (
      SELECT DISTINCT job_group AS code FROM job WHERE job_group ~ '^[A-Z][0-9]+$'
    ), pick AS (
      SELECT code, code || neotms_job_group_suffix() AS next FROM old
    )
    UPDATE job j SET job_group = p.next, updated_at = now()
      FROM pick p
     WHERE j.job_group = p.code;
  END IF;
END $$;

COMMENT ON COLUMN job.job_group IS
  'Job group code: letter + company-wide number from job_group_seq + two random [a-z0-9] (J6000a7, since db/028). Jobs created together from one job form share it; regrouped from the project page.';

COMMIT;
