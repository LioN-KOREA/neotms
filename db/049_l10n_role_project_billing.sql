-- =====================================================================
-- db/049_l10n_role_project_billing.sql  (팀장님 2026-12-17)
-- =====================================================================
-- 1. 새 메뉴 권한 PROJECT_BILLING_READ  — 업무 > 프로젝트 청구 (구조 변경: 권한 이름 목록 CHECK)
-- 2. 새 역할 L10N (role_code 'L10N')       — PM 역할(PRJ_MGR)의 권한을 그대로 복사 + 프로젝트 청구 (데이터만)
--    팀장님이 나중에 역할 관리에서 권한을 고친다. 이미 L10N 역할이 있으면 권한을 건드리지 않는다.
-- 3. 작업 종류 PE (sys_code WORK)          — 감수 바로 아래 (데이터만, 편집 이하 순번 +1)
-- 4. billing_request.vat_zero              — 영세율 청구 요청 표시 (구조 변경: 칸 추가)
--
-- 재실행해도 된다. 다음 DB 파일 번호: 050.

BEGIN;

-- 1. 권한 이름 목록 (NeotmsAuthorities.ts NEOTMS_PERMISSIONS 와 같아야 한다)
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
  'NEOTMS_PERMISSION_PROJECT_BILLING_READ'
  )) NOT VALID;
ALTER TABLE sys_role_permission VALIDATE CONSTRAINT ck_sys_role_permission;

-- 2. L10N 역할 — 새로 만들 때만 PM 역할 권한을 복사한다.
DO $$
DECLARE
  v_new   boolean := NOT EXISTS (SELECT 1 FROM sys_role WHERE role_code = 'L10N');
  v_id    bigint;
BEGIN
  IF v_new THEN
    INSERT INTO sys_role (role_code, role_name, active, created_by)
    VALUES ('L10N', 'L10N', true, 'db/049')
    RETURNING id INTO v_id;

    INSERT INTO sys_role_permission (role_id, permission, created_by)
    SELECT v_id, p.permission, 'db/049'
      FROM sys_role_permission p
      JOIN sys_role r ON r.id = p.role_id AND r.role_code = 'PRJ_MGR'
    ON CONFLICT (role_id, permission) DO NOTHING;
  ELSE
    SELECT id INTO v_id FROM sys_role WHERE role_code = 'L10N';
  END IF;

  -- 프로젝트 청구 메뉴는 L10N 에 늘 있게 한다.
  INSERT INTO sys_role_permission (role_id, permission, created_by)
  VALUES (v_id, 'NEOTMS_PERMISSION_PROJECT_BILLING_READ', 'db/049')
  ON CONFLICT (role_id, permission) DO NOTHING;
END $$;

-- 3. 작업 종류 PE — 감수(2) 아래. 편집 이하는 한 칸씩 뒤로 (이미 PE 가 있으면 건드리지 않는다).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM sys_code WHERE code = 'PE') THEN
    UPDATE sys_code SET ord_no = ord_no + 1 WHERE code_parent = 'WORK' AND ord_no > 2;
    INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
    VALUES ('PE', 'PE', 'Post-editing', 'WORK', 3, true);
  END IF;
END $$;

-- 4. 영세율 청구 요청 — 금액은 늘 공급가로 저장하고, 이 표시가 true 면 세액을 붙이지 않는다.
ALTER TABLE billing_request ADD COLUMN IF NOT EXISTS vat_zero boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN billing_request.vat_zero IS '영세율 청구 요청 (팀장님 2026-12-17). true 면 공급가액 기준으로 세액을 붙이지 않는다(부가세 0).';

-- 시스템관리자 역할은 전부
SELECT sys_role_grant_all_permissions('NEOTMS_SYSADMIN') AS permissions_granted;

COMMIT;

-- 확인: SELECT role_code, role_name FROM sys_role WHERE role_code = 'L10N';
--        SELECT code, ord_no FROM sys_code WHERE code_parent = 'WORK' ORDER BY ord_no;
