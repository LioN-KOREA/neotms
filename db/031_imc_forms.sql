-- =====================================================================
-- 031_imc_forms.sql — IMC 사용자용 프로젝트·작업 창 (2026-12-07, 팀장님 요청)
--
-- 1. 총괄PM·작업 담당PM 여러 명.
--    대표 PM 은 지금처럼 project.prj_pm_id / job.job_pm_id 에 두고, 그 밖의 PM 은 새 배열 열에 둔다.
--    팀장님 결정은 "모두 동등" — 수락·업무 시트·나의 업무·조회 범위에서 배열의 PM 도 대표 PM 과
--    똑같이 다룬다(서버가 `:id = p.prj_pm_id OR :id = ANY(p.prj_pm_extra)` 로 읽는다).
--    배열에는 외래 키를 걸 수 없으므로, 저장할 때 서버가 직원이 있는지·PM/IMC 속성이 있는지 확인한다.
--
-- 2. 작업 세부작업 (IMC 작업의 세부 예산).
--    번역처럼 작업을 여러 개 만드는 것이 아니라 한 작업의 예산을 나누어 적는 것이라 작업 행의 jsonb 열로 둔다.
--      job_subtasks: [{ "major": "대분류", "minor": "소분류",
--                       "face": "1100000", "faceVatIncl": true,   -- 액면 예산(입력한 그대로, 포함가 여부)
--                       "real": "900000" }, …]                    -- 실 예산(공급가)
--    차액(액면 공급가 − 실 예산)은 화면이 계산한다.
--
-- 3. IMC PO 소분류 — purchase_order.po_subtask (그 작업 세부작업의 소분류 글자를 그대로 적는다).
--    IMC PO 공제 분류는 기존 po_tax(율) 로 적는다: 0 = 미공제, 10 = 부가세 공제, 3.3 = 3.3% 공제.
--    지출금액 = po_tax_sum(공제 전), 세액 = po_tax_price, 공제 후 금액 = po_price_sum(PO 비용).
--
-- 프로젝트 분야 'IMC' 는 이미 PRJCAT 에 있다(dev 는 F4) — 화면이 이름으로 찾으므로 코드는 건드리지 않는다.
--
-- 바뀌는 것: project·job·purchase_order 에 열 넷(기본값이 있어 기존 행은 그대로). 다시 실행해도 안전하다.
-- =====================================================================

BEGIN;

ALTER TABLE project ADD COLUMN IF NOT EXISTS prj_pm_extra bigint[] NOT NULL DEFAULT '{}'::bigint[];
ALTER TABLE job     ADD COLUMN IF NOT EXISTS job_pm_extra bigint[] NOT NULL DEFAULT '{}'::bigint[];
ALTER TABLE job     ADD COLUMN IF NOT EXISTS job_subtasks jsonb    NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE purchase_order ADD COLUMN IF NOT EXISTS po_subtask text;

-- "내가 PM 인 것" 을 찾는 조회가 배열 안을 본다.
CREATE INDEX IF NOT EXISTS ix_prj_pm_extra ON project USING gin (prj_pm_extra);
CREATE INDEX IF NOT EXISTS ix_job_pm_extra ON job     USING gin (job_pm_extra);

COMMENT ON COLUMN project.prj_pm_extra IS
  'Additional 총괄PMs beyond prj_pm_id (db/031, IMC form). Treated exactly like prj_pm_id for acceptance, PM sheet, workspace and row scope. Staff ids; no FK (arrays cannot carry one) - the server checks each id exists and holds the PM or IMC attribute when it is written.';
COMMENT ON COLUMN job.job_pm_extra IS
  'Additional 담당PMs beyond job_pm_id (db/031, IMC form). Treated like job_pm_id for the PM sheet and row scope.';
COMMENT ON COLUMN job.job_subtasks IS
  'IMC 세부작업 (db/031): the budget breakdown of ONE job, not separate jobs. Array of {major, minor, face, faceVatIncl, real}; face is the 액면 예산 as entered (VAT-inclusive when faceVatIncl), real is the 실 예산 (supply). Display only - nothing sums it into revenue.';

COMMENT ON COLUMN purchase_order.po_subtask IS
  'IMC PO 소분류 (db/031): which 세부작업 (job.job_subtasks[].minor) this spend belongs to. Free text copied from the job at the time; not a reference.';

COMMIT;
