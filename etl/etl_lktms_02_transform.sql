-- =====================================================================
-- db/etl_lktms_02_transform.sql   (LKTMS -> NEOTMS, 2026-12-21)
-- =====================================================================
-- Stage 2 of 3. Reads lktms_stg and writes project / job /
-- job_detail_linguistic / purchase_order / po_detail_linguistic.
--
-- Run AFTER etl_lktms_01_staging.sql, BEFORE etl_lktms_03_finalise.sql.
--
-- ## One transaction
--
-- The whole file is one transaction, unlike db/001..003. Those are
-- re-runnable seeds where a half-apply is recoverable by re-running; a
-- half-applied ETL is 30,000 projects whose jobs did not arrive, and
-- there is no way to tell from the outside which 30,000. Either all
-- 397,027 legacy rows become NEOTMS rows or none do.
--
-- It is also re-runnable: every INSERT is ON CONFLICT DO NOTHING on the
-- business code, so a second run adds only what a first run missed.
--
-- ## What identifies a migrated row afterwards
--
-- Nothing is stamped onto the row -- `created_by` holds the legacy
-- REG_ID, which is real information and worth keeping. The register of
-- what this ETL loaded is the staging schema itself:
--
--   SELECT * FROM project WHERE prj_code IN (SELECT prj_code FROM lktms_stg.prjtb_main);
--
-- That is also how to undo the load; see the end of this file.
--
-- ## Decisions taken by 팀장님, 2026-12-21
--
--   * Every legacy job is LINGUISTICS. Legacy forced a source and a
--     target language on every project, so there is no other honest
--     reading. Non-linguistic work was recorded as a 한국어 -> 한국어
--     pair with volume 1 and the fee as the unit price; README §6.2
--     already says those rows load correctly as they are, and re-typing
--     one to MICE/IMC through the console drops the fabricated pair
--     without touching the money.
--   * Every project closes as 납품, EXCEPT the 2 that are 취소.
--     NEOTMS renamed legacy 완료 to 납품 (neotms.codes.ts:
--     PROJECT_STATE_DONE, "옛 '완료'"). 취소 is held back because the
--     margin report and every active-work view filter on that exact
--     value, so folding 2 cancelled projects into 납품 would start
--     counting them as revenue.
--   * Every legacy job becomes 완료. Legacy JOB_STATE is the string
--     'NULL' in all 113,040 rows -- the column was never used -- so
--     there is nothing to preserve and a blank would leave every job
--     outside every status filter.
--   * DEL_YN = 'Y' loads with deleted = true (1,792 / 2,395 / 18,314).
--     Soft-deleted rows are invisible on every screen but keep the
--     history, and a deleted job can still own live purchase orders --
--     so the parent must exist for the children to attach.
--   * CORP_000001/2/3/5/6/13 load as themselves; every other corp code
--     is reassigned to CORP_000004, the dummy-test-company bucket.
--   * Staff that have left are expected to go unresolved. The id is left
--     NULL and the legacy NAME is kept in prj_mgr_name / prj_pm_name /
--     job_pm_name / po_pm_name, which is exactly what those denormalised
--     columns are for.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- Timeouts
-- ---------------------------------------------------------------------
-- Supabase gives the pooled role a statement_timeout, and so do most
-- managed providers. The purchase_order insert alone is 231,859 rows
-- through half a dozen joins and it WILL exceed a default timeout --
-- verified: a probe with a 30 s limit died inside the project insert.
--
-- The failure is at least loud (the transaction aborts and rolls back,
-- so there is no half-load), but it costs a run to find out. SET LOCAL
-- lasts only for this transaction and needs no server configuration.
--
-- If the role is not permitted to raise it, run the three stages as the
-- owning role, or raise it for the session from the provider's console.
-- ---------------------------------------------------------------------
SET LOCAL statement_timeout = 0;
SET LOCAL idle_in_transaction_session_timeout = 0;

-- ---------------------------------------------------------------------
-- 0. Preflight
-- ---------------------------------------------------------------------
-- The masters must already hold their legacy rows. Without them this
-- file still "succeeds" -- every FK is nullable except job.project_id --
-- and quietly produces 52,128 projects with no customer, which looks
-- exactly like a successful migration until somebody opens one.
--
-- staff is deliberately NOT required to be complete: most of these
-- projects were created by people who have left.
-- ---------------------------------------------------------------------
DO $$
DECLARE
  n_corp bigint; n_cus bigint; n_con bigint; n_tran bigint; n_staff bigint;
  missing text[] := '{}';
