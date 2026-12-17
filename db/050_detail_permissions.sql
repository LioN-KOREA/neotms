-- =====================================================================
-- db/050_detail_permissions.sql  (팀장님 2026-12-17)
-- =====================================================================
-- 코드에 역할 이름·속성으로 박혀 있던 규칙 7개를 역할 관리(권한 편집)에서 켜고 끄는 세부 권한으로 옮긴다.
-- 구조 변경은 권한 이름 목록 CHECK 하나뿐(항목 7개 추가). 나머지는 데이터(처음 부여)다.
-- 지금 쓰던 사람이 그대로 쓰도록, 옛 규칙에 해당하는 역할에 권한을 미리 넣는다 (db/039 와 같은 방식).
--
--   PROJECT_BILLING_REQUEST      업무>프로젝트 세부 — 프로젝트 상세의 [청구 요청]      ← 영업담당(SALES_MGR)·L10N 역할
--   PROJECT_BILLING_SECTION      업무>프로젝트 세부 — 상세의 청구 확인·정산 확인 칸    ← PM(PRJ_MGR) 역할만 빼고 모든 역할
--   WORKSPACE_PM_SHEET           나의 업무 세부 — PM 업무 워크시트                    ← PRJ_MGR
--   WORKSPACE_SALES_SHEET        나의 업무 세부 — 영업 업무 워크시트                  ← SALES_MGR
--   INVOICE_SUBMISSION_PROCESS   업무>인보이스 확인·제출 세부 — 제출된 인보이스 지급 처리·결제 배지  ← 경영지원부 속성 보유자의 역할
--   SETTLEMENT_DELETE            결제>정산 확인 세부 — 정산·이월금 삭제               ← 역할 이름이 경지부·경영지원부
--   PREPAYMENT_WRITE             결제>선결제 세부 — 선결제 생성·수정·삭제             ← 영업·경영지원부·MICE·IMC·관리자 속성 보유자의 역할
--
-- 재실행해도 된다. 다음 DB 파일 번호: 051.

BEGIN;

ALTER TABLE sys_role_permission DROP CONSTRAINT IF EXISTS ck_sys_role_permission;
ALTER TABLE sys_role_permission ADD CONSTRAINT ck_sys_role_permission CHECK (permission IN (
  'NEOTMS_PERMISSION_PROJECT_READ',
  'NEOTMS_PERMISSION_PROJECT_CREATE',
  'NEOTMS_PERMISSION_PROJECT_UPDATE',
  'NEOTMS_PERMISSION_PROJECT_DELETE',
  'NEOTMS_PERMISSION_PROJECT_EMAIL',
  'NEOTMS_PERMISSION_JOB_READ',
  'NEOTMS_PERMISSION_JOB_CREATE',
  'NEOTMS_PERMISSION_JOB_UPDATE',
  'NEOTMS_PERMISSION_JOB_DELETE',
  'NEOTMS_PERMISSION_PO_READ',
  'NEOTMS_PERMISSION_PO_CREATE',
  'NEOTMS_PERMISSION_PO_UPDATE',
  'NEOTMS_PERMISSION_PO_DELETE',
  'NEOTMS_PERMISSION_PO_APPROVE',
  'NEOTMS_PERMISSION_PAYMENT_PO_APPROVE',
  'NEOTMS_PERMISSION_PO_EMAIL',
  'NEOTMS_PERMISSION_TRANSLATOR_READ',
  'NEOTMS_PERMISSION_TRANSLATOR_CREATE',
  'NEOTMS_PERMISSION_TRANSLATOR_UPDATE',
  'NEOTMS_PERMISSION_TRANSLATOR_DELETE',
  'NEOTMS_PERMISSION_INVOICE_READ',
  'NEOTMS_PERMISSION_INVOICE_CREATE',
  'NEOTMS_PERMISSION_INVOICE_UPDATE',
  'NEOTMS_PERMISSION_INVOICE_DELETE',
  'NEOTMS_PERMISSION_CUSTOMER_READ',
  'NEOTMS_PERMISSION_CUSTOMER_CREATE',
  'NEOTMS_PERMISSION_CUSTOMER_UPDATE',
  'NEOTMS_PERMISSION_CUSTOMER_DELETE',
  'NEOTMS_PERMISSION_REPORT_READ',
  'NEOTMS_PERMISSION_DASHBOARD_SALES_READ',
  'NEOTMS_PERMISSION_DASHBOARD_PM_READ',
  'NEOTMS_PERMISSION_MAINTENANCE_READ',
  'NEOTMS_PERMISSION_MAINTENANCE_CREATE',
  'NEOTMS_PERMISSION_MAINTENANCE_UPDATE',
  'NEOTMS_PERMISSION_MAINTENANCE_DELETE',
  'NEOTMS_PERMISSION_STAFF_READ',
  'NEOTMS_PERMISSION_STAFF_UPDATE',
  'NEOTMS_PERMISSION_WORKSPACE_READ',
  'NEOTMS_PERMISSION_DASHBOARD_IMC_READ',
  'NEOTMS_PERMISSION_DASHBOARD_MICE_READ',
  'NEOTMS_PERMISSION_INVOICE_SUBMISSION_READ',
  'NEOTMS_PERMISSION_PAYMENT_PO_READ',
  'NEOTMS_PERMISSION_PREPAYMENT_READ',
  'NEOTMS_PERMISSION_BILLING_REQUEST_READ',
  'NEOTMS_PERMISSION_SETTLEMENT_READ',
  'NEOTMS_PERMISSION_ROLE_ADMIN',
  'NEOTMS_PERMISSION_MY_INFO_READ',
  'NEOTMS_PERMISSION_ERROR_REPORT_READ',
  'NEOTMS_PERMISSION_PROJECT_BILLING_READ',
  'NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST',
  'NEOTMS_PERMISSION_PROJECT_BILLING_SECTION',
  'NEOTMS_PERMISSION_WORKSPACE_PM_SHEET',
  'NEOTMS_PERMISSION_WORKSPACE_SALES_SHEET',
  'NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS',
  'NEOTMS_PERMISSION_SETTLEMENT_DELETE',
  'NEOTMS_PERMISSION_PREPAYMENT_WRITE'
  )) NOT VALID;
