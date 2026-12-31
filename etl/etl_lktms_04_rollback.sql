-- =====================================================================
-- etl/etl_lktms_04_rollback.sql   (LKTMS -> NEOTMS, rev. 2026-12-30)
-- =====================================================================
-- Removes the rows a previous LKTMS load created, so the next load
-- starts from a clean target. NOT part of the normal run.
--
-- ## Why migration day needs this
--
-- Every INSERT in stage 2 is ON CONFLICT (code) DO NOTHING. That is what
-- makes the load re-runnable after a failure halfway through -- and it is
-- also what makes a SECOND load over an existing one do nothing at all.
-- Run stage 2 against a database that already holds the rehearsal load
-- and every one of the 397,027 rows conflicts, every one is skipped, the
-- row counts still read 52,128 / 113,036 / 231,859, and stage 3
-- reconciles to the cent -- against the OLD dump. A load that appears to
-- have worked and silently kept three-week-old data is a worse outcome
-- than one that fails.
--
-- So: either build the target fresh from db/001..009, or run this.
--
-- ## What counts as "a row this ETL created"
--
-- The same test stage 2 section 0b uses: created_at is the LEGACY
-- registration timestamp. Stage 2 writes lk_ts(reg_dt) into created_at,
-- while anything registered through NEOTMS gets now() from the column
-- default. So a project whose created_at equals its dump row's reg_dt to
-- the microsecond came from the ETL, and one whose created_at is
-- anything else did not -- including a project somebody registered in
-- NEOTMS that happens to hold a legacy code.
--
-- That is the whole safety property of this file, and it is why it
-- deletes by a join against staging rather than by a code pattern. A
-- `DELETE FROM project WHERE prj_code LIKE 'PRJ_%'` would take the
-- hand-registered ones too, and they are the rows nobody can recover.
--
-- ## What it needs
--
-- lktms_stg loaded with THE SAME DUMP that produced the rows being
-- removed. Normally that is already true -- the schema survives, because
-- stage 1 drops its own tables and not the schema. If it is gone, run
-- stage 1 against the OLD csv files first (stage 2 is not needed).
--
-- If the old dump is genuinely unavailable, do not guess: section 3
-- prints the codes it would delete, so the alternative is to build the
-- target fresh and load once.
--
--     psql "$DSN" -v ON_ERROR_STOP=1 -f etl/etl_lktms_04_rollback.sql
--
-- ## What it does NOT do
--
--   * Sequences stay where stage 3 advanced them. Deliberate: a sequence
--     that goes backwards hands out a code an archived row still holds.
--     Stage 3 advances them again after the next load, and a gap in the
--     numbering costs nothing.
--   * The master tables (customer, translator, corp, staff, currency,
--     sys_code) are untouched. Nothing here created them.
--   * lktms_stg is left alone, so this file can be re-run and so stage 1
--     can decide for itself what to drop.
-- =====================================================================

\set ON_ERROR_STOP on

BEGIN;

SET LOCAL statement_timeout = 0;
SET LOCAL idle_in_transaction_session_timeout = 0;
-- Same reason as stage 3: the counts below aggregate over ~400k rows,
-- and a parallel hash aggregate wants a shared-memory segment per worker.
SET LOCAL max_parallel_workers_per_gather = 0;

