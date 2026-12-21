-- =====================================================================
-- NEOTMS :: 003_access_control.sql
-- Who may do what. Run last, after 001 and 002.
-- =====================================================================
--
-- THIS FILE ONLY GRANTS. The tables it grants into (sys_role_permission,
-- staff_attribute), the vocabulary CHECK that says which permission names
-- exist, and the two functions below all live in 001; the roles they are
-- granted to live in 002. Keeping the grants apart from both is the point
-- of a third file: a grant is the one thing here that a business decision
-- changes, and it should be possible to read what a role may do without
-- reading a schema.
--
-- ---------------------------------------------------------------------
-- THE PERMISSION VOCABULARY IS IN THE SCHEMA, NOT IN THIS FILE
-- ---------------------------------------------------------------------
--   ck_sys_role_permission on sys_role_permission lists every permission
--   name this build knows, and neotms_known_permissions() reads the list
--   back OUT of that constraint. So there is exactly one place to add a
--   permission -- 001 -- and no way for this file to grant a name the
--   application does not implement: the INSERT is refused.
--
--   Adding a permission therefore means editing 001's CHECK and running
--   sys_role_grant_all_permissions('NEOTMS_SYSADMIN') again, which is
--   what the last statement of this file does.
--
-- ---------------------------------------------------------------------
-- NOBODY GETS THE SUPERUSER ATTRIBUTE
-- ---------------------------------------------------------------------
--   NEOTMS_USER_ATTRIBUTE_SUPERUSER overrides every permission check, and
--   this file grants it to nobody. The first real superuser arrives
--   through staff_bootstrap_superuser(), which runs on the first sign-in
--   of a holder of LPX's lpx.admin.access authority -- so the right comes
--   from the account system, where it can be taken away again, rather
--   than from a row somebody inserted here.
--
--   staff_attribute is seeded EMPTY on purpose, for the same reason: 담당영업
--   and 담당PM are facts about people this database has none of yet.
--
-- ---------------------------------------------------------------------
-- RE-RUNNABLE
-- ---------------------------------------------------------------------
--   Every grant is ON CONFLICT DO NOTHING on (role_id, permission), and
--   the superuser call is idempotent by construction. Re-running this file
--   restores the shipped grants and removes none that an administrator has
--   added in 사용자 관리.
--
-- ---------------------------------------------------------------------
-- NO TRANSACTION AROUND THIS FILE, DELIBERATELY
-- ---------------------------------------------------------------------
--   This file is pasted into the Supabase SQL editor, which wraps a
--   submission in its own transaction and rejects psql's `\` commands. So
--   there is no BEGIN/COMMIT and no `\set ON_ERROR_STOP` here -- and the
--   consequence is that a PARTIAL application has to be recoverable by
--   re-running the whole file, which is what makes the idempotence above a
--   requirement rather than a convenience.
-- =====================================================================

-- =====================================================================
-- 1. L10N -- 템플릿 프로젝트 생성 and the 청구 flow
-- =====================================================================
--
-- A narrow role, and narrow on purpose: these six rights are what one job
-- needs, and listing them is cheaper than reasoning about what a broader
-- role would also have picked up.
--
--   PROJECT_TEMPLATE          run and edit 템플릿 프로젝트 생성
--   PO_APPROVE                the templates auto-approve the POs they
--                             create, so without this the run half-fails
--   PROJECT_BILLING_SECTION   see the 청구·정산 section at all
--   PROJECT_BILLING_READ      read the rows in it
--   PROJECT_BILLING_REQUEST   send a 청구 요청 to 경영지원부
--   REPORT_READ               the reports, which is how the numbers the
--                             청구 requests are checked against are read

INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, p.permission, 'neotms-seed'
  FROM sys_role r,
       (VALUES
          ('NEOTMS_PERMISSION_PROJECT_TEMPLATE'),
          ('NEOTMS_PERMISSION_PO_APPROVE'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_SECTION'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_READ'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST'),
          ('NEOTMS_PERMISSION_REPORT_READ')
       ) AS p(permission)
 WHERE r.role_code = 'L10N'
ON CONFLICT (role_id, permission) DO NOTHING;

-- =====================================================================
-- 2. 대표자 -- the reports, and nothing else
-- =====================================================================
--
-- One permission, which is the whole role. 보고서 is read-only and
-- aggregate, so it is the one screen that can be handed out without also
-- handing out the ability to change what it reports on.

INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, 'NEOTMS_PERMISSION_REPORT_READ', 'neotms-seed'
  FROM sys_role r
 WHERE r.role_code = 'CEO'
ON CONFLICT (role_id, permission) DO NOTHING;

-- =====================================================================
-- 3. 시스템관리자 -- every permission this build knows
-- =====================================================================
--
-- The function reads the vocabulary out of ck_sys_role_permission rather
-- than taking a list, so this grant cannot drift from the schema: a
-- permission added to 001 and not re-granted here is simply missing from
-- the superuser, and re-running this file is the fix.
--
-- It RETURNS the role's resulting permission count, which is worth
-- reading: if it is not the number of permissions in 001's CHECK, 001 and
-- this file were applied from different versions.

SELECT sys_role_grant_all_permissions('NEOTMS_SYSADMIN') AS superuser_permissions;

-- =====================================================================
-- 4. What is deliberately granted to NOBODY
-- =====================================================================
--
-- NEOTMS_PERMISSION_PO_EMAIL has no feature behind it yet. Granting it
-- would be granting the ability to do nothing -- and it would then look,
-- to the next reader of 사용자 관리, like a right somebody deliberately
-- handed out.
--
-- NEOTMS_PERMISSION_WORKSPACE_READ is withheld for a different reason:
-- 나의 업무 is only useful to somebody who is a PM, and the obvious
-- broad grant (everybody who can read a project) would hand the sheet to
-- people for whom it is an empty screen with a 열 관리 button. It is a
-- right an administrator gives per role, on 사용자 관리.
--
-- Both are in the vocabulary and both are held by 시스템관리자, because
-- section 3 grants the whole vocabulary. That is the superuser's
-- definition and not an exception made for these two.

-- =====================================================================
-- 5. What this file should have left behind
-- =====================================================================
--
--   SELECT r.role_code, count(*)
--     FROM sys_role_permission p JOIN sys_role r ON r.id = p.role_id
--    GROUP BY r.role_code ORDER BY 1;
--
--     CEO               1
--     L10N              6
--     NEOTMS_SYSADMIN  <every permission in 001's CHECK>
--
--   SELECT count(*) FROM staff_attribute;   -- 0, see the header

