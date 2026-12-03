-- 024: 프로젝트 정산(결제 방식·정산일) + 영업 업무 워크시트 설정 (팀장님 2026-12-03).
--
-- 1. project.prj_pay_method / prj_pay_day
--    영업 업무 워크시트의 '정산' 칸 — 프로젝트 단위. 결제 방식은 세 가지:
--      '세금계산서' (시트에 "발행"), '카드결제' ("카드결제"), '나라빌' ("나라빌 청구").
--    정산일 = 세금계산서 발행일 또는 카드결제일. 둘 다 비어 있을 수 있다(기존 프로젝트는 모두 비어 있음).
--    매출·리포트 계산은 이 두 칸을 보지 않는다.
--
-- 2. pm_sheet_pref.kind 에 영업 시트 설정 네 종류 추가
--    'sales_columns' · 'sales_cf' · 'sales_filters' · 'sales_view' — 시스템관리자처럼 PM 시트와 영업 시트를
--    둘 다 가진 사람의 열 구성·조건부 서식·필터·빈 줄 설정이 섞이지 않게. 단축키('shortcuts')는 함께 쓴다.
--
-- 3. 역할 '영업담당자'(SALES_MGR)에 NEOTMS_PERMISSION_WORKSPACE_READ 추가
--    영업 업무 워크시트가 영업담당자의 '나의 업무' 다. 시트 경로(/api/v0/pm-sheet …)가 이 권한을 본다.
--    표 구조는 바꾸지 않는 데이터 한 줄 (없을 때만 넣는다).
--
-- 다시 실행해도 된다.

ALTER TABLE project ADD COLUMN IF NOT EXISTS prj_pay_method text;
ALTER TABLE project ADD COLUMN IF NOT EXISTS prj_pay_day date;

ALTER TABLE project DROP CONSTRAINT IF EXISTS project_prj_pay_method_check;
ALTER TABLE project ADD CONSTRAINT project_prj_pay_method_check
  CHECK (prj_pay_method IS NULL OR prj_pay_method IN ('세금계산서', '카드결제', '나라빌'));

COMMENT ON COLUMN project.prj_pay_method IS
  '정산 결제 방식 (db/024, 팀장님 2026-12-03): 세금계산서 | 카드결제 | 나라빌. 영업 업무 워크시트의 정산 칸.';
COMMENT ON COLUMN project.prj_pay_day IS
  '정산일 (db/024): 세금계산서 발행일 또는 카드결제일 (나라빌은 청구일).';

ALTER TABLE pm_sheet_pref DROP CONSTRAINT IF EXISTS pm_sheet_pref_kind_check;
ALTER TABLE pm_sheet_pref ADD CONSTRAINT pm_sheet_pref_kind_check
  CHECK (kind IN ('columns', 'cf', 'filters', 'shortcuts', 'view',
                  'sales_columns', 'sales_cf', 'sales_filters', 'sales_view'));

INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_WORKSPACE_READ', 'db/024'
  FROM sys_role r
 WHERE r.role_code = 'SALES_MGR'
   AND NOT EXISTS (SELECT 1 FROM sys_role_permission p
                    WHERE p.role_id = r.id AND p.permission = 'NEOTMS_PERMISSION_WORKSPACE_READ');
