-- 025: '완료 업무' 보관함에 시트 종류 (팀장님 2026-12-03).
--
-- 영업 업무 워크시트에도 [아카이빙]·'완료 업무' 가 생겼다. 관리자처럼 PM 시트와 영업 시트를 둘 다 쓰는 사람의
-- 보관함이 섞이지 않게 pm_sheet_archive 에 시트 종류 칸을 더한다. 기존 행은 모두 'pm'.
--
-- 다시 실행해도 된다.

ALTER TABLE pm_sheet_archive ADD COLUMN IF NOT EXISTS sheet text NOT NULL DEFAULT 'pm';

ALTER TABLE pm_sheet_archive DROP CONSTRAINT IF EXISTS pm_sheet_archive_sheet_check;
ALTER TABLE pm_sheet_archive ADD CONSTRAINT pm_sheet_archive_sheet_check CHECK (sheet IN ('pm', 'sales'));

DROP INDEX IF EXISTS pm_sheet_archive_staff_idx;
CREATE INDEX IF NOT EXISTS pm_sheet_archive_staff_sheet_idx ON pm_sheet_archive (staff_id, sheet, handover_at);

COMMENT ON COLUMN pm_sheet_archive.sheet IS
  '어느 시트의 완료 업무인지 (db/025): pm = PM 업무 워크시트, sales = 영업 업무 워크시트.';
