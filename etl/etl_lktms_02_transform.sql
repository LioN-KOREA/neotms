-- =====================================================================
-- etl/etl_lktms_02_transform.sql   (LKTMS -> NEOTMS, rev. 2026-12-30)
-- =====================================================================
-- Stage 2 of 3. Reads lktms_stg and writes, in this order:
--
--   2c  customer              <- CUSTB_MAIN
--   2d  customer_contact      <- CUSTB_MGR
--   2e  translator            <- TRANTB_MAIN
--   2f  translator_cat_tool   <- TRANTB_MAIN.TRAN_CAT_0..6
--   2g  translator_rate       <- TRANTB_LANG
--   3   project               <- PRJTB_MAIN
--   4   job                   <- PRJTB_JOB
--   5   job_detail_linguistic <- PRJTB_JOB
--   6   purchase_order        <- PRJTB_PO
--   7   po_detail_linguistic  <- PRJTB_PO
--   8   invoice_po            <- PRJTB_PO, where the invoice exists
--   9   project_acceptance    <- project, where the PM resolved
--
-- Run AFTER etl_lktms_01_staging.sql, BEFORE etl_lktms_03_finalise.sql.
--
-- ## The masters moved INTO this file on 2026-12-30
--
-- Sections 2c..2g are new. This file used to start at section 3 and
-- demand that customer, customer_contact and translator were already
-- full; nothing filled them, so the preflight aborted and the migration
-- could not be run end to end. They are loaded here, in the same
-- transaction as the projects, because sections 3 and 6 resolve
-- customer_id, customer_contact_id and translator_id by joining them --
-- a master load that failed in its own transaction would leave every
-- project with a customer column full of nulls and no error anywhere.
--
-- Order within the transaction is therefore load-bearing twice over:
-- parents before children (customer before contact, translator before
-- rate), and masters before the project chain.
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
--     columns are for. All four ids resolve the SAME way: a LEFT JOIN on
--     staff.mgr_id against the legacy login (PRJ_MGR / PRJ_PM / JOB_PM /
--     PO_PM, values like 'lhk' and 'hhj'), so a login with no staff row
--     lands as NULL and never as a guess. mgr_id is UNIQUE, so none of
--     the four joins can fan a row out.
--
-- ## Decisions taken 2026-12-31
--
--   * A migrated project whose PM resolved is ACCEPTED by that PM, dated
--     the project's own start date -- section 9. Projects with no
--     resolved PM are left exactly as they are.
--   * Every KRW job carries job_price_vat = round(job_price_ksum * 0.1),
--     written in section 4. Legacy has no tax column on PRJTB_JOB, so
--     this is computed rather than carried over, and it is computed to
--     the same number neotms_job_vat_effective() would impute. Non-KRW
--     jobs are left NULL (zero-rated), which is what db/001 asks for.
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
-- ## What this used to check, and why it no longer does
--
-- Until 2026-12-30 this block REQUIRED customer, customer_contact and
-- translator to be non-empty, and aborted otherwise -- because back then
-- something else was supposed to have loaded them. Nothing had, so the
-- migration could not be run end to end. Sections 2c..2g below now load
-- them from their own dumps, so an empty customer table is the normal
-- starting state and aborting on it would abort every first run.
--
-- What has to be true instead is that the staging schema is complete:
-- all seven tables, because the master sections and the project sections
-- are one transaction and a missing dump would load half a company.
--
-- corp is still required, and still is not loaded here: it comes from
-- db/004_initial_seeding.sql.
--
-- staff is deliberately NOT required to be complete. Most of these
-- projects were created by people who have left; their ids stay NULL and
-- the legacy name is kept in the denormalised *_name column beside it.
-- ---------------------------------------------------------------------
DO $$
DECLARE
  n_corp  bigint;
  n_staff bigint;
  missing text[] := '{}';
  t       text;