BEGIN
  IF to_regclass('lktms_stg.prjtb_main') IS NULL THEN
    RAISE EXCEPTION 'lktms_stg is not there -- run db/etl_lktms_01_staging.sql first';
  END IF;

  SELECT count(*) INTO n_corp  FROM corp;
  SELECT count(*) INTO n_cus   FROM customer;
  SELECT count(*) INTO n_con   FROM customer_contact;
  SELECT count(*) INTO n_tran  FROM translator;
  SELECT count(*) INTO n_staff FROM staff;

  -- array_append, not `missing || 'corp'`. A quoted literal has UNKNOWN
  -- type, and with unknown on the right PostgreSQL resolves || to
  -- anyarray || anyarray rather than anyarray || anyelement -- so it
  -- tries to read 'corp' as an array literal and dies with
  -- `malformed array literal`. Inside the one branch that only runs when
  -- a master table IS empty, which is how it survived a load that
  -- reconciled to the cent.
  IF n_corp  = 0 THEN missing := array_append(missing, 'corp');             END IF;
  IF n_cus   = 0 THEN missing := array_append(missing, 'customer');         END IF;
  IF n_con   = 0 THEN missing := array_append(missing, 'customer_contact'); END IF;
  IF n_tran  = 0 THEN missing := array_append(missing, 'translator');       END IF;

  IF array_length(missing, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'master tables are empty: % -- load them before the projects, or every migrated row loses that link silently', array_to_string(missing, ', ');
  END IF;

  -- The corp bucket every unrecognised code is reassigned to has to be
  -- there, or 52,128 projects lose their corp over a single missing row.
  IF NOT EXISTS (SELECT 1 FROM corp WHERE corp_code = 'CORP_000004') THEN
    RAISE EXCEPTION 'corp CORP_000004 is missing -- it is the reassignment target for retired corp codes';
  END IF;

  RAISE NOTICE 'preflight: corp=%, customer=%, customer_contact=%, translator=%, staff=% (staff may be partial)',
               n_corp, n_cus, n_con, n_tran, n_staff;
END $$;

-- ---------------------------------------------------------------------
-- 0b. Codes already taken by rows this ETL did not create
-- ---------------------------------------------------------------------
-- Every INSERT below is ON CONFLICT DO NOTHING, which makes the load
-- re-runnable -- and would also make it SILENT about this: if somebody
-- created a project in NEOTMS before the sequences were advanced, it
-- holds PRJ_000001, and the 2019 project of the same code is then
-- skipped without a word. The count would still look like 52,128 rows
-- in the table.
--
-- A warning rather than an abort, because on a re-run of this same ETL
-- every code collides -- which is the whole point of DO NOTHING. What
-- distinguishes the two cases is whether the row already in the table
-- came from legacy, so that is what the query asks: codes present in
-- BOTH staging and the table whose created_at does not look like the
-- legacy registration date.
-- ---------------------------------------------------------------------
DO $$
DECLARE n_prj bigint; n_job bigint; n_po bigint;
BEGIN
  SELECT count(*) INTO n_prj
    FROM project p JOIN lktms_stg.prjtb_main s ON s.prj_code = p.prj_code
   WHERE p.created_at IS DISTINCT FROM lktms_stg.lk_ts(s.reg_dt);
  SELECT count(*) INTO n_job
    FROM job j JOIN lktms_stg.prjtb_job s ON s.job_code = j.job_code
   WHERE j.created_at IS DISTINCT FROM lktms_stg.lk_ts(s.reg_dt);
  SELECT count(*) INTO n_po
    FROM purchase_order po JOIN lktms_stg.prjtb_po s ON s.po_code = po.po_code
   WHERE po.created_at IS DISTINCT FROM lktms_stg.lk_ts(s.reg_dt);

  IF n_prj + n_job + n_po > 0 THEN
    RAISE WARNING 'codes already held by non-legacy rows: % project, % job, % PO. Those legacy rows will be SKIPPED, not merged. Check them before accepting the load:', n_prj, n_job, n_po;
    RAISE WARNING '  SELECT p.prj_code, p.created_at, lktms_stg.lk_ts(s.reg_dt) AS legacy_reg FROM project p JOIN lktms_stg.prjtb_main s ON s.prj_code = p.prj_code WHERE p.created_at IS DISTINCT FROM lktms_stg.lk_ts(s.reg_dt);';
  ELSE
    -- Said out loud, because a check that is silent when it passes is a
    -- check nobody can tell ran.
    RAISE NOTICE 'collision check: no codes held by non-legacy rows';
  END IF;
END $$;


-- ---------------------------------------------------------------------
-- 1. The reject log
-- ---------------------------------------------------------------------
-- Every row this ETL declines to load, and every cell it converts to
-- NULL, is written here with the staging id that produced it. Stage 3
-- reads it. A migration that reports nothing has not verified anything.
-- ---------------------------------------------------------------------
DROP TABLE IF EXISTS lktms_stg.etl_reject;
CREATE TABLE lktms_stg.etl_reject (
  id          bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  stage       text NOT NULL,
  legacy_tbl  text NOT NULL,
  stg_id      bigint,
  legacy_key  text,
  column_name text,
  raw_value   text,
  reason      text NOT NULL,
  logged_at   timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE lktms_stg.etl_reject IS
  'Every row dropped and every cell nulled by db/etl_lktms_02_transform.sql, keyed back to the staging '
  'row. Read it with db/etl_lktms_03_finalise.sql. Empty means nothing was dropped, not that nothing ran.';


-- ---------------------------------------------------------------------
-- 2. Shared lookups
-- ---------------------------------------------------------------------
-- COIN_0000NN -> currency.coin_code.
--
-- Legacy stores the project/job/PO currency as a sys_code code; NEOTMS
-- references the currency table, whose key is 'KRW'. The bridge is in
-- the seed already: the COIN domain's code_name IS the ISO code
-- (COIN_000001 -> 'KRW'). Resolving through the data rather than through
-- a hardcoded CASE means a currency added to the seed later needs no
-- edit here.
-- ---------------------------------------------------------------------
CREATE TEMP TABLE coin_map ON COMMIT DROP AS
SELECT sc.code AS legacy_code, cur.coin_code
  FROM sys_code sc
  JOIN currency cur ON cur.coin_code = btrim(sc.code_name)
 WHERE sc.code_parent = 'COIN';

DO $$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n FROM coin_map;
  RAISE NOTICE 'coin_map: % legacy currency codes resolve to a currency row', n;
  IF n = 0 THEN
    RAISE EXCEPTION 'no COIN_* code resolves to a currency -- db/002 seed missing or renamed';
  END IF;
END $$;


-- ---------------------------------------------------------------------
-- 2b. Every 대분류 in the dump has a PRJCAT row to land on
-- ---------------------------------------------------------------------
-- FIELD2_0000NN becomes PRJCAT_0000NN by rewriting the prefix, which is
-- correct only while PRJCAT carries the service-line list. Two checks,
-- because they fail differently:
--
--   a. The NAMES. A database seeded before 2026-12-23 has PRJCAT_000001
--      = 기술·공학, so the rewrite would file every 광고 project under an
--      invented subject bucket -- and the row EXISTS, so the foreign key
--      is satisfied and nothing complains. 52,128 rows of wrong answer,
--      no error. db/009_prjcat_relist.sql is what fixes it; re-running
--      db/002 does not, its INSERT is ON CONFLICT DO NOTHING.
--
--   b. A code OUTSIDE the seeded range. A fresh dump can carry a 대분류
--      added to LKTMS after the list was transcribed. Without this,
--      `project_prj_field_fkey` is thrown from the middle of the INSERT,
--      naming a constraint rather than the column or the value.
-- ---------------------------------------------------------------------
DO $$
DECLARE wrong text; missing text;
BEGIN
  SELECT string_agg(format('%s is %L, expected %L', v.code, c.code_name, v.want), '; ' ORDER BY v.code)
    INTO wrong
    FROM (VALUES
            ('PRJCAT_000001', '광고'), ('PRJCAT_000002', '입찰'),
            ('PRJCAT_000003', '번역'), ('PRJCAT_000004', '통역'),
            ('PRJCAT_000005', 'L10N'), ('PRJCAT_000006', 'IMC'),
            ('PRJCAT_000007', 'MICE'), ('PRJCAT_000008', '여행'),
            ('PRJCAT_000009', '파견')
         ) AS v(code, want)
    LEFT JOIN sys_code c ON c.code = v.code AND c.code_parent = 'PRJCAT'
   WHERE c.code_name IS DISTINCT FROM v.want;

  IF wrong IS NOT NULL THEN
    RAISE EXCEPTION 'PRJCAT does not carry the service-line list (%). Run db/009_prjcat_relist.sql before this load -- re-running db/002 will NOT fix it, its INSERT is ON CONFLICT DO NOTHING.', wrong;
  END IF;

  SELECT string_agg(DISTINCT t.want, ', ' ORDER BY t.want) INTO missing
    FROM (SELECT regexp_replace(lktms_stg.lk_text(prj_field2), '^FIELD2_', 'PRJCAT_') AS want
            FROM lktms_stg.prjtb_main
           WHERE lktms_stg.lk_text(prj_field2) IS NOT NULL) t
   WHERE NOT EXISTS (SELECT 1 FROM sys_code c WHERE c.code = t.want AND c.code_parent = 'PRJCAT');

  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'these 대분류 codes have no PRJCAT row: % -- db/002 seeds PRJCAT_000001..10, so a legacy FIELD2 code outside that range is new since the list was transcribed and needs a row (and a 분야 label on the console) before this load', missing;
  END IF;

  RAISE NOTICE '대분류 check: PRJCAT carries the service-line list and every legacy FIELD2 code maps onto it';
END $$;


-- ---------------------------------------------------------------------
-- 3. project
-- ---------------------------------------------------------------------
INSERT INTO project (
  prj_code, corp_id, coin_code, prj_name,
  prj_mgr_id, prj_mgr_name, prj_pm_id, prj_pm_name,
  customer_id, cus_code_name, customer_contact_id, cus_mgr_name,
  prj_field, prj_field2,
  prj_state, prj_invoice_state, prj_money_state,
  inv_code, inv_dt,
  prj_sday, prj_sday_time, prj_eday, prj_eday_time,
  prj_content, deleted, created_at, updated_at, created_by, created_ip
)
SELECT
  s.prj_code,
  c.id,
  cm.coin_code,
  lktms_stg.lk_text(s.prj_name),
  mgr.id,
  lktms_stg.lk_text(s.prj_mgr_name),
  pm.id,
  lktms_stg.lk_text(s.prj_pm_name),
  cus.id,
  lktms_stg.lk_text(s.cus_code_name),
  con.id,
  lktms_stg.lk_text(s.cus_mgr_name),
  -- THE TWO 분야 COLUMNS CROSS OVER. Read this before "simplifying" it.
  --
  -- Legacy named them the opposite way round from what the names suggest,
  -- and NEOTMS named them the way the names suggest:
  --
  --   PRJTB_MAIN.PRJ_FIELD2  = 대분류, the COARSE category (광고·입찰·번역·
  --                            통역·L10N·IMC·MICE·여행·파견) -> project.prj_field
  --   PRJTB_MAIN.PRJ_FIELD   = the DETAILED subject area (IT/기술, 법률/계약,
  --                            의학/의료 …)                  -> project.prj_field2
  --
  -- So the straight column-for-column copy this used to be put each value
  -- in the column that resolves against the OTHER domain. Nothing failed:
  -- the FK is to sys_code(code) and does not name a domain, so both rows
  -- were accepted, `kindOfField` fell through to 'translation', and the
  -- only symptom was the 분야 and 세부 분야 cells printing FIELD_000004
  -- and FIELD2_000005 at the reader instead of a name (팀장님 2026-12-23).
  --
  -- 대분류 also changes prefix. PRJCAT carries that same list now, row for
  -- row, so FIELD2_0000NN -> PRJCAT_0000NN; the suffix is the identity.
  -- Anchored at the start, so a value that is not a FIELD2 code is left
  -- alone to be caught by the preflight above rather than mangled.
  regexp_replace(lktms_stg.lk_text(s.prj_field2), '^FIELD2_', 'PRJCAT_'),
  lktms_stg.lk_text(s.prj_field),
  CASE WHEN s.prj_state = 'PRJSTATE_000004' THEN '취소' ELSE '납품' END,
  -- INVRE_000002 (요청, 1,627 rows) has no counterpart in NEOTMS's
  -- INVOICE_STATES. It folds into 미발행 rather than being carried over
  -- verbatim: the column is unconstrained text, so '요청' would store
  -- fine and then match no filter on any screen -- the exact failure
  -- README §015 describes for the old po_state values.
  CASE WHEN s.prj_invoice_state = 'INVRE_000003' THEN '발행' ELSE '미발행' END,
  CASE WHEN s.prj_money_state = 'INVMO_000001' THEN '정산완료' ELSE '미정산' END,
  lktms_stg.lk_text(s.inv_code),
  lktms_stg.lk_date(s.inv_dt),
  lktms_stg.lk_date(s.prj_sday),
  lktms_stg.lk_hour(s.prj_sday_time),
  lktms_stg.lk_date(s.prj_eday),
  lktms_stg.lk_hour(s.prj_eday_time),
  lktms_stg.lk_text(s.prj_content),
  s.del_yn = 'Y',
  -- A project registered in 2019 must say 2019. created_at defaults to
  -- now(), so leaving it out would date the entire company history to
  -- the afternoon of the migration.
  coalesce(lktms_stg.lk_ts(s.reg_dt), now()),
  lktms_stg.lk_ts(s.upd_dt),
  lktms_stg.lk_text(s.reg_id),
  lktms_stg.lk_ip(s.ip)
FROM lktms_stg.prjtb_main s
LEFT JOIN corp c
       ON c.corp_code = CASE
            WHEN s.corp_code IN ('CORP_000001', 'CORP_000002', 'CORP_000003',
                                 'CORP_000005', 'CORP_000006', 'CORP_000013')
            THEN s.corp_code
            ELSE 'CORP_000004'
          END
LEFT JOIN coin_map cm ON cm.legacy_code = s.coin_code
LEFT JOIN staff mgr   ON mgr.mgr_id = lktms_stg.lk_text(s.prj_mgr)
LEFT JOIN staff pm    ON pm.mgr_id  = lktms_stg.lk_text(s.prj_pm)
LEFT JOIN customer cus ON cus.cus_code = lktms_stg.lk_text(s.cus_code)
LEFT JOIN customer_contact con
       ON con.customer_id = cus.id
      AND con.cus_mgr_seq = lktms_stg.lk_text(s.cus_mgr)
ON CONFLICT (prj_code) DO NOTHING;

-- ANALYZE inside the transaction, before anything joins against what was
-- just inserted.
--
-- This is not tidiness. Every INSERT below resolves its parent by joining
-- the table above, and the planner costs those joins from pg_statistic --
-- which, for a table this transaction has just filled, still describes
-- whatever was there before it started. Fresh from db/001 that is "never
-- analyzed", and the planner's default guess is wrong in a harmless
-- direction. After etl/etl_lktms_04_rollback.sql it is a MEASURED zero
-- rows, and the planner then picks a plan for an empty parent: the job
-- INSERT was still running after 15 minutes against a project table it
-- believed held nothing and which actually held 52,128 rows.
--
-- ANALYZE in a transaction is allowed, its results are visible to the
-- planning that follows it, and it is rolled back with everything else if
-- this file fails. Three of them cost a few seconds on 397,027 rows.
ANALYZE project;



-- ---------------------------------------------------------------------
-- 4. job
-- ---------------------------------------------------------------------
-- job.project_id is NOT NULL, so a job whose PRJ_CODE names a project
-- that is not in the dump cannot be loaded at all. There are 4 of them.
-- They are logged rather than given a placeholder project: a fabricated
-- parent would put four jobs under a project that never existed, in the
-- revenue of a customer that never ordered them.
-- ---------------------------------------------------------------------
INSERT INTO lktms_stg.etl_reject (stage, legacy_tbl, stg_id, legacy_key, column_name, raw_value, reason)
SELECT 'job', 'PRJTB_JOB', s.stg_id, s.job_code, 'PRJ_CODE', s.prj_code,
       'no project with this PRJ_CODE in the dump -- job.project_id is NOT NULL, row not loaded'
  FROM lktms_stg.prjtb_job s
 WHERE NOT EXISTS (SELECT 1 FROM project p WHERE p.prj_code = s.prj_code);

INSERT INTO job (
  job_code, project_id, job_name, work_code,
  job_pm_id, job_pm_name, job_type,
  coin_code, coin_rate, job_price_sum, job_price_ksum,
  job_sday, job_sday_time, job_eday, job_eday_time,
  job_memo, job_state, deleted, created_at, updated_at, created_by, created_ip
)
SELECT
  s.job_code,
  p.id,
  lktms_stg.lk_text(s.job_name),
  lktms_stg.lk_text(s.work_code),
  jpm.id,
  lktms_stg.lk_text(s.job_pm_name),
  'LINGUISTICS',
  cm.coin_code,
  -- COIN_RATE is 'WON' on 90,146 rows and '1,289.40' on thousands more.
  -- lk_num returns NULL for the first and 1289.40 for the second.
  --
  -- NULL is the correct landing place for 'WON' and must NOT be
  -- "normalised" to 1: README §014 says so explicitly -- a foreign
  -- currency job with coin_rate set is treated as settled at that rate,
  -- so writing 1 would freeze unexchanged work at par.
  lktms_stg.lk_num(s.coin_rate),
  lktms_stg.lk_num(s.job_price_sum),
  lktms_stg.lk_num(s.job_price_ksum),
  lktms_stg.lk_date(s.job_sday),
  lktms_stg.lk_hour(s.job_sday_time),
  lktms_stg.lk_date(s.job_eday),
  lktms_stg.lk_hour(s.job_eday_time),
  lktms_stg.lk_text(s.job_memo),
  '완료',
  s.del_yn = 'Y',
  coalesce(lktms_stg.lk_ts(s.reg_dt), now()),
  lktms_stg.lk_ts(s.upd_dt),
  lktms_stg.lk_text(s.reg_id),
  lktms_stg.lk_ip(s.ip)
FROM lktms_stg.prjtb_job s
JOIN project p ON p.prj_code = s.prj_code
LEFT JOIN coin_map cm ON cm.legacy_code = s.coin_code
LEFT JOIN staff jpm   ON jpm.mgr_id = lktms_stg.lk_text(s.job_pm)
ON CONFLICT (job_code) DO NOTHING;

ANALYZE job;



-- ---------------------------------------------------------------------
-- 5. job_detail_linguistic
-- ---------------------------------------------------------------------
-- The language pair and the per-unit pricing are NOT columns of `job`
-- -- README §6.2 calls this out as the one thing the squash left for the
-- ETL to get right. The money that stays on the parent is job_price_sum
-- and job_price_ksum, which section 4 above already wrote.
--
-- job_price_mode stays NULL on purpose: db/001 documents NULL as
-- meaning 'unit' for exactly these legacy rows, and 'unit' is what
-- JOB_PRICE_SEL described.
-- ---------------------------------------------------------------------
INSERT INTO job_detail_linguistic (
  job_id, job_type, job_slang, job_elang, job_volume, unit_code,
  job_price_sel, job_price, job_price_dis
)
SELECT
  j.id,
  'LINGUISTICS',
  lktms_stg.lk_text(s.job_slang),
  lktms_stg.lk_text(s.job_elang),
  lktms_stg.lk_num(s.job_volume),
  lktms_stg.lk_text(s.unit_code),
  lktms_stg.lk_text(s.job_price_sel),
  lktms_stg.lk_num(s.job_price),
  lktms_stg.lk_num(s.job_price_dis)
FROM lktms_stg.prjtb_job s
JOIN job j ON j.job_code = s.job_code
ON CONFLICT (job_id) DO NOTHING;


-- ---------------------------------------------------------------------
-- 6. purchase_order
-- ---------------------------------------------------------------------
-- ## The parent is resolved from JOB_CODE, not from the PO's PRJ_CODE
--
-- 56 purchase orders name a (PRJ_CODE, JOB_CODE) pair that does not
-- exist, while every single one of the 231,859 names a JOB_CODE that
-- does. In other words the PO's own copy of the project code disagrees
-- with its job's -- a denormalisation that drifted in legacy. job_id is
-- the real link and NEOTMS derives the project from the job everywhere
-- else, so the job wins and project_id comes from it. Logged below.
--
-- ## Duplicate PO_CODE
--
-- 10 codes are carried by 2 purchase orders each. These are not
-- duplicate rows -- they are different POs, on different jobs, for
-- different amounts, created in the same second. db/001's sequence
-- banner predicted exactly this: legacy minted codes with
-- SELECT max + 1 in application code, PRJTB_PO had no unique
-- constraint, and two PMs saving at once got the same code.
--
-- NEOTMS declares po_code UNIQUE, so one of each pair has to move. The
-- first by CSV order keeps the code; the second gets '-DUP2'. Both rows
-- load, nothing is lost, and stage 3 lists all 20 so somebody can give
-- the second one a real code on the PO screen.
-- ---------------------------------------------------------------------
INSERT INTO lktms_stg.etl_reject (stage, legacy_tbl, stg_id, legacy_key, column_name, raw_value, reason)
SELECT 'po', 'PRJTB_PO', s.stg_id, s.po_code, 'PRJ_CODE', s.prj_code || ' (job ' || s.job_code || ')',
       'PO PRJ_CODE disagrees with its job''s project; followed the job'
  FROM lktms_stg.prjtb_po s
  JOIN job j ON j.job_code = s.job_code
  JOIN project p ON p.id = j.project_id
 WHERE p.prj_code IS DISTINCT FROM s.prj_code;

INSERT INTO lktms_stg.etl_reject (stage, legacy_tbl, stg_id, legacy_key, column_name, raw_value, reason)
SELECT 'po', 'PRJTB_PO', s.stg_id, s.po_code, 'JOB_CODE', s.job_code,
       'no job with this JOB_CODE was loaded -- purchase_order.job_id is NOT NULL, row not loaded'
  FROM lktms_stg.prjtb_po s
 WHERE NOT EXISTS (SELECT 1 FROM job j WHERE j.job_code = s.job_code);

CREATE TEMP TABLE po_src ON COMMIT DROP AS
SELECT
  s.*,
  row_number() OVER (PARTITION BY s.po_code ORDER BY s.stg_id) AS dup_n,
  lktms_stg.lk_vec(s.po_cat_word)   AS v_words,
  lktms_stg.lk_vec(s.po_cat_mid)    AS v_weights,
  lktms_stg.lk_vec(s.po_cat_stotal) AS v_stotal
FROM lktms_stg.prjtb_po s;

CREATE INDEX ON po_src (job_code);

-- The legacy code -> loaded code mapping, recorded rather than
-- recomputed. Everything downstream (stage 3's reconciliation, the undo
-- at the foot of this file) needs to get from a PRJTB_PO row to the
-- purchase_order it became, and `po_code LIKE legacy || '-DUP%'` would
-- both be a sequential scan and quietly match a real PO that happened to
-- be named that way.
DROP TABLE IF EXISTS lktms_stg.po_code_map;
CREATE TABLE lktms_stg.po_code_map AS
SELECT s.stg_id,
       s.po_code AS legacy_code,
       CASE WHEN s.dup_n = 1 THEN s.po_code ELSE s.po_code || '-DUP' || s.dup_n END AS loaded_code,
       s.dup_n
  FROM po_src s;
ALTER TABLE lktms_stg.po_code_map ADD PRIMARY KEY (stg_id);
CREATE INDEX ON lktms_stg.po_code_map (loaded_code);
CREATE INDEX ON lktms_stg.po_code_map (legacy_code);

COMMENT ON TABLE lktms_stg.po_code_map IS
  'PRJTB_PO.PO_CODE -> purchase_order.po_code. They differ only for the 10 legacy codes carried by two '
  'purchase orders each, where the second got a -DUP2 suffix because NEOTMS declares po_code UNIQUE.';

INSERT INTO lktms_stg.etl_reject (stage, legacy_tbl, stg_id, legacy_key, column_name, raw_value, reason)
SELECT 'po', 'PRJTB_PO', m.stg_id, m.legacy_code, 'PO_CODE', m.legacy_code,
       'duplicate PO_CODE in legacy; loaded as ' || m.loaded_code
  FROM lktms_stg.po_code_map m WHERE m.dup_n > 1;

INSERT INTO purchase_order (
  po_code, project_id, job_id, po_name, po_work_code,
  po_cat_use, po_cat_word, po_cat_mid, po_cat_stotal, po_cat_detail,
  po_pm_id, po_pm_name, translator_id, po_tran_name, po_type,
  po_coin_code, po_coin_rate, po_price_sum, po_price_ksum,
  po_tax, po_tax_price, po_tax_sum,
  po_sday, po_sday_time, po_eday, po_eday_time,
  po_lang, po_content,
  po_approved, po_approved_at,
  po_invoice_state, po_money_state, po_money_day, po_money_price, po_money_gubun,
  inv_code, inv_dt,
  deleted, created_at, updated_at, created_by, created_ip
)
SELECT
  m.loaded_code,
  j.project_id,
  j.id,
  lktms_stg.lk_text(s.po_name),
  lktms_stg.lk_text(s.po_work_code),
  -- 25,084 POs say PO_CAT_USE = 'Y' and carry no analysis at all. Those
  -- load with the flag OFF: the flag is what makes the console draw the
  -- CAT 분량 table, and drawing an empty one invites a PM to fill it in
  -- years after the money was paid. The legacy 'Y' is still in staging.
  s.po_cat_use = 'Y' AND s.v_words IS NOT NULL,
  -- The three scalars are 'new words / 95-50% words / weighted total'
  -- (db/001 COMMENT on po_cat_detail). The bands are
  -- 반복 / 100% / 95% / 85% / 75% / 50% / 일치없음, so:
  s.v_words[7],
  CASE WHEN s.v_words IS NOT NULL
       THEN coalesce(s.v_words[3], 0) + coalesce(s.v_words[4], 0)
          + coalesce(s.v_words[5], 0) + coalesce(s.v_words[6], 0) END,
  CASE WHEN s.v_stotal IS NOT NULL
       THEN (SELECT sum(coalesce(e, 0)) FROM unnest(s.v_stotal) e) END,
  -- PO_CAT_MID is the WEIGHTS vector, not a word count. The arithmetic
  -- settles it: words 0/47/9/26/21/0/212 against 10/0/30/30/30/30/100
  -- reproduces PO_CAT_STOTAL 0/0/3/8/6/0/212 exactly, which is
  -- catMath.ts's round(words x weight%) band for band. The dominant
  -- value here, [10,0,30,30,30,30,100] on 23,359 rows, is the one
  -- catMath.ts records as having been ONE translator's table that was
  -- once mistaken for everybody's default.
  --
  -- 2,024 POs have words but no weights. They load with all-zero
  -- weights, which is what catWeightsOf() gives a translator with
  -- nothing stored. The CAT total then reads 0 while po_price_sum --
  -- which is on the parent and is the figure the reports use -- is
  -- untouched. Stage 3 counts them.
  CASE WHEN s.v_words IS NOT NULL
       THEN jsonb_build_object(
              'words',   to_jsonb(s.v_words),
              'weights', to_jsonb(coalesce(s.v_weights, ARRAY[0,0,0,0,0,0,0]::numeric[]))
            ) END,
  ppm.id,
  lktms_stg.lk_text(s.po_pm_name),
  tr.id,
  lktms_stg.lk_text(s.po_tran_name),
  'LINGUISTICS',
  cm.coin_code,
  lktms_stg.lk_num(s.po_coin_rate),
  lktms_stg.lk_num(s.po_price_sum),
  lktms_stg.lk_num(s.po_price_ksum),
  -- PO_TAX is the withholding RATE ('3.3', '0', '-10', '8.8', '10') and
  -- po_tax is numeric(18,3), so it carries straight across. It is not a
  -- TAX_* code despite the name, and it is not the ICTAX domain either.
  lktms_stg.lk_num(s.po_tax),
  lktms_stg.lk_num(s.po_tax_price),
  lktms_stg.lk_num(s.po_tax_sum),
  lktms_stg.lk_date(s.po_sday),
  lktms_stg.lk_hour(s.po_sday_time),
  lktms_stg.lk_date(s.po_eday),
  lktms_stg.lk_hour(s.po_eday_time),
  lktms_stg.lk_text(s.po_lang),
  lktms_stg.lk_text(s.po_content),
  -- PO_STATE is gone from NEOTMS (db/053). What it carried that still
  -- matters is approval: PSTAT_000002 (승인) on 217,623 rows becomes
  -- po_approved, and PO_STATE_DT becomes po_approved_at.
  --
  -- po_approved_by stays NULL. Legacy recorded WHEN a PO was approved
  -- but never WHO approved it, and REG_ID is the person who created the
  -- row -- writing that into the approver column would manufacture an
  -- audit trail, which is worse than an empty one on the column whose
  -- whole purpose is audit.
  s.po_state = 'PSTAT_000002',
  CASE WHEN s.po_state = 'PSTAT_000002' THEN lktms_stg.lk_ts(s.po_state_dt) END,
  CASE WHEN s.po_invoice_state = 'PINVO_000002' THEN '발행' ELSE '미발행' END,
  -- PINMO (미지급/지급) -> MONEY_STATES (미정산/부분정산/정산완료).
  -- Legacy had no partial state, so nothing maps to 부분정산.
  CASE WHEN s.po_money_state = 'PINMO_000002' THEN '정산완료' ELSE '미정산' END,
  lktms_stg.lk_date(s.po_money_day),
  lktms_stg.lk_num(s.po_money_price),
  gub.code_name,
  lktms_stg.lk_text(s.inv_code),
  lktms_stg.lk_date(s.inv_dt),
  s.del_yn = 'Y',
  coalesce(lktms_stg.lk_ts(s.reg_dt), now()),
  lktms_stg.lk_ts(s.upd_dt),
  lktms_stg.lk_text(s.reg_id),
  lktms_stg.lk_ip(s.ip)
FROM po_src s
JOIN lktms_stg.po_code_map m ON m.stg_id = s.stg_id
JOIN job j ON j.job_code = s.job_code
LEFT JOIN coin_map cm  ON cm.legacy_code = s.po_coin_code
LEFT JOIN staff ppm    ON ppm.mgr_id = lktms_stg.lk_text(s.po_pm)
LEFT JOIN translator tr ON tr.tran_code = lktms_stg.lk_text(s.po_tran)
LEFT JOIN sys_code gub ON gub.code = s.po_money_gubun AND gub.code_parent = 'INVTRANSEL'
ON CONFLICT (po_code) DO NOTHING;

ANALYZE purchase_order;



-- ---------------------------------------------------------------------
-- 7. po_detail_linguistic
-- ---------------------------------------------------------------------
INSERT INTO po_detail_linguistic (
  po_id, po_type, po_slang, po_elang, po_volume, po_unit_code, po_price_sel, po_price
)
SELECT
  po.id,
  'LINGUISTICS',
  lktms_stg.lk_text(s.po_slang),
  lktms_stg.lk_text(s.po_elang),
  lktms_stg.lk_num(s.po_volume),
  lktms_stg.lk_text(s.po_unit_code),
  lktms_stg.lk_text(s.po_price_sel),
  lktms_stg.lk_num(s.po_price)
FROM po_src s
JOIN lktms_stg.po_code_map m ON m.stg_id = s.stg_id
JOIN purchase_order po ON po.po_code = m.loaded_code
ON CONFLICT (po_id) DO NOTHING;


-- ---------------------------------------------------------------------
-- 8. invoice_translator_id, where the invoice still exists
-- ---------------------------------------------------------------------
-- The same join README §015 describes: inv_code is kept as text because
-- legacy rows reference invoices that were later deleted, and the id is
-- filled in only where the code matches a live row. A no-op until
-- INVTB_TRAN has been loaded, and safe to re-run afterwards.
--
-- INVTB_TRAN is not in this dump, so both statements below report 0
-- today. They are here so that loading the invoices later needs no edit
-- to this file -- and in particular so that the second one is not
-- forgotten then. db/004 moved invoice membership to the invoice_po link
-- table (a PO can sit on several invoices under split billing);
-- invoice_translator_id is only the display copy of the most recent one.
-- Setting the column and not the link table would leave the invoice
-- screens reading an empty membership table while the PO rows claimed an
-- invoice -- exactly the inconsistency db/004's own backfill exists to
-- prevent, and it only runs once, at migration time, before these rows
-- are here.
-- ---------------------------------------------------------------------
UPDATE purchase_order po
   SET invoice_translator_id = it.id
  FROM invoice_translator it
 WHERE it.inv_tran_code = po.inv_code
   AND po.invoice_translator_id IS NULL
   AND EXISTS (SELECT 1 FROM lktms_stg.po_code_map m WHERE m.loaded_code = po.po_code);

INSERT INTO invoice_po (invoice_id, po_id)
SELECT po.invoice_translator_id, po.id
  FROM purchase_order po
 WHERE po.invoice_translator_id IS NOT NULL
   AND EXISTS (SELECT 1 FROM lktms_stg.po_code_map m WHERE m.loaded_code = po.po_code)
ON CONFLICT DO NOTHING;

COMMIT;


-- =====================================================================
-- Undoing the load
-- =====================================================================
-- The staging schema is the register of what came from legacy, so the
-- load reverses exactly. Detail rows and po/job children go by cascade
-- and by the order below; run it in one transaction.
--
--   BEGIN;
--   DELETE FROM purchase_order
--    WHERE po_code IN (SELECT loaded_code FROM lktms_stg.po_code_map);
--   DELETE FROM job     WHERE job_code IN (SELECT job_code FROM lktms_stg.prjtb_job);
--   DELETE FROM project WHERE prj_code IN (SELECT prj_code FROM lktms_stg.prjtb_main);
--   COMMIT;
--
-- Then re-run stage 3's setval, which reads the surviving data.
--
-- The DELETEs are ON DELETE RESTRICT against anything created in NEOTMS
-- that points at a migrated row -- a prepayment, an invoice, a handover.
-- That is the desired behaviour: once live work hangs off a migrated
-- project, the load is no longer something to undo wholesale, and the
-- RESTRICT says so instead of cascading into it.
-- =====================================================================