-- ---------------------------------------------------------------------
-- 1. Staging has to be there, with the dump that was loaded
-- ---------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('lktms_stg.prjtb_main') IS NULL THEN
    RAISE EXCEPTION 'lktms_stg.prjtb_main does not exist -- this file identifies the rows to remove by joining the target against the dump they came from. Run etl/etl_lktms_01_staging.sql against the OLD csv files first (stage 2 is not needed), or build the target fresh from db/001..009 and load once.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                  WHERE n.nspname = 'lktms_stg' AND p.proname = 'lk_ts') THEN
    RAISE EXCEPTION 'lktms_stg.lk_ts() is missing -- stage 1 creates it, and without it the legacy timestamps cannot be compared. Re-run etl/etl_lktms_01_staging.sql.';
  END IF;

  -- po_code_map is written by stage 2, not stage 1, and it is keyed by
  -- lktms_stg.prjtb_po.stg_id -- which stage 1 regenerates from scratch.
  -- So re-staging to restore lktms_stg leaves a map whose stg_id values
  -- address the PREVIOUS staging table. With the same dump the ids come
  -- out the same, because stg_id is assigned in CSV order; with any other
  -- dump they silently address the wrong rows, and section 2 would then
  -- compare each purchase order against some other purchase order's
  -- reg_dt. Nearly all would fail to match and simply not be deleted --
  -- a partial rollback that reports a count and looks like it worked.
  --
  -- Cheap to detect: the map has one row per staged PO by construction,
  -- and every legacy_code must still equal its staged po_code. Compared
  -- RAW, not through lk_text: stage 2 builds po_code_map from `s.*` off
  -- the staging table, so legacy_code is the untrimmed column, and
  -- normalising one side here would report a mismatch on every row whose
  -- code carries whitespace.
  IF to_regclass('lktms_stg.po_code_map') IS NULL THEN
    RAISE EXCEPTION 'lktms_stg.po_code_map does not exist -- stage 2 writes it, and it is how the ten renamed duplicate purchase orders are matched. Without it this rollback would leave them behind for the next load to skip. Build the target fresh instead.';
  END IF;

  IF (SELECT count(*) FROM lktms_stg.po_code_map) <> (SELECT count(*) FROM lktms_stg.prjtb_po) THEN
    RAISE EXCEPTION 'lktms_stg.po_code_map has % row(s) but lktms_stg.prjtb_po has % -- the map was built from a different staging load than the one now present, so its stg_id values address the wrong rows. Build the target fresh instead of rolling back against a dump that does not match.',
      (SELECT count(*) FROM lktms_stg.po_code_map), (SELECT count(*) FROM lktms_stg.prjtb_po);
  END IF;

  IF EXISTS (SELECT 1 FROM lktms_stg.po_code_map m
               JOIN lktms_stg.prjtb_po s ON s.stg_id = m.stg_id
              WHERE m.legacy_code IS DISTINCT FROM s.po_code) THEN
    RAISE EXCEPTION 'lktms_stg.po_code_map disagrees with lktms_stg.prjtb_po on the legacy PO code -- same cause as above: the map belongs to a different staging load. Build the target fresh.';
  END IF;

  RAISE NOTICE 'staging present and po_code_map agrees with it';
END $$;

-- ---------------------------------------------------------------------
-- 1b. Why the row-by-row path is slow, and it is not the search indexes
-- ---------------------------------------------------------------------
-- Measured, both ways, on the full 397,027 rows:
--
--   search indexes live    1374 s
--   search indexes parked  1341 s
--
-- So parking them does essentially nothing here, and the obvious guess --
-- that ten PGroonga and five GIN indexes dominate a bulk delete, as they
-- dominate a bulk insert -- is wrong. This comment used to say otherwise.
--
-- The cost is the referential-integrity triggers on `job`. Seven tables
-- reference job.job_id with ON DELETE NO ACTION and NO INDEX on their own
-- referencing column -- pm_sheet_row (job_id and merged_into),
-- pm_sheet_cell, pm_sheet_seen, pm_sheet_archive, staff_notice and
-- imc_sheet_line. PostgreSQL runs one check per deleted row per
-- constraint, so emptying job fires about 790,000 of them. They are fast
-- individually, because those tables are empty on a target the console
-- has not been used against, and there are simply a great many.
--
-- Worth knowing beyond this file: the same triggers run when the console
-- deletes a single job, and pm_sheet_cell holds a row per job per column.
-- Once that table is large, a missing index on pm_sheet_cell.job_id turns
-- every job deletion into a sequential scan of it.
--
-- Section 5 avoids the triggers entirely where it can.
-- ---------------------------------------------------------------------