BEGIN
  FOREACH t IN ARRAY ARRAY['custb_main', 'custb_mgr', 'trantb_main', 'trantb_lang',
                           'prjtb_main', 'prjtb_job', 'prjtb_po']
  LOOP
    IF to_regclass('lktms_stg.' || t) IS NULL THEN
      missing := array_append(missing, t);
    END IF;
  END LOOP;

  IF array_length(missing, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'staging tables are not there: % -- run etl/etl_lktms_01_staging.sql first. If it was run before 2026-12-30 it created only the three project tables; re-run the current version, which stages the masters too.',
                    array_to_string(missing, ', ');
  END IF;

  -- An empty staging table is not the same as a missing one, and it is
  -- just as bad: a \copy that silently matched nothing leaves the table
  -- there and empty, and this transaction would then "succeed" having
  -- loaded no customers at all.
  missing := '{}';
  IF NOT EXISTS (SELECT 1 FROM lktms_stg.custb_main)  THEN missing := array_append(missing, 'custb_main');  END IF;
  IF NOT EXISTS (SELECT 1 FROM lktms_stg.custb_mgr)   THEN missing := array_append(missing, 'custb_mgr');   END IF;
  IF NOT EXISTS (SELECT 1 FROM lktms_stg.trantb_main) THEN missing := array_append(missing, 'trantb_main'); END IF;
  IF NOT EXISTS (SELECT 1 FROM lktms_stg.trantb_lang) THEN missing := array_append(missing, 'trantb_lang'); END IF;
  IF NOT EXISTS (SELECT 1 FROM lktms_stg.prjtb_main)  THEN missing := array_append(missing, 'prjtb_main');  END IF;
  IF NOT EXISTS (SELECT 1 FROM lktms_stg.prjtb_job)   THEN missing := array_append(missing, 'prjtb_job');   END IF;
  IF NOT EXISTS (SELECT 1 FROM lktms_stg.prjtb_po)    THEN missing := array_append(missing, 'prjtb_po');    END IF;

  IF array_length(missing, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'these staging tables are empty: % -- the CSV for each is missing, misnamed or empty. Check the row counts stage 1 printed against what the export reported.',
                    array_to_string(missing, ', ');
  END IF;

  SELECT count(*) INTO n_corp  FROM corp;
  SELECT count(*) INTO n_staff FROM staff;

  IF n_corp = 0 THEN
    RAISE EXCEPTION 'corp is empty -- it is seeded by db/004_initial_seeding.sql, not by this ETL. Apply db/001..004 first.';
  END IF;

  -- The corp bucket every unrecognised code is reassigned to has to be
  -- there, or every project loses its corp over a single missing row.
  IF NOT EXISTS (SELECT 1 FROM corp WHERE corp_code = 'CORP_000004') THEN
    RAISE EXCEPTION 'corp CORP_000004 is missing -- it is the reassignment target for retired corp codes';
  END IF;

  -- translator_rate.tran_la_cost must be numeric(18,4).
  --
  -- Checked here rather than reported later, because at numeric(18,2)
  -- section 2g SUCCEEDS -- it just rounds 149 per-word rates on the way
  -- in (0.025 -> 0.03, 0.005 -> 0.01) and nothing afterwards can tell a
  -- rounded rate from one that was always 0.03. The only safe moment to
  -- catch it is before the INSERT.
  IF (SELECT format_type(a.atttypid, a.atttypmod)
        FROM pg_attribute a
       WHERE a.attrelid = 'translator_rate'::regclass
         AND a.attname = 'tran_la_cost') <> 'numeric(18,4)' THEN
    RAISE EXCEPTION 'translator_rate.tran_la_cost is not numeric(18,4) -- 149 legacy rate cards price per source word at three decimals and would be rounded by up to 100%% on the way in, silently. Run db/repair_widen_tran_la_cost.sql first.';
  END IF;

  RAISE NOTICE 'preflight: seven staging tables present and non-empty; corp=%, staff=% (staff may be partial); tran_la_cost is numeric(18,4)',
               n_corp, n_staff;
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
-- Legacy stores every currency -- on the project, the job, the PO, the
-- customer, the translator and the rate card -- as a sys_code code.
-- NEOTMS references the currency table, whose key is the ISO code.
--
-- ## Why this is a literal list and no longer a join on sys_code
--
-- It used to resolve through the data: the COIN domain's code_name IS the
-- ISO code, so a join from sys_code to currency on code_name produced the
-- pairs with no mapping written down. That was the better design while
-- the COIN rows were load-bearing. They are not any more -- the COIN
-- sys_code rows are slated to be deleted once this load is final, and
-- coin_map was their last reader.
--
-- A dropped domain would have made the join return zero rows, and the
-- guard below only fired on a COMPLETELY empty map. Six currency columns
-- across six tables would have gone silently NULL on every migrated row.
--
-- So the five pairs are written here, confirmed against db/004 and
-- against the dumps on 2026-12-30:
--
--   COIN_000001  KRW      COIN_000004  JPY
--   COIN_000002  USD      COIN_000005  GBP
--   COIN_000003  EUR
--
-- The legacy dumps use 1, 2, 3 and 5; JPY appears in no master or project
-- row but is seeded and mapped so that a later dump needs no edit.
-- ---------------------------------------------------------------------
CREATE TEMP TABLE coin_map ON COMMIT DROP AS
SELECT v.legacy_code, v.coin_code
  FROM (VALUES
         ('COIN_000001', 'KRW'),
         ('COIN_000002', 'USD'),
         ('COIN_000003', 'EUR'),
         ('COIN_000004', 'JPY'),
         ('COIN_000005', 'GBP')
       ) AS v(legacy_code, coin_code);

DO $$
DECLARE
  n_map     bigint;
  no_target text[];
  unmapped  text[];
BEGIN
  SELECT count(*) INTO n_map FROM coin_map;

  -- Every ISO code on the left must exist in `currency`, or the FK on
  -- six columns rejects the row.
  SELECT array_agg(m.coin_code ORDER BY m.coin_code) INTO no_target
    FROM coin_map m
   WHERE NOT EXISTS (SELECT 1 FROM currency c WHERE c.coin_code = m.coin_code);
  IF no_target IS NOT NULL THEN
    RAISE EXCEPTION 'coin_map names currencies that are not in the currency table: % -- db/004 seed missing or renamed', array_to_string(no_target, ', ');
  END IF;

  -- And every COIN_* value the dumps actually use must be on the left,
  -- or that row's currency silently becomes NULL. Checked against all
  -- six columns that carry one.
  SELECT array_agg(DISTINCT u.code ORDER BY u.code) INTO unmapped
    FROM (
      SELECT lktms_stg.lk_text(coin_code)    AS code FROM lktms_stg.prjtb_main
      UNION SELECT lktms_stg.lk_text(coin_code)      FROM lktms_stg.prjtb_job
      UNION SELECT lktms_stg.lk_text(po_coin_code)   FROM lktms_stg.prjtb_po
      UNION SELECT lktms_stg.lk_text(cus_coin)       FROM lktms_stg.custb_main
      UNION SELECT lktms_stg.lk_text(tran_coin)      FROM lktms_stg.trantb_main
      UNION SELECT lktms_stg.lk_text(tran_la_coin)   FROM lktms_stg.trantb_lang
    ) u
   WHERE u.code IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM coin_map m WHERE m.legacy_code = u.code);
  IF unmapped IS NOT NULL THEN
    RAISE EXCEPTION 'the dumps use legacy currency codes this map does not cover: % -- add them to coin_map above (and to currency / db/004) before loading, or every row carrying one loses its currency', array_to_string(unmapped, ', ');
  END IF;

  RAISE NOTICE 'coin_map: % pairs, every target currency exists, every code in the dumps is covered', n_map;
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
-- 2c. customer     (legacy CUSTB_MAIN)
-- ---------------------------------------------------------------------
-- The first of the four master tables. These run BEFORE project / job /
-- PO in the same transaction, because those resolve customer_id,
-- customer_contact_id and translator_id by joining what these sections
-- write. Same transaction, so a master that fails takes the projects
-- with it rather than leaving 49,157 projects with no customer.
--
-- ## CUS_MINCOST is not a number
--
-- Legacy nvarchar(30), NEOTMS numeric(18,2). Of 4,834 rows only 5 are
-- non-blank, and only ONE of those 5 is a number ('1000'). The others
-- are prose that was typed into a minimum-charge box:
--
--   '일반 220단어 4만원, 급한 건 220단어 5만원'
--   '네덜란드/캐나다 / 인보이스 Min. USD 50'
--   '홍콩'   '브라질'
--
-- They cannot be loaded -- numeric(18,2) has no room for a sentence --
-- and `customer` has no note column to divert them into. So they become
-- NULL and every one is written to the reject log with its full text,
-- which is the only place that wording survives the migration. Four rows
-- of pricing notes; read them off the reject log and re-enter them
-- wherever they belong before the staging schema is dropped.
-- ---------------------------------------------------------------------
INSERT INTO lktms_stg.etl_reject (stage, legacy_tbl, stg_id, legacy_key, column_name, raw_value, reason)
SELECT 'customer', 'CUSTB_MAIN', s.stg_id, s.cus_code, 'CUS_MINCOST', lktms_stg.lk_text(s.cus_mincost),
       'not a number -- customer.cus_mincost is numeric(18,2) and customer has no note column; loaded as NULL, the text survives only here'
  FROM lktms_stg.custb_main s
 WHERE lktms_stg.lk_text(s.cus_mincost) IS NOT NULL
   AND lktms_stg.lk_num(s.cus_mincost) IS NULL;

INSERT INTO customer (
  cus_code, cus_name, cus_email, cus_phone, cus_zip, cus_addr,
  cus_nation, cus_coin, cus_upro, cus_mincost, cus_field,
  active, deleted, created_at, updated_at, created_by, created_ip
)
SELECT
  lktms_stg.lk_text(s.cus_code),
  lktms_stg.lk_text(s.cus_name),
  lktms_stg.lk_text(s.cus_email),
  lktms_stg.lk_text(s.cus_phone),
  lktms_stg.lk_text(s.cus_zip),
  lktms_stg.lk_text(s.cus_addr),
  -- cus_nation is plain text in NEOTMS, not an FK, so the legacy
  -- NATION_0000NN code loads as itself. Deliberate: db/001 keeps it as
  -- the legacy value rather than resolving it, and every NATION code in
  -- the dump is seeded, so resolving later is a join away.
  lktms_stg.lk_text(s.cus_nation),
  cm.coin_code,
  lktms_stg.lk_text(s.cus_upro),
  lktms_stg.lk_num(s.cus_mincost),
  lktms_stg.lk_text(s.cus_field),
  -- STATE is 'Y' on all 4,834 rows of this dump. Written as a
  -- comparison anyway, because the next export may not be.
  coalesce(lktms_stg.lk_text(s.state), 'Y') <> 'N',
  -- coalesce for the same reason as tran_cat_use in 2e: `deleted` is NOT
  -- NULL and `NULL = 'Y'` is NULL, not false, so one blank DEL_YN would
  -- abort the whole transaction. Every DEL_YN in all five dumps that
  -- carry one is 'Y' or 'N' today -- this costs nothing now and is the
  -- difference between a load and a failed migration day if one export
  -- ever writes a blank. The same coalesce is on the other four.
  coalesce(s.del_yn, 'N') = 'Y',
  coalesce(lktms_stg.lk_ts(s.reg_dt), now()),
  lktms_stg.lk_ts(s.upd_dt),
  lktms_stg.lk_text(s.reg_id),
  lktms_stg.lk_ip(s.ip)
FROM lktms_stg.custb_main s
LEFT JOIN coin_map cm ON cm.legacy_code = lktms_stg.lk_text(s.cus_coin)
ON CONFLICT (cus_code) DO NOTHING;

ANALYZE customer;


-- ---------------------------------------------------------------------
-- 2d. customer_contact     (legacy CUSTB_MGR)
-- ---------------------------------------------------------------------
-- customer_id is NOT NULL, so a contact whose CUS_CODE names a customer
-- that is not in the dump cannot be loaded. There are none in the
-- 2026-12-30 export; the reject below exists because "none today" is not
-- a property of the next export.
--
-- ## cus_mgr_seq keeps the legacy string
--
-- NEOTMS mints a contact sequence as a bare number, per customer, from
--
--   max(CASE WHEN cus_mgr_seq ~ '^[0-9]{1,15}$' THEN cus_mgr_seq::bigint END) + 1
--
-- (NeotmsCustomer.dbops.ts). That regex does not match 'CUSMGR_000001',
-- so the legacy values are invisible to it: a new contact on a migrated
-- customer gets '1', and uq_customer_contact (customer_id, cus_mgr_seq)
-- still holds because '1' and 'CUSMGR_000001' are different strings.
--
-- This is why the legacy sequence is NOT renumbered to 1..n here. It
-- would collide with the next contact the console creates, and the
-- legacy value is how a migrated contact is traced back to LKTMS.
-- There is no sequence to advance in stage 3 for the same reason.
--
-- ## CUS_MGR_LANG does not hold a language
--
-- 80 of 10,373 rows are non-blank and they hold notes -- '연락은 직통번호가
-- 아닌 휴대폰으로 해달라고 부탁함', 'Expedia 담당', an email address. The
-- NEOTMS column is plain text and db/001 documents it as a preserved
-- legacy value, so it loads verbatim; nothing tries to read a language
-- out of it.
-- ---------------------------------------------------------------------
INSERT INTO lktms_stg.etl_reject (stage, legacy_tbl, stg_id, legacy_key, column_name, raw_value, reason)
SELECT 'customer_contact', 'CUSTB_MGR', s.stg_id, s.cus_mgr_seq, 'CUS_CODE', s.cus_code,
       'no customer with this CUS_CODE in the dump -- customer_contact.customer_id is NOT NULL, row not loaded'
  FROM lktms_stg.custb_mgr s
 WHERE NOT EXISTS (SELECT 1 FROM customer c WHERE c.cus_code = lktms_stg.lk_text(s.cus_code));

INSERT INTO customer_contact (
  customer_id, cus_mgr_seq, cus_mgr_name, cus_mgr_ori, cus_mgr_posi,
  cus_mgr_hphone, cus_mgr_phone, cus_mgr_email, cus_mgr_lang,
  active, created_at, updated_at, created_by, created_ip
)
SELECT
  c.id,
  lktms_stg.lk_text(s.cus_mgr_seq),
  lktms_stg.lk_text(s.cus_mgr_name),
  lktms_stg.lk_text(s.cus_mgr_ori),
  lktms_stg.lk_text(s.cus_mgr_posi),
  lktms_stg.lk_text(s.cus_mgr_hphone),
  lktms_stg.lk_text(s.cus_mgr_phone),
  lktms_stg.lk_text(s.cus_mgr_email),
  lktms_stg.lk_text(s.cus_mgr_lang),
  coalesce(lktms_stg.lk_text(s.state), 'Y') <> 'N',
  coalesce(lktms_stg.lk_ts(s.reg_dt), now()),
  lktms_stg.lk_ts(s.upd_dt),
  lktms_stg.lk_text(s.reg_id),
  lktms_stg.lk_ip(s.ip)
FROM lktms_stg.custb_mgr s
JOIN customer c ON c.cus_code = lktms_stg.lk_text(s.cus_code)
ON CONFLICT ON CONSTRAINT uq_customer_contact DO NOTHING;

ANALYZE customer_contact;


-- ---------------------------------------------------------------------
-- 2e. translator     (legacy TRANTB_MAIN)
-- ---------------------------------------------------------------------
-- 37 legacy columns into one row plus, for some, a translator_cat_tool
-- row (2f). Two legacy repeating groups are handled separately:
-- TRAN_CAT_0..6 in 2f, TRAN_FILE_1..5 in 2h -- read 2h before assuming
-- the files came across.
--
-- ## TRAN_DUP holds 주민등록번호
--
-- 1,672 of 3,847 rows. db/001 documents this: the column is named for a
-- legacy duplicate-check alias but in practice holds the translator's
-- resident registration number, which is 고유식별정보 under PIPA Art. 24-2.
--
-- It is loaded as-is -- decided 2026-12-30 -- because translator.tran_dup
-- exists for exactly this and no screen works without it. What that
-- means, stated here so it is not discovered later: 1,672 resident
-- registration numbers land in the database as PLAIN TEXT, they are in
-- TRANSLATOR_SEARCH_COLUMNS so the free-text translator search runs LIKE
-- over them, and they print on the translator list screen. Encryption,
-- masking and removing the column from the search index are open
-- decisions that this ETL does not settle and should not be read as
-- having settled.
--
-- ## The columns that are codes but not FKs
--
-- tran_give (GIVE_*) and tran_ictax (ICTAX_*) are plain text in NEOTMS,
-- so they load verbatim. tran_work_con, tran_upro, tran_field and
-- tran_unfield DO reference sys_code; every value in the dump is seeded
-- by db/004 (WORKC 1-3, UPRO 1-10, FIELD 1-11), checked by 2b's sibling
-- guard below.
--
-- tran_give_basis is left NULL: db/001 says TRANTB_MAIN has no such
-- column, so there is nothing to carry over.
-- ---------------------------------------------------------------------

-- Guard: every sys_code-referencing value in the master dumps resolves.
-- Without this the FK raises from the middle of the INSERT and names one
-- value; this names all of them at once, before anything is written.
DO $$
DECLARE missing text[];
BEGIN
  SELECT array_agg(DISTINCT u.code ORDER BY u.code) INTO missing
    FROM (
      SELECT lktms_stg.lk_text(tran_work_con) AS code FROM lktms_stg.trantb_main
      UNION SELECT lktms_stg.lk_text(tran_upro)       FROM lktms_stg.trantb_main
      UNION SELECT lktms_stg.lk_text(tran_field)      FROM lktms_stg.trantb_main
      UNION SELECT lktms_stg.lk_text(tran_unfield)    FROM lktms_stg.trantb_main
      UNION SELECT lktms_stg.lk_text(cus_upro)        FROM lktms_stg.custb_main
      UNION SELECT lktms_stg.lk_text(cus_field)       FROM lktms_stg.custb_main
      UNION SELECT lktms_stg.lk_text(work_code)       FROM lktms_stg.trantb_lang
      UNION SELECT lktms_stg.lk_text(tran_la_unit)    FROM lktms_stg.trantb_lang
    ) u
   WHERE u.code IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM sys_code c WHERE c.code = u.code);
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'these master-dump codes have no sys_code row: % -- db/004 seeds WORKC 1-3, UPRO 1-10, FIELD 1-11, WORK 1-8 and UNIT 1-7, so a value outside those needs a row (and a Korean label) before this load', array_to_string(missing, ', ');
  END IF;
  RAISE NOTICE 'master code check: every WORKC / UPRO / FIELD / WORK / UNIT value in the master dumps resolves';
