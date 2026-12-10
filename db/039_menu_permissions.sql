-- =====================================================================
-- db/039_menu_permissions.sql  (팀장님 2026-12-10)
-- =====================================================================
-- 왼쪽 메뉴 하나하나를 역할 권한으로 켜고 끈다 — 운영관리 > 역할 관리 > 권한 편집.
--
-- 새 권한 8개 (메뉴 하나에 하나):
--   DASHBOARD_IMC_READ       대시보드(IMC)        예전: 나의 업무(WORKSPACE_READ) + IMC 속성
--   INVOICE_SUBMISSION_READ  인보이스 확인·제출   예전: PO 조회(PO_READ), IMC 속성이면 숨김
--   PAYMENT_PO_READ          PO 승인·정산         예전: 결제 조회(INVOICE_READ) — 번역가 인보이스와 같이
--   PREPAYMENT_READ          선결제               예전: 모든 직원, PM 속성이면 숨김
--   BILLING_REQUEST_READ     청구 요청(보기·처리) 예전: 경영지원부 속성
--   SETTLEMENT_READ          정산 확인(보기·등록) 예전: 경영지원부 속성
--   ROLE_ADMIN               역할 관리            예전: 시스템관리자(superuser)만
--   MY_INFO_READ             내 정보              예전: 모든 직원
--
-- 바꾼 날 메뉴가 사라지는 사람이 없게, 지금 그 메뉴를 보는 사람들의 역할에 미리 넣는다(아래 2절).
-- 같은 역할의 다른 사람에게도 보이게 될 수 있다 — 팀장님 결정(가: 역할 권한만으로).
-- 시스템관리자 역할은 sys_role_grant_all_permissions 로 전부.
--
-- 재실행해도 된다 (CHECK 는 지우고 다시, 권한은 ON CONFLICT DO NOTHING).
-- 다음 DB 파일 번호: 040.

BEGIN;

-- ---------------------------------------------------------------------
-- 1. 권한 이름 목록 (NeotmsAuthorities.ts NEOTMS_PERMISSIONS 와 같아야 한다)
-- ---------------------------------------------------------------------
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
  'NEOTMS_PERMISSION_INVOICE_SUBMISSION_READ',
  'NEOTMS_PERMISSION_PAYMENT_PO_READ',
  'NEOTMS_PERMISSION_PREPAYMENT_READ',
  'NEOTMS_PERMISSION_BILLING_REQUEST_READ',
  'NEOTMS_PERMISSION_SETTLEMENT_READ',
  'NEOTMS_PERMISSION_ROLE_ADMIN',
  'NEOTMS_PERMISSION_MY_INFO_READ'
  )) NOT VALID;
ALTER TABLE sys_role_permission VALIDATE CONSTRAINT ck_sys_role_permission;

-- ---------------------------------------------------------------------
-- 2. 지금 보이는 사람들의 역할에 미리 넣기
-- ---------------------------------------------------------------------
-- 대시보드(IMC) — IMC 속성 직원이 쓰는 역할
INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_DASHBOARD_IMC_READ', 'db/039'
  FROM sys_role r
 WHERE (EXISTS (SELECT 1 FROM staff s WHERE s.role_id = r.id AND s.active AND EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = 'NEOTMS_USER_ATTRIBUTE_IMC')))
ON CONFLICT (role_id, permission) DO NOTHING;

-- 인보이스 확인·제출 — PO 조회가 있는 역할 중 IMC 아닌 직원이 쓰는(또는 아직 아무도 안 쓰는) 역할
INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_INVOICE_SUBMISSION_READ', 'db/039'
  FROM sys_role r
 WHERE (EXISTS (SELECT 1 FROM sys_role_permission p WHERE p.role_id = r.id AND p.permission = 'NEOTMS_PERMISSION_PO_READ') AND (EXISTS (SELECT 1 FROM staff s WHERE s.role_id = r.id AND s.active AND NOT EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = 'NEOTMS_USER_ATTRIBUTE_IMC')) OR NOT EXISTS (SELECT 1 FROM staff s WHERE s.role_id = r.id AND s.active)))
ON CONFLICT (role_id, permission) DO NOTHING;

-- PO 승인·정산 — 결제 조회가 있는 역할
INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_PAYMENT_PO_READ', 'db/039'
  FROM sys_role r
 WHERE (EXISTS (SELECT 1 FROM sys_role_permission p WHERE p.role_id = r.id AND p.permission = 'NEOTMS_PERMISSION_INVOICE_READ'))
ON CONFLICT (role_id, permission) DO NOTHING;

-- 선결제 — PM 사용자(PM 속성, 경영지원부·superuser 아님)만 쓰는 역할을 뺀 모든 역할
INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_PREPAYMENT_READ', 'db/039'
  FROM sys_role r
 WHERE (EXISTS (SELECT 1 FROM staff s WHERE s.role_id = r.id AND s.active AND NOT (EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = 'NEOTMS_USER_ATTRIBUTE_PM') AND NOT EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = 'NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT') AND NOT EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = 'NEOTMS_USER_ATTRIBUTE_SUPERUSER'))) OR NOT EXISTS (SELECT 1 FROM staff s WHERE s.role_id = r.id AND s.active))
ON CONFLICT (role_id, permission) DO NOTHING;

-- 청구 요청 — 경영지원부 속성 직원이 쓰는 역할
INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_BILLING_REQUEST_READ', 'db/039'
  FROM sys_role r
 WHERE (EXISTS (SELECT 1 FROM staff s WHERE s.role_id = r.id AND s.active AND EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = 'NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT')))
ON CONFLICT (role_id, permission) DO NOTHING;

-- 정산 확인 — 경영지원부 속성 직원이 쓰는 역할
INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_SETTLEMENT_READ', 'db/039'
  FROM sys_role r
 WHERE (EXISTS (SELECT 1 FROM staff s WHERE s.role_id = r.id AND s.active AND EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = s.id AND a.attribute = 'NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT')))
ON CONFLICT (role_id, permission) DO NOTHING;

-- 내 정보 — 모든 역할
INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_MY_INFO_READ', 'db/039'
  FROM sys_role r
 WHERE (true)
ON CONFLICT (role_id, permission) DO NOTHING;

-- 역할 관리(ROLE_ADMIN)는 시스템관리자만 — 아래 3절.

-- ---------------------------------------------------------------------
-- 3. 시스템관리자 역할은 전부
-- ---------------------------------------------------------------------
SELECT sys_role_grant_all_permissions('NEOTMS_SYSADMIN') AS permissions_granted;

COMMIT;

-- 확인: 새 권한별 역할 수
-- SELECT permission, count(*) FROM sys_role_permission WHERE created_by = 'db/039' GROUP BY 1 ORDER BY 1;