-- ---------------------------------------------------------------------
-- 2. The three sets, named once and reused
-- ---------------------------------------------------------------------
-- Materialised rather than repeated as a subquery, because sections 3, 4
-- and 5 each need the same set and the join is over 397,027 rows. ON
-- COMMIT DROP: if this transaction rolls back there is nothing to clean
-- up, and if it commits the sets described what was deleted.
-- ---------------------------------------------------------------------
CREATE TEMP TABLE rb_project ON COMMIT DROP AS
SELECT p.id, p.prj_code AS code
  FROM project p
  JOIN lktms_stg.prjtb_main s ON s.prj_code = p.prj_code
 WHERE p.created_at IS NOT DISTINCT FROM lktms_stg.lk_ts(s.reg_dt);
CREATE INDEX ON rb_project (id);

CREATE TEMP TABLE rb_job ON COMMIT DROP AS
SELECT j.id, j.job_code AS code
  FROM job j
  JOIN lktms_stg.prjtb_job s ON s.job_code = j.job_code
 WHERE j.created_at IS NOT DISTINCT FROM lktms_stg.lk_ts(s.reg_dt);
CREATE INDEX ON rb_job (id);

-- Purchase orders are matched through the code map rather than po_code,
-- because stage 2 renames duplicates: ten legacy POs share a code with
-- an earlier row and were loaded as <code>-DUP2. Matching on po_code
-- alone would leave those ten behind, and they would then be skipped by
-- the next load's ON CONFLICT -- ten rows of the old dump surviving into
-- the new one, which is exactly the failure this file exists to prevent.
CREATE TEMP TABLE rb_po ON COMMIT DROP AS
SELECT po.id, po.po_code AS code
  FROM purchase_order po
  JOIN lktms_stg.po_code_map m ON m.loaded_code = po.po_code
  JOIN lktms_stg.prjtb_po s    ON s.stg_id = m.stg_id
 WHERE po.created_at IS NOT DISTINCT FROM lktms_stg.lk_ts(s.reg_dt);
CREATE INDEX ON rb_po (id);

-- ---------------------------------------------------------------------
-- 3. Say what is about to go, and what is staying
-- ---------------------------------------------------------------------
DO $$
DECLARE n_prj bigint; n_job bigint; n_po bigint;
        k_prj bigint; k_job bigint; k_po bigint;