END $$;

INSERT INTO translator (
  tran_code, tran_name, tran_phone, tran_email, tran_dup, tran_msg,
  tran_work_con, tran_cat_use, tran_calc, tran_upro, tran_field, tran_unfield,
  tran_coin, tran_give, tran_ictax, tran_bank, tran_acc, tran_paypal,
  tran_reg_day, active, deleted, created_at, updated_at, created_by, created_ip
)
SELECT
  lktms_stg.lk_text(s.tran_code),
  lktms_stg.lk_text(s.tran_name),
  lktms_stg.lk_text(s.tran_phone),
  -- Some emails carry a trailing tab inside the quoted CSV field;
  -- lk_text trims, which is why this is not loaded raw.
  lktms_stg.lk_text(s.tran_email),
  lktms_stg.lk_text(s.tran_dup),
  lktms_stg.lk_text(s.tran_msg),
  lktms_stg.lk_text(s.tran_work_con),
  -- 'Y' -> true, 'N' and blank -> false. 441 rows are blank; false is
  -- the column default and "we were never told" reads as "no".
  --
  -- coalesce, not a bare comparison: tran_cat_use is NOT NULL, and
  -- `NULL = 'Y'` is NULL rather than false -- so the bare form aborted
  -- the load on the first blank row it reached.
  coalesce(lktms_stg.lk_text(s.tran_cat_use), 'N') = 'Y',
  lktms_stg.lk_text(s.tran_calc),
  lktms_stg.lk_text(s.tran_upro),
  lktms_stg.lk_text(s.tran_field),
  lktms_stg.lk_text(s.tran_unfield),
  cm.coin_code,
  lktms_stg.lk_text(s.tran_give),
  lktms_stg.lk_text(s.tran_ictax),
  lktms_stg.lk_text(s.tran_bank),
  lktms_stg.lk_text(s.tran_acc),
  lktms_stg.lk_text(s.tran_paypal),
  -- TRAN_REG_DT is a plain 'YYYY-MM-DD' registration date, distinct from
  -- REG_DT (the Korean 12-hour row-creation timestamp two columns later).
  lktms_stg.lk_date(s.tran_reg_dt),
  coalesce(lktms_stg.lk_text(s.state), 'Y') <> 'N',
  coalesce(s.del_yn, 'N') = 'Y',
  coalesce(lktms_stg.lk_ts(s.reg_dt), now()),
  lktms_stg.lk_ts(s.upd_dt),
  lktms_stg.lk_text(s.reg_id),
  lktms_stg.lk_ip(s.ip)