ALTER TABLE sys_role_permission VALIDATE CONSTRAINT ck_sys_role_permission;

-- 처음 부여 (이미 있으면 건드리지 않는다)
INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, x.permission, 'db/050'
  FROM sys_role r
  JOIN (VALUES
    ('SALES_MGR', 'NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST'),
    ('L10N',      'NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST'),
    ('PRJ_MGR',   'NEOTMS_PERMISSION_WORKSPACE_PM_SHEET'),
    ('SALES_MGR', 'NEOTMS_PERMISSION_WORKSPACE_SALES_SHEET')
  ) AS x(role_code, permission) ON x.role_code = r.role_code
ON CONFLICT (role_id, permission) DO NOTHING;

-- 청구 확인·정산 확인 칸 — 예전에는 PM 역할만 숨겼다. PM 역할 말고는 모두 본다.
INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_PROJECT_BILLING_SECTION', 'db/050'
  FROM sys_role r
 WHERE r.role_code <> 'PRJ_MGR'
ON CONFLICT (role_id, permission) DO NOTHING;

-- 제출된 인보이스 지급 처리 — 경영지원부 속성을 가진 직원이 있는 역할
INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS', 'db/050'
  FROM sys_role r
 WHERE EXISTS (SELECT 1 FROM staff s
                WHERE s.role_id = r.id AND s.active
                  AND EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = 'NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT'))
ON CONFLICT (role_id, permission) DO NOTHING;

-- 정산 삭제 — 역할 이름이 경지부·경영지원부
INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_SETTLEMENT_DELETE', 'db/050'
  FROM sys_role r
 WHERE trim(r.role_name) IN ('경지부', '경영지원부')
ON CONFLICT (role_id, permission) DO NOTHING;

-- 선결제 쓰기 — 영업·경영지원부·MICE·IMC·관리자 속성을 가진 직원이 있는 역할
INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_PREPAYMENT_WRITE', 'db/050'
  FROM sys_role r
 WHERE EXISTS (SELECT 1 FROM staff s
                WHERE s.role_id = r.id AND s.active
                  AND EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute IN (
                    'NEOTMS_USER_ATTRIBUTE_SALES_MANAGER', 'NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT', 'NEOTMS_USER_ATTRIBUTE_MICE',
                    'NEOTMS_USER_ATTRIBUTE_IMC', 'NEOTMS_USER_ATTRIBUTE_SUPERUSER')))
ON CONFLICT (role_id, permission) DO NOTHING;

-- 시스템관리자 역할은 전부
SELECT sys_role_grant_all_permissions('NEOTMS_SYSADMIN') AS permissions_granted;

COMMIT;