BEGIN
  SELECT count(*) INTO n_prj FROM rb_project;
  SELECT count(*) INTO n_job FROM rb_job;
  SELECT count(*) INTO n_po  FROM rb_po;
  SELECT count(*) INTO k_prj FROM project;
  SELECT count(*) INTO k_job FROM job;
  SELECT count(*) INTO k_po  FROM purchase_order;

  RAISE NOTICE 'removing  project %/%   job %/%   purchase_order %/%',
               n_prj, k_prj, n_job, k_job, n_po, k_po;

  -- The interesting number is the difference. A row in the table that
  -- holds a dump code but is not in the set was registered through
  -- NEOTMS on top of the load, and it is staying -- which is correct,
  -- and is also the row somebody should look at before the next load
  -- skips its legacy namesake.
  IF k_prj - n_prj > 0 OR k_job - n_job > 0 OR k_po - n_po > 0 THEN
    RAISE NOTICE 'staying   project %   job %   purchase_order %  (not created by this ETL)',
                 k_prj - n_prj, k_job - n_job, k_po - n_po;
  END IF;

  IF n_prj + n_job + n_po = 0 THEN
    RAISE NOTICE 'nothing to remove -- either the target is already clean, or lktms_stg holds a different dump from the one that was loaded';
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 4. The children that do not cascade
-- ---------------------------------------------------------------------
-- project, job and purchase_order are referenced by 37 foreign keys.
-- The detail tables, invoice_po, the imc sheet and the workspace cells
-- cascade or null out on their own. These eight do not, and a plain
-- DELETE would stop on whichever one it reached first, reporting a
-- constraint name and no count -- after the two faster deletes had
-- already been issued inside this same transaction.
--
-- Checked up front instead, all of them, so the message names every
-- table that has to be dealt with rather than one per attempt. None is
-- written by this ETL or by any trigger in db/001 -- the schema's only
-- triggers are the two prepayment ones on job -- so on a database where
-- the load has not been worked on through the console these are all
-- empty and this section is silent.
-- ---------------------------------------------------------------------
DO $$
DECLARE r record; blocked text[] := '{}';
BEGIN
  FOR r IN
    SELECT 'quote'                   AS tbl, count(*) AS n FROM quote                   q  JOIN rb_project x ON x.id = q.project_id
    UNION ALL SELECT 'project_billing',       count(*) FROM project_billing        b  JOIN rb_project x ON x.id = b.project_id
    UNION ALL SELECT 'billing_request',       count(*) FROM billing_request        b  JOIN rb_project x ON x.id = b.project_id
    UNION ALL SELECT 'imc_cell_history',      count(*) FROM imc_cell_history       h  JOIN rb_project x ON x.id = h.project_id
    UNION ALL SELECT 'staff_notice',          count(*) FROM staff_notice           s  JOIN rb_project x ON x.id = s.project_id
    UNION ALL SELECT 'job_handover',          count(*) FROM job_handover           h  JOIN rb_job     x ON x.id = h.job_id
    UNION ALL SELECT 'pm_sheet_row',          count(*) FROM pm_sheet_row           p  JOIN rb_job     x ON x.id = p.job_id
    UNION ALL SELECT 'pm_sheet_cell',         count(*) FROM pm_sheet_cell          p  JOIN rb_job     x ON x.id = p.job_id
    UNION ALL SELECT 'pm_sheet_seen',         count(*) FROM pm_sheet_seen          p  JOIN rb_job     x ON x.id = p.job_id
    UNION ALL SELECT 'pm_sheet_archive',      count(*) FROM pm_sheet_archive       p  JOIN rb_job     x ON x.id = p.job_id
    UNION ALL SELECT 'pm_cell_history',       count(*) FROM pm_cell_history        p  JOIN rb_job     x ON x.id = p.job_id
    UNION ALL SELECT 'invoice_submission_line', count(*) FROM invoice_submission_line l JOIN rb_po     x ON x.id = l.po_id
  LOOP
    IF r.n > 0 THEN
      blocked := array_append(blocked, format('%s (%s row(s))', r.tbl, r.n));
    END IF;
  END LOOP;

  IF array_length(blocked, 1) > 0 THEN
    RAISE EXCEPTION 'these tables reference rows this file would delete and do not cascade: %. They are console-side work -- worksheets, handovers, quotes, billing -- so somebody has USED the rehearsal load. Decide what happens to that work before removing what it hangs off; this file will not throw it away for you.', array_to_string(blocked, ', ');
  END IF;
  RAISE NOTICE 'no console-side work hangs off the rows being removed';
END $$;

-- ---------------------------------------------------------------------
-- 5. Empty them: TRUNCATE where that is provably equivalent, else DELETE
-- ---------------------------------------------------------------------
-- TRUNCATE does not fire per-row referential-integrity triggers, which is
-- the entire cost of the DELETE path (see 1b). Measured end to end on the
-- full dump, this whole file takes 116 s on the TRUNCATE path against
-- 1341 s on the DELETE path -- and most of that 116 s is sections 2 to 4
-- building the rollback sets and counting, not the TRUNCATE itself.
--
-- It is all-or-nothing, so it is only correct when the three
-- tables hold NOTHING BUT rows this ETL created -- which is the normal
-- case on migration day, and is exactly what section 3 already counted.
--
-- Two conditions, both checked rather than assumed:
--
--   a. Every row in project, job and purchase_order is in the rollback
--      set. One hand-registered project and this is false, and the DELETE
--      path runs instead.
--
--   b. Every table that references the three -- transitively, since
--      TRUNCATE CASCADE follows the whole chain -- is either one this ETL
--      fills (the detail tables and invoice_po, which are 1:1 with their
--      parents and have no meaning without them, plus the acceptances
--      stage 2 section 9 writes, which hang off the project alone) or is
--      empty. Computed
--      from pg_constraint rather than listed, because a list goes stale
--      silently and the failure mode is TRUNCATE CASCADE quietly emptying
--      a table nobody meant to touch.
--
-- The DELETE fallback goes bottom up: job.project_id and
-- purchase_order.project_id/job_id are ON DELETE RESTRICT, so any other
-- order stops immediately. Detail rows, invoice_po links, workspace cells
-- and imc sheet lines go with them by CASCADE / SET NULL.
--
-- invoice_translator_id is left as stage 2 set it. It is a column on
-- purchase_order, so it goes with the row either way.
-- ---------------------------------------------------------------------
DO $$
DECLARE
  -- project_acceptance is in this list even though the console writes it
  -- too. It is reachable only THROUGH a project (ON DELETE CASCADE, no
  -- other parent), so if `only_etl` holds -- every project row came from
  -- this ETL -- then every acceptance row belongs to an ETL project and
  -- emptying the table wholesale removes exactly what the DELETE path
  -- would remove by cascade. The two paths have to agree, and without
  -- this entry the ETL's own section-9 rows would push every rollback
  -- onto the 1341 s path while reporting project_acceptance as a table
  -- "nobody meant to touch".
  --
  -- Both paths do destroy a real acceptance a PM gave on a migrated
  -- project through the console. That is the cascade db/001 declares and
  -- was true before section 9 existed; it is section 4's RAISE that
  -- guards console work which does NOT cascade.
  etl_owned  text[] := ARRAY['project', 'job', 'purchase_order',
                             'job_detail_linguistic', 'job_detail_non_linguistic',
                             'po_detail_linguistic',  'po_detail_non_linguistic',
                             'invoice_po', 'project_acceptance'];
  blockers   text[] := '{}';
  only_etl   boolean;
  r          record;
  has_rows   boolean;