FROM lktms_stg.trantb_main s
LEFT JOIN coin_map cm ON cm.legacy_code = lktms_stg.lk_text(s.tran_coin)
ON CONFLICT (tran_code) DO NOTHING;

ANALYZE translator;


-- ---------------------------------------------------------------------
-- 2f. translator_cat_tool     (legacy TRANTB_MAIN.TRAN_CAT_0..TRAN_CAT_6)
-- ---------------------------------------------------------------------
-- The seven legacy columns are the seven fuzzy-match bands of the CAT
-- TOOL 설정 table, as PERCENTAGES OF THE UNIT PRICE. db/001 fixes the
-- mapping, which is positional and must not be guessed:
--
--   TRAN_CAT_0 -> cat_rep       Repetitions
--   TRAN_CAT_1 -> cat_100       100% match
--   TRAN_CAT_2 -> cat_95        95%~99%
--   TRAN_CAT_3 -> cat_85        85%~94%
--   TRAN_CAT_4 -> cat_75        75%~84%
--   TRAN_CAT_5 -> cat_50        50%~74%
--   TRAN_CAT_6 -> cat_no_match  No Match -- normally 100
--
-- ## Why only 370 of 3,847 translators get a row
--
-- Because a row of zeros and no row at all MEAN DIFFERENT THINGS, and
-- the difference is money. db/001: "a translator with no row here gets
-- the console default". A row of zeros does not fall back to the default
-- -- it says every band is worth 0% of the unit price, so a PO raised
-- against that translator prices the whole job at nothing.
--
-- 3,477 of the 3,847 legacy rows have all seven columns at 0 or blank:
-- the CAT 설정 table was never filled in for them. 1,676 of those have
-- TRAN_CAT_USE = 'Y' -- they do use CAT tools, nobody recorded the
-- weights. Loading those as zeros would put a 0% rate card on 1,676
-- translators who have one coming.
--
-- So the rule is: a row is written only when at least one band is
-- non-zero. For those 370 the zeros ARE meaningful (a 100% match paid
-- nothing is the normal CAT arrangement), and they load as they stand.
--
-- ## The one row that cannot load
--
-- TRAN_001073 reads (10, 0, 30, 30, 30, 30, 1000). The last is a No
-- Match band of 1000%, plainly a typo for 100, and it violates
-- ck_translator_cat_weight_range -- which would abort this entire
-- transaction, 370 rows in.
--
-- It is NOT silently corrected to 100. The guess is obvious but it is
-- still a guess about what a translator gets paid, and a wrong one is
-- invisible afterwards. The whole translator's weights are skipped and
-- logged; the console default applies until somebody sets them, which is
-- the same state as the other 3,477.
-- ---------------------------------------------------------------------
CREATE TEMP TABLE cat_src ON COMMIT DROP AS
SELECT s.stg_id,
       lktms_stg.lk_text(s.tran_code)   AS tran_code,
       lktms_stg.lk_num(s.tran_cat_0)   AS cat_rep,
       lktms_stg.lk_num(s.tran_cat_1)   AS cat_100,
       lktms_stg.lk_num(s.tran_cat_2)   AS cat_95,
       lktms_stg.lk_num(s.tran_cat_3)   AS cat_85,
       lktms_stg.lk_num(s.tran_cat_4)   AS cat_75,
       lktms_stg.lk_num(s.tran_cat_5)   AS cat_50,
       lktms_stg.lk_num(s.tran_cat_6)   AS cat_no_match
  FROM lktms_stg.trantb_main s;

