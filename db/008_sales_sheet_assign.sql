-- =====================================================================
-- db/008_sales_sheet_assign.sql  (팀장님 2026-12-21, 진우 님 사전 확인)
-- =====================================================================
-- 프로젝트 영업담당이 바뀔 때 영업 업무 워크시트 배정 방식을 고를 수 있게 한다.
--
--   전체 작업 이전      : 그 프로젝트의 모든 작업이 새 영업담당 시트로 간다.
--   이후 등록 작업 한정 : 기존 작업은 이전 영업담당 시트에 두고, 이후 작업만 새 담당 시트로.
--
-- job.sales_staff_id   이 작업의 영업 시트 주인을 고정해 두는 칸. NULL = 프로젝트 영업담당을 따라간다.
--                      (지금 있는 모든 작업은 NULL — 동작이 그대로라 데이터 이전이 필요 없다.)
-- project.prj_mgr_prev_id  직전 영업담당. [시트 배정] 을 다시 열었을 때 '이후 등록 작업 한정' 으로
--                      되돌리려면 이전 담당자를 알아야 한다.
--
-- 영업 시트 조회만 COALESCE(job.sales_staff_id, project.prj_mgr_id) 를 쓴다. 대시보드·배지·청구 요청·
-- 보고서·메일의 영업담당은 계속 project.prj_mgr_id. 재실행해도 안전하다.
-- =====================================================================
ALTER TABLE job     ADD COLUMN IF NOT EXISTS sales_staff_id  bigint REFERENCES staff (id);
ALTER TABLE project ADD COLUMN IF NOT EXISTS prj_mgr_prev_id bigint REFERENCES staff (id);
CREATE INDEX IF NOT EXISTS ix_job_sales_staff ON job (sales_staff_id) WHERE sales_staff_id IS NOT NULL;

COMMENT ON COLUMN job.sales_staff_id IS
  '영업 업무 워크시트에서 이 작업이 올라갈 영업담당(staff.id). NULL 이면 project.prj_mgr_id 를 따라간다. 프로젝트 영업담당이 바뀔 때 [이후 등록 작업 한정 이전] 을 고르면 기존 작업에 이전 담당자를 적어 둔다.';
COMMENT ON COLUMN project.prj_mgr_prev_id IS
  '직전 영업담당(staff.id). 영업담당을 바꿀 때마다 이전 값이 여기로 온다. [시트 배정] 창에서 이후 등록 작업 한정 이전을 다시 고를 때 쓴다.';
