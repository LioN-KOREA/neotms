-- =====================================================================
-- db/051_attribute_permissions.sql  (팀장님 2026-12-17)
-- =====================================================================
-- 직원 속성(IMC·MICE·경영지원부·담당PM)으로 정하던 규칙 4개를 역할 관리(권한 편집)의 세부 권한으로 옮긴다.
-- 구조 변경은 권한 이름 목록 CHECK 하나(항목 4개 추가). 나머지는 데이터(처음 부여)다. db/050 과 같은 방식.
-- 시스템관리자 속성(관리자 우회)은 그대로 둔다.
--
--   WORKSPACE_IMC_SHEET   나의 업무 세부 — IMC 업무 워크시트        ← IMC 속성 직원이 있는 역할
--   WORKSPACE_MICE_SHEET  나의 업무 세부 — MICE 업무 워크시트·대시보드 편집 ← MICE 속성 직원이 있는 역할, 이름이 MICE 인 역할
--   PO_FINANCE_VIEW       PO 세부 — 경영지원부 화면(PO 목록 승인된 것 기본·PO 창 세금 칸)  ← 경영지원부·시스템관리자 속성 직원이 있는 역할
--   PM_OWN_VIEW           PO 세부 — PM 화면(PO·작업 목록 내 것 위주)  ← 활동 직원 전원이 담당PM 속성이고 경영지원부·관리자 속성이 없는 역할
--                         (일부만 PM 인 역할은 다른 사람 화면이 바뀌지 않게 부여하지 않는다 — 역할 관리에서 정한다)
--
-- 재실행해도 된다. 다음 DB 파일 번호: 052.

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
  'NEOTMS_PERMISSION_PREPAYMENT_WRITE',
  'NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET',
  'NEOTMS_PERMISSION_WORKSPACE_MICE_SHEET',
  'NEOTMS_PERMISSION_PO_FINANCE_VIEW',
  'NEOTMS_PERMISSION_PM_OWN_VIEW'
  )) NOT VALID;
ALTER TABLE sys_role_permission VALIDATE CONSTRAINT ck_sys_role_permission;

-- IMC·MICE 업무 워크시트
INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET', 'db/051'
  FROM sys_role r
 WHERE EXISTS (SELECT 1 FROM staff s WHERE s.role_id = r.id AND s.active
                 AND EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = 'NEOTMS_USER_ATTRIBUTE_IMC'))
ON CONFLICT (role_id, permission) DO NOTHING;

INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_WORKSPACE_MICE_SHEET', 'db/051'
  FROM sys_role r
 WHERE upper(trim(r.role_name)) = 'MICE'
    OR EXISTS (SELECT 1 FROM staff s WHERE s.role_id = r.id AND s.active
                 AND EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = 'NEOTMS_USER_ATTRIBUTE_MICE'))
ON CONFLICT (role_id, permission) DO NOTHING;

-- 경영지원부 화면 — 경영지원부·시스템관리자 속성 직원이 있는 역할
INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_PO_FINANCE_VIEW', 'db/051'
  FROM sys_role r
 WHERE EXISTS (SELECT 1 FROM staff s WHERE s.role_id = r.id AND s.active
                 AND EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id
                               AND a.attribute IN ('NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT', 'NEOTMS_USER_ATTRIBUTE_SUPERUSER')))
ON CONFLICT (role_id, permission) DO NOTHING;

-- PM 화면 — 활동 직원 전원이 담당PM 속성이고, 경영지원부·관리자 속성이 없는 역할 (시스템관리자 역할 제외)
INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_PM_OWN_VIEW', 'db/051'
  FROM sys_role r
 WHERE r.role_code <> 'NEOTMS_SYSADMIN'
   AND EXISTS (SELECT 1 FROM staff s WHERE s.role_id = r.id AND s.active)
   AND NOT EXISTS (SELECT 1 FROM staff s
                    WHERE s.role_id = r.id AND s.active
                      AND (NOT EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = 'NEOTMS_USER_ATTRIBUTE_PM')
                           OR EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id
                                        AND a.attribute IN ('NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT', 'NEOTMS_USER_ATTRIBUTE_SUPERUSER'))))
ON CONFLICT (role_id, permission) DO NOTHING;

-- 시스템관리자 역할은 전부
SELECT sys_role_grant_all_permissions('NEOTMS_SYSADMIN') AS permissions_granted;

COMMIT;