-- Only the translators who actually have weights.
CREATE TEMP TABLE cat_weighted ON COMMIT DROP AS
SELECT * FROM cat_src c
 WHERE coalesce(c.cat_rep, 0) <> 0 OR coalesce(c.cat_100, 0) <> 0
    OR coalesce(c.cat_95,  0) <> 0 OR coalesce(c.cat_85,  0) <> 0
    OR coalesce(c.cat_75,  0) <> 0 OR coalesce(c.cat_50,  0) <> 0
    OR coalesce(c.cat_no_match, 0) <> 0;

INSERT INTO lktms_stg.etl_reject (stage, legacy_tbl, stg_id, legacy_key, column_name, raw_value, reason)
SELECT 'translator_cat_tool', 'TRANTB_MAIN', c.stg_id, c.tran_code, 'TRAN_CAT_0..6',
       concat_ws(', ', c.cat_rep, c.cat_100, c.cat_95, c.cat_85, c.cat_75, c.cat_50, c.cat_no_match),
       'a CAT weight is outside 0..100 -- ck_translator_cat_weight_range would abort the load, so this translator''s weights are NOT loaded and the console default applies. Set them by hand.'
  FROM cat_weighted c
 WHERE coalesce(c.cat_rep, 0)      NOT BETWEEN 0 AND 100
    OR coalesce(c.cat_100, 0)     NOT BETWEEN 0 AND 100
    OR coalesce(c.cat_95, 0)      NOT BETWEEN 0 AND 100
    OR coalesce(c.cat_85, 0)      NOT BETWEEN 0 AND 100
    OR coalesce(c.cat_75, 0)      NOT BETWEEN 0 AND 100
    OR coalesce(c.cat_50, 0)      NOT BETWEEN 0 AND 100
    OR coalesce(c.cat_no_match, 0) NOT BETWEEN 0 AND 100;