BEGIN
  SELECT (SELECT count(*) FROM project)        = (SELECT count(*) FROM rb_project)
     AND (SELECT count(*) FROM job)            = (SELECT count(*) FROM rb_job)
     AND (SELECT count(*) FROM purchase_order) = (SELECT count(*) FROM rb_po)
    INTO only_etl;

  IF only_etl THEN
    -- The transitive closure of "references one of the three".
    FOR r IN
      WITH RECURSIVE reach(rel) AS (
        SELECT unnest(ARRAY['project'::regclass, 'job'::regclass, 'purchase_order'::regclass])
        UNION
        SELECT c.conrelid
          FROM pg_constraint c JOIN reach ON c.confrelid = reach.rel
         WHERE c.contype = 'f'
      )
      SELECT DISTINCT rel::regclass::text AS tbl FROM reach
    LOOP
      CONTINUE WHEN r.tbl = ANY (etl_owned);
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I)', r.tbl) INTO has_rows;
      IF has_rows THEN
        blockers := array_append(blockers, r.tbl);
      END IF;
    END LOOP;
  END IF;

  IF only_etl AND array_length(blockers, 1) IS NULL THEN
    RAISE NOTICE 'every row in the three tables came from this ETL and nothing else references them -- using TRUNCATE';
    TRUNCATE project, job, purchase_order CASCADE;
  ELSE
    IF NOT only_etl THEN
      RAISE NOTICE 'the tables hold rows this ETL did not create, so they cannot be truncated wholesale -- deleting row by row, which took 1341 s on a full load';
    ELSE
      RAISE NOTICE 'these tables reference the three and are not empty, so TRUNCATE CASCADE would empty them too: % -- deleting row by row instead, which took 1341 s on a full load', array_to_string(blockers, ', ');
    END IF;
    DELETE FROM purchase_order po USING rb_po      x WHERE x.id = po.id;
    DELETE FROM job            j  USING rb_job     x WHERE x.id = j.id;
    DELETE FROM project        p  USING rb_project x WHERE x.id = p.id;
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 5b. The master tables     (added 2026-12-30 with the master load)
-- ---------------------------------------------------------------------
-- customer, customer_contact, translator, translator_cat_tool and
-- translator_rate came from this ETL as of 2026-12-30, so a rollback
-- that leaves them behind does not return the database to its
-- pre-migration state -- and the next load would skip all 23,000 of them
-- on ON CONFLICT DO NOTHING, which is the same stale-row failure the PO
-- code map exists to prevent.
--
-- ## Why it runs here and not earlier
--
-- project.customer_id and purchase_order.translator_id are ON DELETE
-- RESTRICT. While a single migrated project survives, no customer can be
-- deleted. Section 5 has just emptied the project chain, so this is the
-- first point at which the masters are deletable at all.
--
-- ## Why DELETE and never TRUNCATE
--
-- Section 5 earns TRUNCATE on 397,027 rows. This is 23,088 rows on the
-- 2026-12-30 dump, where the difference is a second or two -- and
-- TRUNCATE CASCADE on `customer` would reach prepayment and
-- customer_ledger, which this ETL does not create. Not worth it.
--
-- customer_contact, translator_cat_tool and translator_rate are ON
-- DELETE CASCADE from their parent, so they are not deleted directly.
-- They are counted afterwards to prove the cascade fired.
--
-- ## The guard
--
-- Three tables hold a RESTRICT / NO ACTION reference to a master and are
-- NOT loaded by this ETL -- invoice_translator (translator_id),
-- prepayment (customer_id) and customer_ledger (customer_id). A row in
-- any of them stops the delete with a constraint error halfway through.
--
-- Computed from pg_constraint rather than from that list, because a
-- hardcoded list goes stale silently: a table added later with a
-- reference to customer would not appear in it, and the first anyone
-- heard of it would be a failed rollback on migration day.
-- ---------------------------------------------------------------------
CREATE TEMP TABLE rb_customer ON COMMIT DROP AS
SELECT c.id, c.cus_code AS code
  FROM customer c
  JOIN lktms_stg.custb_main s ON lktms_stg.lk_text(s.cus_code) = c.cus_code
 WHERE c.created_at IS NOT DISTINCT FROM lktms_stg.lk_ts(s.reg_dt);
