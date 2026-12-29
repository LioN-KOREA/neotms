-- =====================================================================
-- NEOTMS :: 005_access_control.sql
-- Who may do what. Run LAST, after 004_initial_seeding.sql.
-- =====================================================================
--
-- THIS FILE ONLY GRANTS. The tables it grants into (sys_role_permission,
-- staff_attribute), the vocabulary CHECK that says which permission names
-- exist, and the two functions below all live in 001; the roles they are
-- granted to live in 004_initial_seeding.sql. Keeping the grants apart from both is the point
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
-- WHERE THESE GRANTS CAME FROM
-- ---------------------------------------------------------------------
--   They are the live dev database as it stood on 2026-12-21, exported as
--   role.csv + role_permissions.csv and written out per role below. Every
--   one of the 255 rows was checked against 001's vocabulary first; none
--   was unknown, and no permission in the vocabulary is granted to nobody.
--
--   So this file is now a RECORD of decisions taken on 사용자 관리 over
--   2026-11 and 2026-12, not a design. Where a role's list looks uneven --
--   IMC has PO_EMAIL and MICE does not, 대표자 has no MY_INFO_READ -- that
--   is the history, and the per-role notes say so rather than tidying it.
--
--   THREE ROLE CODES WERE NOT TAKEN FROM THE EXPORT. 경영지원부, IMC and
--   MICE were created by hand in 사용자 관리, so dev holds them under codes
--   newRoleCode() minted -- ROLE_ plus 32 hex digits, random per database
--   and meaningless anywhere else. 002 gives them NEOTMS_HRMGMT,
--   NEOTMS_IMC and NEOTMS_MICE, and the grants below follow 002. Nothing
--   in lambdas/ or frontend/src reads any of the three by code.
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
-- 1. 영업담당자 -- sells the work and owns the commercial side
-- =====================================================================
-- The full operating set for 고객사 / 번역가 / 프로젝트 / 작업 / 발주, plus the
-- three things that are this role's alone: 대시보드-영업, the 영업 업무
-- 워크시트, and 청구 요청.
--
-- What it does NOT get is the delivery-finance half -- 인보이스, 정산 and
-- 결제 are 경영지원부's and PM's. 선결제 is the exception: 영업 takes the
-- money in, so it reads AND writes there.
--
-- 31 permissions.

INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, p.permission, 'neotms-seed'
  FROM sys_role r,
       (VALUES
          ('NEOTMS_PERMISSION_PROJECT_READ'),
          ('NEOTMS_PERMISSION_PROJECT_CREATE'),
          ('NEOTMS_PERMISSION_PROJECT_UPDATE'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_WRITE'),
          ('NEOTMS_PERMISSION_PROJECT_DELETE'),
          ('NEOTMS_PERMISSION_PROJECT_EMAIL'),
          ('NEOTMS_PERMISSION_JOB_READ'),
          ('NEOTMS_PERMISSION_JOB_CREATE'),
          ('NEOTMS_PERMISSION_JOB_UPDATE'),
          ('NEOTMS_PERMISSION_JOB_DELETE'),
          ('NEOTMS_PERMISSION_PO_READ'),
          ('NEOTMS_PERMISSION_PO_CREATE'),
          ('NEOTMS_PERMISSION_PO_UPDATE'),
          ('NEOTMS_PERMISSION_PO_DELETE'),
          ('NEOTMS_PERMISSION_PO_APPROVE'),
          ('NEOTMS_PERMISSION_PO_EMAIL'),
          ('NEOTMS_PERMISSION_TRANSLATOR_READ'),
          ('NEOTMS_PERMISSION_TRANSLATOR_CREATE'),
          ('NEOTMS_PERMISSION_TRANSLATOR_UPDATE'),
          ('NEOTMS_PERMISSION_TRANSLATOR_DELETE'),
          ('NEOTMS_PERMISSION_CUSTOMER_READ'),
          ('NEOTMS_PERMISSION_CUSTOMER_CREATE'),
          ('NEOTMS_PERMISSION_CUSTOMER_UPDATE'),
          ('NEOTMS_PERMISSION_CUSTOMER_DELETE'),
          ('NEOTMS_PERMISSION_DASHBOARD_SALES_READ'),
          ('NEOTMS_PERMISSION_WORKSPACE_READ'),
          ('NEOTMS_PERMISSION_PREPAYMENT_READ'),
          ('NEOTMS_PERMISSION_MY_INFO_READ'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_SECTION'),
          ('NEOTMS_PERMISSION_WORKSPACE_SALES_SHEET'),
          ('NEOTMS_PERMISSION_PREPAYMENT_WRITE')
       ) AS p(permission)
 WHERE r.role_code = 'SALES_MGR'
ON CONFLICT (role_id, permission) DO NOTHING;

-- =====================================================================
-- 2. 프로젝트 매니저(PM) -- runs delivery
-- =====================================================================
-- The same operating set as 영업담당자, swapping the sales screens for the
-- delivery ones: the PM 업무 워크시트, PM_OWN_VIEW (the sheet reads as
-- "mine" rather than as everybody's), 인보이스 end to end, and 결제's
-- 발주 승인.
--
-- PM IS THE ONE ROLE WITHOUT PROJECT_BILLING_SECTION, and that is the rule
-- db/050 wrote down on 2026-12-17: every role except PM sees the 청구 확인
-- 정산 확인 칸 on 프로젝트 상세. Do not "fix" its absence here.
--
-- 35 permissions.

INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, p.permission, 'neotms-seed'
  FROM sys_role r,
       (VALUES
          ('NEOTMS_PERMISSION_PROJECT_READ'),
          ('NEOTMS_PERMISSION_PROJECT_CREATE'),
          ('NEOTMS_PERMISSION_PROJECT_UPDATE'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_WRITE'),
          ('NEOTMS_PERMISSION_PROJECT_DELETE'),
          ('NEOTMS_PERMISSION_PROJECT_EMAIL'),
          ('NEOTMS_PERMISSION_JOB_READ'),
          ('NEOTMS_PERMISSION_JOB_CREATE'),
          ('NEOTMS_PERMISSION_JOB_UPDATE'),
          ('NEOTMS_PERMISSION_JOB_DELETE'),
          ('NEOTMS_PERMISSION_PO_READ'),
          ('NEOTMS_PERMISSION_PO_CREATE'),
          ('NEOTMS_PERMISSION_PO_UPDATE'),
          ('NEOTMS_PERMISSION_PO_DELETE'),
          ('NEOTMS_PERMISSION_PO_APPROVE'),
          ('NEOTMS_PERMISSION_PAYMENT_PO_APPROVE'),
          ('NEOTMS_PERMISSION_PO_EMAIL'),
          ('NEOTMS_PERMISSION_TRANSLATOR_READ'),
          ('NEOTMS_PERMISSION_TRANSLATOR_CREATE'),
          ('NEOTMS_PERMISSION_TRANSLATOR_UPDATE'),
          ('NEOTMS_PERMISSION_TRANSLATOR_DELETE'),
          ('NEOTMS_PERMISSION_INVOICE_READ'),
          ('NEOTMS_PERMISSION_INVOICE_CREATE'),
          ('NEOTMS_PERMISSION_INVOICE_UPDATE'),
          ('NEOTMS_PERMISSION_INVOICE_DELETE'),
          ('NEOTMS_PERMISSION_CUSTOMER_READ'),
          ('NEOTMS_PERMISSION_CUSTOMER_CREATE'),
          ('NEOTMS_PERMISSION_CUSTOMER_UPDATE'),
          ('NEOTMS_PERMISSION_CUSTOMER_DELETE'),
          ('NEOTMS_PERMISSION_DASHBOARD_PM_READ'),
          ('NEOTMS_PERMISSION_WORKSPACE_READ'),
          ('NEOTMS_PERMISSION_INVOICE_SUBMISSION_READ'),
          ('NEOTMS_PERMISSION_PAYMENT_PO_READ'),
          ('NEOTMS_PERMISSION_MY_INFO_READ'),
          ('NEOTMS_PERMISSION_WORKSPACE_PM_SHEET'),
          ('NEOTMS_PERMISSION_PM_OWN_VIEW')
       ) AS p(permission)
 WHERE r.role_code = 'PRJ_MGR'
ON CONFLICT (role_id, permission) DO NOTHING;

-- =====================================================================
-- 3. 경영지원부 -- the money
-- =====================================================================
-- Narrow on the operating screens and deep on the financial ones. It holds
-- no 고객사 and no 번역가 rights at all, and only JOB_READ / PO_READ -- but
-- it is the only role besides 시스템관리자 with 제출된 인보이스 지급 처리,
-- 정산 삭제 and PO_FINANCE_VIEW (발주 원가).
--
-- BILLING_REQUEST_READ is the other end of 영업·IMC·MICE·L10N's
-- PROJECT_BILLING_REQUEST: they raise a 청구 요청, this role reads it.
--
-- 22 permissions.

INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, p.permission, 'neotms-seed'
  FROM sys_role r,
       (VALUES
          ('NEOTMS_PERMISSION_PROJECT_READ'),
          ('NEOTMS_PERMISSION_PROJECT_CREATE'),
          ('NEOTMS_PERMISSION_PROJECT_UPDATE'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_WRITE'),
          ('NEOTMS_PERMISSION_PROJECT_DELETE'),
          ('NEOTMS_PERMISSION_JOB_READ'),
          ('NEOTMS_PERMISSION_PO_READ'),
          ('NEOTMS_PERMISSION_PAYMENT_PO_APPROVE'),
          ('NEOTMS_PERMISSION_INVOICE_READ'),
          ('NEOTMS_PERMISSION_INVOICE_CREATE'),
          ('NEOTMS_PERMISSION_INVOICE_UPDATE'),
          ('NEOTMS_PERMISSION_INVOICE_DELETE'),
          ('NEOTMS_PERMISSION_REPORT_READ'),
          ('NEOTMS_PERMISSION_PAYMENT_PO_READ'),
          ('NEOTMS_PERMISSION_PREPAYMENT_READ'),
          ('NEOTMS_PERMISSION_BILLING_REQUEST_READ'),
          ('NEOTMS_PERMISSION_SETTLEMENT_READ'),
          ('NEOTMS_PERMISSION_MY_INFO_READ'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_SECTION'),
          ('NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS'),
          ('NEOTMS_PERMISSION_SETTLEMENT_DELETE'),
          ('NEOTMS_PERMISSION_PREPAYMENT_WRITE'),
          ('NEOTMS_PERMISSION_PO_FINANCE_VIEW')
       ) AS p(permission)
 WHERE r.role_code = 'NEOTMS_HRMGMT'
ON CONFLICT (role_id, permission) DO NOTHING;

-- =====================================================================
-- 4. IMC -- the IMC 사업부
-- =====================================================================
-- A 사업부 role: the operating set, its own 대시보드-IMC and IMC 업무
-- 워크시트, and 청구 요청. Settlement and invoicing stay out.
--
-- 25 permissions.

INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, p.permission, 'neotms-seed'
  FROM sys_role r,
       (VALUES
          ('NEOTMS_PERMISSION_PROJECT_READ'),
          ('NEOTMS_PERMISSION_PROJECT_CREATE'),
          ('NEOTMS_PERMISSION_PROJECT_UPDATE'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_WRITE'),
          ('NEOTMS_PERMISSION_PROJECT_DELETE'),
          ('NEOTMS_PERMISSION_JOB_READ'),
          ('NEOTMS_PERMISSION_JOB_CREATE'),
          ('NEOTMS_PERMISSION_JOB_UPDATE'),
          ('NEOTMS_PERMISSION_JOB_DELETE'),
          ('NEOTMS_PERMISSION_PO_READ'),
          ('NEOTMS_PERMISSION_PO_CREATE'),
          ('NEOTMS_PERMISSION_PO_UPDATE'),
          ('NEOTMS_PERMISSION_PO_DELETE'),
          ('NEOTMS_PERMISSION_PO_APPROVE'),
          ('NEOTMS_PERMISSION_PO_EMAIL'),
          ('NEOTMS_PERMISSION_CUSTOMER_READ'),
          ('NEOTMS_PERMISSION_CUSTOMER_CREATE'),
          ('NEOTMS_PERMISSION_CUSTOMER_UPDATE'),
          ('NEOTMS_PERMISSION_CUSTOMER_DELETE'),
          ('NEOTMS_PERMISSION_WORKSPACE_READ'),
          ('NEOTMS_PERMISSION_DASHBOARD_IMC_READ'),
          ('NEOTMS_PERMISSION_MY_INFO_READ'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_SECTION'),
          ('NEOTMS_PERMISSION_PREPAYMENT_WRITE'),
          ('NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET')
       ) AS p(permission)
 WHERE r.role_code = 'NEOTMS_IMC'
ON CONFLICT (role_id, permission) DO NOTHING;

-- =====================================================================
-- 5. MICE -- the MICE 사업부
-- =====================================================================
-- The mirror of IMC, pointed at 대시보드-MICE and the MICE 업무 워크시트.
-- The two differ in a handful of rows only because they were granted by
-- hand, one screen at a time -- MICE has the 번역가 rights IMC does not,
-- and IMC has PO_EMAIL. Neither asymmetry is load-bearing.
--
-- 26 permissions.

INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, p.permission, 'neotms-seed'
  FROM sys_role r,
       (VALUES
          ('NEOTMS_PERMISSION_PROJECT_READ'),
          ('NEOTMS_PERMISSION_PROJECT_CREATE'),
          ('NEOTMS_PERMISSION_PROJECT_UPDATE'),
          ('NEOTMS_PERMISSION_PROJECT_DELETE'),
          ('NEOTMS_PERMISSION_JOB_READ'),
          ('NEOTMS_PERMISSION_JOB_CREATE'),
          ('NEOTMS_PERMISSION_JOB_UPDATE'),
          ('NEOTMS_PERMISSION_JOB_DELETE'),
          ('NEOTMS_PERMISSION_PO_READ'),
          ('NEOTMS_PERMISSION_PO_CREATE'),
          ('NEOTMS_PERMISSION_PO_UPDATE'),
          ('NEOTMS_PERMISSION_PO_DELETE'),
          ('NEOTMS_PERMISSION_PO_APPROVE'),
          ('NEOTMS_PERMISSION_TRANSLATOR_READ'),
          ('NEOTMS_PERMISSION_TRANSLATOR_CREATE'),
          ('NEOTMS_PERMISSION_TRANSLATOR_UPDATE'),
          ('NEOTMS_PERMISSION_CUSTOMER_READ'),
          ('NEOTMS_PERMISSION_CUSTOMER_CREATE'),
          ('NEOTMS_PERMISSION_CUSTOMER_UPDATE'),
          ('NEOTMS_PERMISSION_WORKSPACE_READ'),
          ('NEOTMS_PERMISSION_DASHBOARD_MICE_READ'),
          ('NEOTMS_PERMISSION_MY_INFO_READ'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST'),
          ('NEOTMS_PERMISSION_PREPAYMENT_WRITE'),
          ('NEOTMS_PERMISSION_WORKSPACE_MICE_SHEET')
       ) AS p(permission)
 WHERE r.role_code = 'NEOTMS_MICE'
ON CONFLICT (role_id, permission) DO NOTHING;

-- =====================================================================
-- 6. L10N -- 템플릿 프로젝트 생성 and the 청구 flow
-- =====================================================================
-- This role started as six permissions and is now twenty-five: it was
-- widened in 사용자 관리 through 2026-12 as it took on ordinary project
-- work alongside the template runs. The original six are still the reason
-- it exists --
--
--   PROJECT_TEMPLATE          run and edit 템플릿 프로젝트 생성
--   PO_APPROVE                the templates auto-approve the POs they
--                             create, so without this the run half-fails
--   PROJECT_BILLING_SECTION   see the 청구·정산 section at all
--   PROJECT_BILLING_READ      read the rows in it
--   PROJECT_BILLING_REQUEST   send a 청구 요청 to 경영지원부
--   REPORT_READ               the reports, which is how the numbers the
--                             청구 requests are checked against are read
--
-- -- and PROJECT_BILLING_READ is still only ever granted to this role.
--
-- 25 permissions.

INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, p.permission, 'neotms-seed'
  FROM sys_role r,
       (VALUES
          ('NEOTMS_PERMISSION_PROJECT_READ'),
          ('NEOTMS_PERMISSION_PROJECT_CREATE'),
          ('NEOTMS_PERMISSION_PROJECT_UPDATE'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_WRITE'),
          ('NEOTMS_PERMISSION_PROJECT_DELETE'),
          ('NEOTMS_PERMISSION_JOB_READ'),
          ('NEOTMS_PERMISSION_JOB_CREATE'),
          ('NEOTMS_PERMISSION_JOB_UPDATE'),
          ('NEOTMS_PERMISSION_JOB_DELETE'),
          ('NEOTMS_PERMISSION_PO_READ'),
          ('NEOTMS_PERMISSION_PO_CREATE'),
          ('NEOTMS_PERMISSION_PO_UPDATE'),
          ('NEOTMS_PERMISSION_PO_DELETE'),
          ('NEOTMS_PERMISSION_PO_APPROVE'),
          ('NEOTMS_PERMISSION_TRANSLATOR_READ'),
          ('NEOTMS_PERMISSION_CUSTOMER_READ'),
          ('NEOTMS_PERMISSION_CUSTOMER_CREATE'),
          ('NEOTMS_PERMISSION_CUSTOMER_UPDATE'),
          ('NEOTMS_PERMISSION_CUSTOMER_DELETE'),
          ('NEOTMS_PERMISSION_REPORT_READ'),
          ('NEOTMS_PERMISSION_DASHBOARD_PM_READ'),
          ('NEOTMS_PERMISSION_MY_INFO_READ'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_READ'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_SECTION'),
          ('NEOTMS_PERMISSION_PROJECT_TEMPLATE')
       ) AS p(permission)
 WHERE r.role_code = 'L10N'
ON CONFLICT (role_id, permission) DO NOTHING;

-- =====================================================================
-- 7. 대표자 -- reads the business, and can act on it
-- =====================================================================
-- This was one permission (REPORT_READ) when the role was added in
-- 2026-12-18 and is now thirty, including PROJECT_DELETE, CUSTOMER_DELETE
-- and TRANSLATOR_DELETE. It is a 대표자's account rather than a read-only
-- reporting account, so the label is doing less work than it looks like.
--
-- It is also the only role with every 대시보드 (영업, PM, IMC, MICE) and
-- the only one besides 시스템관리자 that reads 정산 without being able to
-- delete it. It has no MY_INFO_READ, which every other role has.
--
-- 30 permissions.

INSERT INTO sys_role_permission (role_id, permission, created_by)
SELECT r.id, p.permission, 'neotms-seed'
  FROM sys_role r,
       (VALUES
          ('NEOTMS_PERMISSION_PROJECT_READ'),
          ('NEOTMS_PERMISSION_PROJECT_CREATE'),
          ('NEOTMS_PERMISSION_PROJECT_UPDATE'),
          ('NEOTMS_PERMISSION_PROJECT_BILLING_WRITE'),
          ('NEOTMS_PERMISSION_PROJECT_DELETE'),
          ('NEOTMS_PERMISSION_PROJECT_EMAIL'),
          ('NEOTMS_PERMISSION_JOB_READ'),
          ('NEOTMS_PERMISSION_PO_READ'),
          ('NEOTMS_PERMISSION_PAYMENT_PO_APPROVE'),
          ('NEOTMS_PERMISSION_TRANSLATOR_READ'),
          ('NEOTMS_PERMISSION_TRANSLATOR_CREATE'),
          ('NEOTMS_PERMISSION_TRANSLATOR_UPDATE'),
          ('NEOTMS_PERMISSION_TRANSLATOR_DELETE'),
          ('NEOTMS_PERMISSION_INVOICE_READ'),
          ('NEOTMS_PERMISSION_INVOICE_CREATE'),
          ('NEOTMS_PERMISSION_INVOICE_UPDATE'),
          ('NEOTMS_PERMISSION_CUSTOMER_READ'),
          ('NEOTMS_PERMISSION_CUSTOMER_CREATE'),
          ('NEOTMS_PERMISSION_CUSTOMER_UPDATE'),
          ('NEOTMS_PERMISSION_CUSTOMER_DELETE'),
          ('NEOTMS_PERMISSION_REPORT_READ'),
          ('NEOTMS_PERMISSION_DASHBOARD_SALES_READ'),
          ('NEOTMS_PERMISSION_DASHBOARD_PM_READ'),
          ('NEOTMS_PERMISSION_WORKSPACE_READ'),
          ('NEOTMS_PERMISSION_DASHBOARD_IMC_READ'),
          ('NEOTMS_PERMISSION_DASHBOARD_MICE_READ'),
          ('NEOTMS_PERMISSION_INVOICE_SUBMISSION_READ'),
          ('NEOTMS_PERMISSION_PAYMENT_PO_READ'),
          ('NEOTMS_PERMISSION_PREPAYMENT_READ'),
          ('NEOTMS_PERMISSION_BILLING_REQUEST_READ'),
          ('NEOTMS_PERMISSION_SETTLEMENT_READ')
       ) AS p(permission)
 WHERE r.role_code = 'CEO'
ON CONFLICT (role_id, permission) DO NOTHING;
-- =====================================================================
-- 7b. WHY db/010's GRANTS LEFT NOTHING BEHIND HERE
-- =====================================================================
--
-- db/005_access_control.sql (section 7b) carried two grant statements:
-- it added 청구 작성 to every role holding 프로젝트 수정 except MICE, and
-- removed the 청구 섹션 MICE had been given. Neither survives into this
-- file, and that is the correct outcome rather than an oversight.
--
-- This file was re-exported from the live dev database on 2026-12-21,
-- AFTER db/010 had been applied to it. So 010's effect is already in the
-- literal lists above: NEOTMS_PERMISSION_PROJECT_BILLING_WRITE appears in
-- six of the seven role blocks -- all but MICE -- and no block grants
-- NEOTMS_PERMISSION_PROJECT_BILLING_SECTION to MICE for the DELETE to
-- remove. Measured, not assumed: a database built from the old chain and
-- one built from these files hold the same 261 grants with the same
-- attribution, and db/010's INSERT tagged `db/010` wrote zero rows on the
-- old chain too.
--
-- Carrying the two statements across anyway would have been worse than
-- dropping them. An INSERT ... ON CONFLICT DO NOTHING that matches
-- nothing and a DELETE that deletes nothing both read as rules being
-- enforced, so the next person to change the 청구 permissions would
-- maintain two mechanisms and believe the derivation is what grants it.
-- It is not. The lists above are.
--
-- THE RULE IS STILL REAL, and lives in the lists: 청구 작성 follows
-- 프로젝트 수정 for every role that has it, except MICE, which bills
-- through its own sheet. Adding a role above means applying it by hand.
-- =====================================================================

-- =====================================================================
-- 8. 시스템관리자 -- every permission this build knows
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
--
-- The export has 61 rows for this role and 001's CHECK lists 61 names, so
-- the function reproduces dev exactly; it is used instead of a literal
-- list because a list would have to be edited again on the next build.

SELECT sys_role_grant_all_permissions('NEOTMS_SYSADMIN') AS superuser_permissions;

-- =====================================================================
-- 9. What is deliberately granted to NOBODY
-- =====================================================================
--
-- Nothing, now. Every one of the 61 permissions in 001's CHECK is held by
-- at least one role above.
--
-- This section used to withhold two of them, and both reasons expired:
--
--   PO_EMAIL          was "no feature behind it yet". 영업담당자, PM and
--                     IMC now hold it.
--   WORKSPACE_READ    was withheld because 나의 업무 was only useful to a
--                     PM. There are now four worksheets (PM, 영업, IMC,
--                     MICE) and five roles hold the menu right.
--
-- The note is kept rather than deleted because "granted to nobody" is a
-- claim somebody will want to re-check, and the answer is no longer yes.
--
-- What IS still seeded empty is staff_attribute -- see the header.

-- =====================================================================
-- 10. What this file should have left behind
-- =====================================================================
--
--   SELECT r.role_code, count(*)
--     FROM sys_role_permission p JOIN sys_role r ON r.id = p.role_id
--    GROUP BY r.role_code ORDER BY 1;
--
--     CEO               30
--     L10N              25
--     NEOTMS_HRMGMT     22
--     NEOTMS_IMC        25
--     NEOTMS_MICE       26
--     NEOTMS_SYSADMIN  <every permission in 001's CHECK, 62 at this build>
--     PRJ_MGR           35
--     SALES_MGR         31
--
--   The per-role numbers above are role_permissions.csv as exported on
--   2026-12-21, BEFORE section 7b. 7b then adds 청구 작성 to every role
--   holding 프로젝트 수정 except MICE, and removes 청구 섹션 from MICE, so
--   the live totals are those figures plus 7b's effect -- not the CSV's
--   255. Re-export rather than trusting this list if the exact numbers
--   matter; what is asserted here is the SHAPE, not the arithmetic.
--
--   SELECT count(*) FROM staff_attribute;   -- 0, see the header