-- Said out loud so the 3,477 are a decision in the log, not a silence.
DO $$
DECLARE n_all bigint; n_w bigint; n_use bigint;
BEGIN
  SELECT count(*) INTO n_all FROM cat_src;
  SELECT count(*) INTO n_w   FROM cat_weighted;
  SELECT count(*) INTO n_use
    FROM lktms_stg.trantb_main s
    JOIN cat_src c ON c.stg_id = s.stg_id
   WHERE lktms_stg.lk_text(s.tran_cat_use) = 'Y'
     AND c.stg_id NOT IN (SELECT stg_id FROM cat_weighted);
  RAISE NOTICE 'translator_cat_tool: % of % translators have weights; % left without a row (console default), of which % are marked as CAT users',
               n_w, n_all, n_all - n_w, n_use;
END $$;

INSERT INTO translator_cat_tool (
  translator_id, cat_rep, cat_100, cat_95, cat_85, cat_75, cat_50, cat_no_match, created_at
)
SELECT
  t.id,
  coalesce(c.cat_rep, 0),
  coalesce(c.cat_100, 0),
  coalesce(c.cat_95, 0),
  coalesce(c.cat_85, 0),
  coalesce(c.cat_75, 0),
  coalesce(c.cat_50, 0),
  coalesce(c.cat_no_match, 0),
  coalesce(lktms_stg.lk_ts(s.reg_dt), now())
FROM cat_weighted c
JOIN lktms_stg.trantb_main s ON s.stg_id = c.stg_id
JOIN translator t ON t.tran_code = c.tran_code
 -- The out-of-range row logged above, excluded by the same predicate.
 --
 -- coalesce on every band, matching the SELECT list and the reject query
 -- above. A bare `c.cat_85 BETWEEN 0 AND 100` is NULL when that band is
 -- blank, and `true AND NULL` is NULL, so one blank band would exclude
 -- the whole row -- silently, and without a reject-log entry, because the
 -- reject query would not have matched it either. 784 legacy rows leave
 -- TRAN_CAT_6 blank; none of them happens to carry a weight elsewhere in
 -- the 2026-12-30 dump, so this cost nothing here and would have lost
 -- real rate cards on the next export.
WHERE coalesce(c.cat_rep, 0)       BETWEEN 0 AND 100
  AND coalesce(c.cat_100, 0)       BETWEEN 0 AND 100
  AND coalesce(c.cat_95, 0)        BETWEEN 0 AND 100
  AND coalesce(c.cat_85, 0)        BETWEEN 0 AND 100
  AND coalesce(c.cat_75, 0)        BETWEEN 0 AND 100
  AND coalesce(c.cat_50, 0)        BETWEEN 0 AND 100
  AND coalesce(c.cat_no_match, 0)  BETWEEN 0 AND 100
ON CONFLICT ON CONSTRAINT uq_translator_cat_weights DO NOTHING;


-- ---------------------------------------------------------------------
-- 2g. translator_rate     (legacy TRANTB_LANG)
-- ---------------------------------------------------------------------
-- The translator's rate card: one row per (translator, work type,
-- language pair, unit). The console reads it to prefill the unit price
-- on a new purchase order for that pair, which is what makes the two
-- problems below matter.
--
-- ## TRAN_LA_COST needed four decimal places
--
-- 149 of 4,034 rows price per source word in USD or EUR at three
-- decimals -- 0.005 to 0.077. tran_la_cost was numeric(18,2), which
-- rounds 0.025 to 0.03 (+20%) and 0.005 to 0.01 (+100%), and that wrong
-- rate would then prefill every PO raised against the pair.
--
-- The column was widened to numeric(18,4) on 2026-12-30 rather than
-- rounding the values (db/001_schemas.sql; db/repair_widen_tran_la_cost.sql
-- for a database created before then). Section 0's preflight REFUSES to
-- run against the narrow column, because at (18,2) this INSERT succeeds
-- silently and leaves 149 wrong rate cards that nothing can distinguish
-- from correct ones afterwards.
--
-- 618 rows have no cost at all. That is legitimate and is left NULL:
-- NeotmsTranslator.dbops.ts selects `tran_la_cost IS NOT NULL` precisely
-- because "a line can be entered for the pair alone, with the price still
-- to be agreed".
--
-- ## One row names a language the seed does not have
--
-- TRAN_002400 gives LANG_000075 as both its source and its target
-- language. db/004 seeds 78 LANG codes numbered up to LANG_000079, and
-- 75 is the one number in that range it skips -- the list is a
-- transcription of the legacy console's own language table, in the
-- legacy's ord order, and that row was missed. Nothing else in any of
-- the seven dumps uses it.
--
-- Both columns reference sys_code, so loading the value raises a FK
-- violation and aborts the whole transaction. It becomes NULL and is
-- logged instead: NULL is already a valid state for these columns, the
-- rest of the row (work type, unit, currency, cost) is intact and worth
-- keeping, and dropping the row would lose a real rate over one cell.
--
-- It is NOT guessed at. Which language LANG_000075 is cannot be read off
-- anything in this repository -- the legacy sys_code table was not part
-- of the dump -- and a language pair invented here would be indistinguishable
-- from one somebody chose. Look it up in LKTMS, add the row to db/004,
-- and set the pair from the reject log.
--
-- ## 'j1_N' codes are NOT a problem -- do not "fix" them
--
-- 15 rows carry source or target languages like 'j1_3', 'j1_9', 'j1_12'.
-- They look like form-field ids that leaked into the data. They are not:
-- db/004 seeds thirteen of them as real LANG rows (j1_3 이집트어, j1_9
-- 갈리시아어, j1_10 카탈루냐어, j1_13 세르비아어 ...) plus j1_14 in the FIELD
-- domain, because the legacy table itself holds codes in two shapes.
-- They resolve, they load, and a guard that rejected anything not
-- matching '^LANG_\d{6}$' would throw away fifteen correct rate cards.
-- ---------------------------------------------------------------------
INSERT INTO lktms_stg.etl_reject (stage, legacy_tbl, stg_id, legacy_key, column_name, raw_value, reason)
SELECT 'translator_rate', 'TRANTB_LANG', s.stg_id, s.tran_code, col.name, col.val,
       'not a LANG_* code -- a legacy form-field id where a language belonged; loaded as NULL, set the pair by hand'
  FROM lktms_stg.trantb_lang s
 CROSS JOIN LATERAL (VALUES ('TRAN_LA_SLANG', lktms_stg.lk_text(s.tran_la_slang)),
                            ('TRAN_LA_ELANG', lktms_stg.lk_text(s.tran_la_elang))
                    ) AS col(name, val)
 WHERE col.val IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys_code c WHERE c.code = col.val);