CREATE INDEX ON rb_customer (id);

CREATE TEMP TABLE rb_translator ON COMMIT DROP AS
SELECT t.id, t.tran_code AS code
  FROM translator t
  JOIN lktms_stg.trantb_main s ON lktms_stg.lk_text(s.tran_code) = t.tran_code
 WHERE t.created_at IS NOT DISTINCT FROM lktms_stg.lk_ts(s.reg_dt);
CREATE INDEX ON rb_translator (id);

DO $$
DECLARE
  etl_owned text[] := ARRAY['customer', 'customer_contact', 'translator',
                            'translator_cat_tool', 'translator_rate',
                            'project', 'job', 'purchase_order',
                            'job_detail_linguistic', 'job_detail_non_linguistic',
                            'po_detail_linguistic',  'po_detail_non_linguistic',
                            'invoice_po'];
  blockers  text[] := '{}';
  r         record;
  has_rows  boolean;
  n_cus     bigint;
  n_tran    bigint;
  n_con     bigint;
  n_rate    bigint;
  n_cat     bigint;
BEGIN
  SELECT count(*) INTO n_cus  FROM rb_customer;
  SELECT count(*) INTO n_tran FROM rb_translator;

  IF n_cus = 0 AND n_tran = 0 THEN
    RAISE NOTICE '5b: no migrated customers or translators to remove (already rolled back, or this dump did not load them)';
    RETURN;
  END IF;

  -- Any table referencing customer or translator that this ETL does not
  -- fill, and that is not empty.
  FOR r IN
    SELECT DISTINCT src.relname AS tbl
      FROM pg_constraint con
      JOIN pg_class src ON src.oid = con.conrelid
      JOIN pg_class tgt ON tgt.oid = con.confrelid
     WHERE con.contype = 'f'
       AND tgt.relname IN ('customer', 'translator')
       AND src.relname <> ALL (etl_owned)
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I)', r.tbl) INTO has_rows;
    IF has_rows THEN
      blockers := array_append(blockers, r.tbl);
    END IF;
  END LOOP;

  IF array_length(blockers, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'these tables hold rows that reference a migrated customer or translator and are not created by this ETL: %. Deleting the masters would fail on their foreign key part-way through. Empty them, or roll back the masters by hand.',
                    array_to_string(blockers, ', ');
  END IF;

  -- staff.mgr_tran references translator (tran_code) ON DELETE SET NULL,
  -- so it needs no guard -- but say when it is about to be cleared,
  -- because a staff row quietly losing its linked translator is the kind
  -- of thing that gets noticed three weeks later.
  SELECT count(*) INTO n_con
    FROM staff st WHERE st.mgr_tran IN (SELECT code FROM rb_translator);
  IF n_con > 0 THEN
    RAISE WARNING '% staff rows have mgr_tran pointing at a migrated translator; it will be set to NULL', n_con;
  END IF;

  DELETE FROM customer   WHERE id IN (SELECT id FROM rb_customer);
  DELETE FROM translator WHERE id IN (SELECT id FROM rb_translator);

  SELECT count(*) INTO n_con  FROM customer_contact;
  SELECT count(*) INTO n_rate FROM translator_rate;
  SELECT count(*) INTO n_cat  FROM translator_cat_tool;
  RAISE NOTICE '5b: deleted % customers and % translators; remaining customer_contact %, translator_rate %, translator_cat_tool % (all three cascade from their parent)',
               n_cus, n_tran, n_con, n_rate, n_cat;
END $$;


-- ---------------------------------------------------------------------
-- 6. What is left
-- ---------------------------------------------------------------------
DO $$
DECLARE k_prj bigint; k_job bigint; k_po bigint; k_jd bigint; k_pd bigint;
BEGIN
  SELECT count(*) INTO k_prj FROM project;
  SELECT count(*) INTO k_job FROM job;
  SELECT count(*) INTO k_po  FROM purchase_order;
  SELECT count(*) INTO k_jd  FROM job_detail_linguistic;
  SELECT count(*) INTO k_pd  FROM po_detail_linguistic;
  RAISE NOTICE 'remaining project %   job %   purchase_order %   job_detail_linguistic %   po_detail_linguistic %',
               k_prj, k_job, k_po, k_jd, k_pd;
  IF k_jd > k_job OR k_pd > k_po THEN
    RAISE WARNING 'more detail rows than parents -- the CASCADE did not fire, which should be impossible. Do not load over this.';
  END IF;
END $$;

COMMIT;

-- ---------------------------------------------------------------------
-- 7. Rebuild the indexes the deletes hollowed out
-- ---------------------------------------------------------------------
-- Not housekeeping. Deleting 397,027 rows leaves the btrees -- the
-- primary keys and the UNIQUE indexes on prj_code / job_code / po_code --
-- holding that many dead entries. Autovacuum reclaims the heap and marks
-- the index pages reusable, but it does not rebuild the tree, and
-- inserting into a unique index in that state thrashes: measured, the
-- next load's job INSERT was still running after 15 minutes, on CPU, with
-- no search index in sight and correct statistics.
--
--   job             43 MB of index for 0 live rows  ->   88 kB
--   project         21 MB                           ->   96 kB
--   purchase_order  55 MB                           ->  120 kB
--
-- Under a second, all five tables, because they are empty when it runs.
-- Which is the point: this is the one moment a REINDEX of these tables is
-- free, and skipping it moves the cost into the load, where it is not.
--
-- ACCESS EXCLUSIVE for the duration. Migration day is offline, and on a
-- target that is NOT offline this file should not be running at all.
-- ---------------------------------------------------------------------
REINDEX TABLE project;
REINDEX TABLE job;
REINDEX TABLE purchase_order;
REINDEX TABLE job_detail_linguistic;
REINDEX TABLE po_detail_linguistic;

-- Outside the transaction so it is not holding locks.
--
-- This records a MEASURED zero rows for these tables, which is honest and
-- was briefly a trap: stage 2 then planned its job INSERT for a project
-- table it believed was empty, and the insert was still running after 15
-- minutes against the 52,128 rows it had itself just written in the same
-- transaction. Stage 2 now ANALYZEs each parent as it fills it, so its
-- plans no longer depend on what the statistics said beforehand -- which
-- they should not have done in any case, since a production target's
-- statistics can say anything. Left in place: a stale non-zero estimate
-- would be the same bug pointing the other way.
ANALYZE project;
ANALYZE job;
ANALYZE purchase_order;
ANALYZE job_detail_linguistic;
ANALYZE po_detail_linguistic;