INSERT INTO lktms_stg.etl_reject (stage, legacy_tbl, stg_id, legacy_key, column_name, raw_value, reason)
SELECT 'translator_rate', 'TRANTB_LANG', s.stg_id, s.tran_code, 'TRAN_CODE', s.tran_code,
       'no translator with this TRAN_CODE in the dump -- translator_rate.translator_id is NOT NULL, row not loaded'
  FROM lktms_stg.trantb_lang s
 WHERE NOT EXISTS (SELECT 1 FROM translator t WHERE t.tran_code = lktms_stg.lk_text(s.tran_code));

INSERT INTO translator_rate (
  translator_id, tran_la_seq, work_code, tran_la_slang, tran_la_elang,
  tran_la_unit, tran_la_coin, tran_la_cost,
  active, created_at, updated_at, created_by, created_ip
)
SELECT
  t.id,
  lktms_stg.lk_text(s.tran_la_seq),
  lktms_stg.lk_text(s.work_code),
  -- The FK is to sys_code(code) and names no domain, so an unresolvable
  -- value is filtered by existence rather than by prefix -- the same test
  -- the reject log above used, so the two cannot disagree.
  (SELECT c.code FROM sys_code c WHERE c.code = lktms_stg.lk_text(s.tran_la_slang)),
  (SELECT c.code FROM sys_code c WHERE c.code = lktms_stg.lk_text(s.tran_la_elang)),
  lktms_stg.lk_text(s.tran_la_unit),
  cm.coin_code,
  lktms_stg.lk_num(s.tran_la_cost),
  coalesce(lktms_stg.lk_text(s.state), 'Y') <> 'N',
  coalesce(lktms_stg.lk_ts(s.reg_dt), now()),
  lktms_stg.lk_ts(s.upd_dt),
  lktms_stg.lk_text(s.reg_id),
  lktms_stg.lk_ip(s.ip)
FROM lktms_stg.trantb_lang s
JOIN translator t ON t.tran_code = lktms_stg.lk_text(s.tran_code)
LEFT JOIN coin_map cm ON cm.legacy_code = lktms_stg.lk_text(s.tran_la_coin)
ON CONFLICT ON CONSTRAINT uq_translator_rate DO NOTHING;

ANALYZE translator_rate;


-- ---------------------------------------------------------------------
-- 2h. translator_file -- staged, NOT loaded
-- ---------------------------------------------------------------------
-- TRANTB_MAIN.TRAN_FILE_1..TRAN_FILE_5 hold 6,359 attachments between
-- them, as 'original name$$stored name':
--
--   양혜원_신분증 사본.jpg$$2023_08_25_XwpYgPxQcC.jpg
--
-- translator_file.s3_key is NOT NULL, and these files are on the legacy
-- server's filesystem -- nothing has put them in S3. Loading the rows
-- would create 6,359 attachment records whose download link 404s, which
-- is worse than no record: it reads as "the file is here" to every
-- person who opens the translator.
--
-- So the columns are staged (stage 1 keeps all five) and nothing is
-- written. When the files are copied to the bucket, the rows can be
-- loaded from staging afterwards -- the split is `split_part(v, '$$', 1)`
-- for file_name and `split_part(v, '$$', 2)` for the stored name, and
-- stage 1's converters are still there to do it with.
--
-- These include 신분증 사본 and 결제정보 -- identity documents and payment
-- details. Whoever moves them to S3 should treat the bucket accordingly.
-- ---------------------------------------------------------------------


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
  coalesce(s.del_yn, 'N') = 'Y',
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
  coin_code, coin_rate, job_price_sum, job_price_ksum, job_price_vat,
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
  -- job_price_vat, written for KRW jobs and ONLY for KRW jobs.
  --
  -- Legacy has no tax column on PRJTB_JOB at all: every figure in it is a
  -- 공급가 (checked across the 2026-12-30 dump -- 0 of 87,436 KRW rows are
  -- the base times 1.1, and the only 1,461 rows that differ from
  -- volume x price - discount differ DOWNWARD). So the VAT is not carried
  -- over, it is computed, and this is the one place that says so.
  --
  -- round(ksum * 0.1) and not ksum * 0.1: this must land on the same
  -- number as neotms_job_vat_effective(), which rounds to the won. Storing
  -- 123,456.70 where the function would impute 123,457 puts a 전 on every
  -- 세금계산서 total and makes the stored and derived figures disagree by a
  -- rounding step on 87,436 rows.
  --
  -- NULL ksum stays NULL rather than becoming 0 -- a job with no price has
  -- no tax, and 0 would claim its tax is known to be nothing.
  --
  -- Non-KRW is left NULL on purpose, which is what db/001 asks for:
  -- foreign-currency jobs and jobs exchanged from one are zero-rated, and
  -- neotms_job_vat_effective() returns 0 for them. The test is on the
  -- MAPPED code (cm.coin_code), so an unmapped or blank legacy currency
  -- falls out as NULL too instead of being taxed as if it were won.
  CASE WHEN cm.coin_code = 'KRW'
       THEN round(lktms_stg.lk_num(s.job_price_ksum) * 0.1)
  END,
  lktms_stg.lk_date(s.job_sday),
  lktms_stg.lk_hour(s.job_sday_time),
  lktms_stg.lk_date(s.job_eday),
  lktms_stg.lk_hour(s.job_eday_time),
  lktms_stg.lk_text(s.job_memo),
  '완료',
  coalesce(s.del_yn, 'N') = 'Y',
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
  coalesce(s.del_yn, 'N') = 'Y',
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



-- ---------------------------------------------------------------------
-- 9. project_acceptance: the assigned PM accepted, on the start date
-- ---------------------------------------------------------------------
-- Every migrated project whose PM RESOLVED to a staff row is marked
-- accepted by that PM, dated the day the project started.
--
-- ## Why this is a backfill and not an invention
--
-- db/001's comment on project.acceptance_status records the opposite
-- decision -- db/005 left existing rows at 0 because "an acceptance
-- nobody gave is not a fact worth inventing" -- and that is still right
-- for a project created in NEOTMS. It is not right for these. A legacy
-- project was handed to its PM, worked, delivered and invoiced years
-- ago; the acceptance is not being invented, it is being read off work
-- that demonstrably happened. Left at 0, all 49,157 of them would queue
-- up on their PMs' 미승인 lists on the first morning, and the only way
-- out would be to press 승인 on each one -- which is this statement,
-- done by hand, 49,157 times.
--
-- ## Why the start date and not now()
--
-- created_at is the date of the ANSWER, and dating every answer to the
-- migration afternoon puts 2019 projects' acceptances in 2026. The PM
-- took the project on when the project started, so that is the date,
-- carried at the project's own start time where legacy recorded one.
--
-- The zone is named for the same reason lk_ts() names it: these are
-- Seoul wall-clock dates, and a load run from a session on UTC would
-- otherwise shift every one of them back nine hours, moving a project
-- that started on the 1st to the previous month.
--
-- ## What it does not touch
--
--   * prj_pm_id IS NULL -- no PM resolved, so there is nobody to be the
--     author of the answer (staff_id is NOT NULL, and a fabricated one
--     would attribute a stranger's acceptance to whoever happened to
--     hold that id). These are the rows stage 3 section 2.3b lists for
--     manual reassignment; most of legacy's 132 PM logins have left.
--
--     REGISTERING LATER IS NOT ENOUGH. Section 3 is ON CONFLICT (prj_code)
--     DO NOTHING, so re-running stage 2 does not re-resolve prj_pm_id on a
--     project that is already loaded -- measured: a staff row added after
--     the load left all 259 of that login's projects still NULL after a
--     full second run. Whoever registers on day two gets their legacy work
--     only once prj_pm_id is actually filled in, by a console
--     reassignment or by hand. This section picks a project up on the next
--     run AFTER that has happened, which is the case it is re-runnable
--     for.
--   * A project that already has an answer -- acceptance_status <> 0, or
--     any row in project_acceptance. A PM who really rejected one of
--     these in NEOTMS is not to be overruled by a re-run.
--   * deleted projects, like ProjectAcceptanceOps itself, which refuses
--     them. An acceptance on a row no screen shows is not useful and the
--     app would never create it.
--
-- Re-runnable: the UPDATE is idempotent and the INSERT is guarded by the
-- same NOT EXISTS, so running stage 2 again adds only the acceptances
-- that newly became resolvable.
--
-- created_by is a MARKER, not a login. The PM did not press the button
-- and `created_by` is the audit trail of who performed the write, so
-- writing their mgr_id there would be the one fabrication this section
-- is otherwise careful to avoid -- and it is what makes a migrated
-- acceptance findable in one query afterwards. created_ip is NULL for
-- the same reason: the ETL has no address, and the project's legacy IP
-- is the machine that REGISTERED it, not one that answered anything.
-- ---------------------------------------------------------------------
INSERT INTO project_acceptance
  (project_id, staff_id, acceptance_status, note, created_at, created_by, created_ip)
SELECT p.id,
       p.prj_pm_id,
       1,
       '이전 시스템 이관 — 프로젝트 시작일 기준 자동 승인 (ETL)',
       (p.prj_sday + coalesce(p.prj_sday_time, '00:00'::time)) AT TIME ZONE 'Asia/Seoul',
       'lktms-etl',
       NULL
  FROM project p
 WHERE p.prj_pm_id IS NOT NULL
   AND p.prj_sday IS NOT NULL
   AND p.deleted = false
   AND p.acceptance_status = 0
   AND EXISTS (SELECT 1 FROM lktms_stg.prjtb_main s WHERE s.prj_code = p.prj_code)
   AND NOT EXISTS (SELECT 1 FROM project_acceptance a WHERE a.project_id = p.id);

-- The column second, so that a project only ever reads as accepted once
-- its row exists -- the invariant db/001 states ("Every non-zero value
-- also has a row in project_acceptance") holds at every point, including
-- a failure between the two.
--
-- updated_at is deliberately NOT touched: it carries legacy UPD_DT, and
-- acceptance_status is not a legacy column. Stamping it would date every
-- project's last edit to the migration and lose what legacy recorded.
UPDATE project p
   SET acceptance_status = 1
 WHERE p.prj_pm_id IS NOT NULL
   AND p.prj_sday IS NOT NULL
   AND p.deleted = false
   AND p.acceptance_status = 0
   AND EXISTS (SELECT 1 FROM lktms_stg.prjtb_main s WHERE s.prj_code = p.prj_code)
   AND EXISTS (SELECT 1 FROM project_acceptance a
                WHERE a.project_id = p.id AND a.created_by = 'lktms-etl');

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
-- Section 9's acceptance rows go with the projects by ON DELETE CASCADE,
-- and so does any acceptance a PM gave on a migrated project through the
-- console -- that cascade is db/001's and predates this section. To drop
-- only the backfill and keep the load, the rows name themselves:
--
--   BEGIN;
--   UPDATE project p SET acceptance_status = 0
--    WHERE EXISTS (SELECT 1 FROM project_acceptance a
--                   WHERE a.project_id = p.id AND a.created_by = 'lktms-etl');
--   DELETE FROM project_acceptance WHERE created_by = 'lktms-etl';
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
