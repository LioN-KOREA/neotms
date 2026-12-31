-- =====================================================================
-- etl/etl_lktms_03_finalise.sql   (LKTMS -> NEOTMS, rev. 2026-12-30)
-- =====================================================================
-- Stage 3 of 3. Advances the code sequences past the loaded codes, then
-- reports what the load actually did.
--
-- Run AFTER etl_lktms_02_transform.sql. Re-runnable: the setvals read
-- the data, and the report reads the data.
--
-- ## Section 1 is not optional
--
-- db/001's sequence banner calls this the MANDATORY ETL STEP. The code
-- sequences start at 1. Until they are advanced, the first project
-- anybody creates is minted PRJ_000001 -- which a 2019 project already
-- holds -- and the UNIQUE constraint turns it into a failed save. The
-- data is never corrupted; the console simply refuses to create
-- anything, on every attempt, with an error naming a constraint rather
-- than a field. Somebody then spends a morning on it.
--
-- ## Section 2 is how you decide whether to keep the load
--
-- The report answers three questions, in order of how much they matter:
--   1. Did every legacy row arrive? (counts in vs out, plus rejects)
--   2. Did the money survive? (sums compared against staging)
--   3. What is now blank that was not blank in legacy? (FK misses and
--      converter nulls, both expected, both bounded)
-- =====================================================================


-- =====================================================================
-- 0. Rebuild the search indexes stage 0 parked
-- =====================================================================
-- A no-op if db/etl_lktms_00_indexes.sql was not run.
--
-- This is in the mandatory stage on purpose. A missing full-text index
-- raises no error anywhere -- 검색 keeps working, on a sequential scan --
-- so a restore in a file of its own would be the easiest thing in this
-- runbook to skip and the hardest to notice having skipped.
--
-- Rebuilt one at a time, outside a transaction, so that a failure on one
-- leaves the others built and leaves its own row recorded.
-- =====================================================================

SET statement_timeout = 0;

-- The reconciliation below aggregates over the whole 397,027 rows several
-- times. Run serially: a parallel hash aggregate wants a shared-memory
-- segment per worker, and the money check in 2.2 -- the single most
-- important number in this report -- died with
--
--   could not resize shared memory segment ... No space left on device
--
-- on a container with the default 64MB /dev/shm. These are one-off
-- reports over a table that is already in cache; the parallelism buys
-- seconds and costs the answer.
SET max_parallel_workers_per_gather = 0;

DO $$
DECLARE r record; n int := 0;
BEGIN
  IF to_regclass('lktms_stg.dropped_index') IS NULL THEN
    RAISE NOTICE 'no parked indexes recorded -- stage 0 was not run, nothing to rebuild';
    RETURN;
  END IF;

  FOR r IN SELECT index_name, table_name, ddl FROM lktms_stg.dropped_index
           ORDER BY table_name, index_name
  LOOP
    IF to_regclass('public.' || quote_ident(r.index_name)) IS NOT NULL THEN
      RAISE NOTICE 'already there, skipping %', r.index_name;
      CONTINUE;
    END IF;
    RAISE NOTICE 'rebuilding %  on %', rpad(r.index_name, 24), r.table_name;
    EXECUTE r.ddl;
    n := n + 1;
  END LOOP;
  RAISE NOTICE '% index(es) rebuilt', n;
END $$;

-- And the check that the rebuild actually happened. Reports every parked
-- index that is still not there; expect zero rows.
--
-- Guarded by \gset rather than run straight, because stage 0 is optional:
-- without it lktms_stg.dropped_index does not exist, and a FROM clause
-- naming a missing table fails when the statement is PLANNED -- before
-- any WHERE could suppress it. The DO block above returns early in that
-- case; this statement could not, and aborted stage 3 half way through
-- its own report on every run that skipped stage 0.
SELECT (to_regclass('lktms_stg.dropped_index') IS NOT NULL) AS have_parked \gset
\if :have_parked
SELECT d.table_name, d.index_name, 'STILL MISSING' AS status
  FROM lktms_stg.dropped_index d
 WHERE to_regclass('public.' || quote_ident(d.index_name)) IS NULL;
\else
\echo 'stage 0 was not run -- no parked indexes to verify'
\endif

-- The planner has every loaded row and no statistics for any of it.
-- Without this the first user to open a project list gets a plan built
-- for an empty table.
--
-- The master tables are here too as of 2026-12-30: translator_rate is
-- read on every PO form to prefill a unit price, and customer_contact on
-- every project form, so those two are as worth analyzing as the big ones.
ANALYZE customer;
ANALYZE customer_contact;
ANALYZE translator;
ANALYZE translator_cat_tool;
ANALYZE translator_rate;
ANALYZE project;
ANALYZE job;
ANALYZE job_detail_linguistic;
ANALYZE purchase_order;
ANALYZE po_detail_linguistic;


-- =====================================================================
-- 1. Advance the code sequences
-- =====================================================================
-- Per prefix, not globally.
--
-- Each project prefix has its own sequence (next_project_code), so each
-- is advanced from its own codes. Jobs and POs have ONE sequence each
-- and the console always mints 'JOB_' and 'LPO_' (NeotmsCodes.ts), so a
-- new code can only ever collide with an existing code of that same
-- prefix -- which is why the max is taken per prefix here rather than
-- with db/001's example formula.
--
-- That formula, regexp_replace(po_code, '\D', '', 'g'), would also turn
-- 'LPO_146835-DUP2' into 1468352 and jump the sequence by a million.
-- The regexp_match below takes only the digits that follow the prefix.
-- =====================================================================

DO $$
DECLARE
  r record;
  v_next bigint;
BEGIN
  -- Projects: one sequence per prefix.
  FOR r IN
    SELECT * FROM (VALUES
      ('PRJ', 'seq_project_code'),
      ('LPJ', 'seq_project_code_lpj'),
      ('BPJ', 'seq_project_code_bpj'),
      ('WPJ', 'seq_project_code_wpj'),
      ('JPJ', 'seq_project_code_jpj'),
      ('TRJ', 'seq_project_code_trj')
    ) AS t(prefix, seq)
  LOOP
    SELECT coalesce(max((regexp_match(prj_code, '^' || r.prefix || '_(\d+)$'))[1]::bigint), 0) + 1
      INTO v_next
      FROM project;
    PERFORM setval(r.seq, v_next, false);
    RAISE NOTICE 'setval %  -> % (next % code)', rpad(r.seq, 22), v_next, r.prefix;
  END LOOP;

  SELECT coalesce(max((regexp_match(job_code, '^JOB_(\d+)$'))[1]::bigint), 0) + 1
    INTO v_next FROM job;
  PERFORM setval('seq_job_code', v_next, false);
  RAISE NOTICE 'setval %  -> %', rpad('seq_job_code', 22), v_next;

  SELECT coalesce(max((regexp_match(po_code, '^LPO_(\d+)$'))[1]::bigint), 0) + 1
    INTO v_next FROM purchase_order;
  PERFORM setval('seq_po_code', v_next, false);
  RAISE NOTICE 'setval %  -> %', rpad('seq_po_code', 22), v_next;

  -- The two master sequences, added 2026-12-30 with the master load.
  -- Exactly the same failure as the project one if they are skipped: the
  -- first customer anybody registers is minted CUS_000001, which a 2019
  -- customer already holds, and the save fails on cus_code's UNIQUE.
  --
  -- customer_contact has NO sequence and needs none -- the console mints
  -- its cus_mgr_seq per customer as a bare number and the regex it uses
  -- cannot see the legacy 'CUSMGR_000001' strings. See stage 2 section 2d.
  SELECT coalesce(max((regexp_match(cus_code, '^CUS_(\d+)$'))[1]::bigint), 0) + 1
    INTO v_next FROM customer;
  PERFORM setval('seq_customer_code', v_next, false);
  RAISE NOTICE 'setval %  -> %', rpad('seq_customer_code', 22), v_next;

  SELECT coalesce(max((regexp_match(tran_code, '^TRAN_(\d+)$'))[1]::bigint), 0) + 1
    INTO v_next FROM translator;
  PERFORM setval('seq_translator_code', v_next, false);
  RAISE NOTICE 'setval %  -> %', rpad('seq_translator_code', 22), v_next;
END $$;

-- Expected after a full load of the 2026-12-30 dump:
--   seq_customer_code      4835      seq_translator_code    3848
--
-- The project, job and PO figures depend on the export and are not
-- written down: the 2026-12-21 dump gave seq_job_code 88341, the
-- 2026-12-30 one gives a different number, and a stale expectation here
-- reads as a failure. What matters is that each is one PAST the highest
-- code of that prefix, which is what the loop computes.

-- ---------------------------------------------------------------------
-- The prefixes with no sequence at all
-- ---------------------------------------------------------------------
-- The dump carries one MPJ_000001 project, one MJB_000001 job and one
-- MPO_000001 purchase order. next_project_code() has no branch for
-- 'MPJ' and raises on an unknown prefix, so these three rows load fine
-- and read fine, and nobody can ever create a second one.
--
-- Left as it is deliberately: one row is not evidence of a business
-- line, and inventing a seventh sequence for it would be inventing a
-- seventh corp. Listed here so the next person finds the answer instead
-- of the symptom.
-- ---------------------------------------------------------------------
SELECT 'prefixes with no mint sequence' AS note, prj_code
  FROM project
 WHERE prj_code !~ '^(PRJ|LPJ|BPJ|WPJ|JPJ|TRJ)_\d+$'
 ORDER BY prj_code;


-- =====================================================================
-- 2. Reconciliation
-- =====================================================================

\echo ''
\echo '== 2.1 did every legacy row arrive =================================='
-- 'loaded' counts rows that are in BOTH staging and the live table, so a
-- row somebody created in NEOTMS after the load is never miscounted as
-- migrated. 'missing' is the number that should be explained, to the
-- row, by the reject log in 2.4.
SELECT 'customer' AS table,
       (SELECT count(*) FROM lktms_stg.custb_main)                            AS in_csv,
       (SELECT count(*) FROM customer c
         WHERE EXISTS (SELECT 1 FROM lktms_stg.custb_main s WHERE lktms_stg.lk_text(s.cus_code) = c.cus_code)) AS loaded,
       (SELECT count(*) FROM lktms_stg.custb_main s
         WHERE NOT EXISTS (SELECT 1 FROM customer c WHERE c.cus_code = lktms_stg.lk_text(s.cus_code)))         AS missing
UNION ALL
SELECT 'customer_contact',
       (SELECT count(*) FROM lktms_stg.custb_mgr),
       (SELECT count(*) FROM customer_contact cc
          JOIN customer c ON c.id = cc.customer_id
         WHERE EXISTS (SELECT 1 FROM lktms_stg.custb_mgr s
                        WHERE lktms_stg.lk_text(s.cus_code) = c.cus_code
                          AND lktms_stg.lk_text(s.cus_mgr_seq) = cc.cus_mgr_seq)),
       (SELECT count(*) FROM lktms_stg.custb_mgr s
         WHERE NOT EXISTS (SELECT 1 FROM customer_contact cc JOIN customer c ON c.id = cc.customer_id
                            WHERE c.cus_code = lktms_stg.lk_text(s.cus_code)
                              AND cc.cus_mgr_seq = lktms_stg.lk_text(s.cus_mgr_seq)))
UNION ALL
SELECT 'translator',
       (SELECT count(*) FROM lktms_stg.trantb_main),
       (SELECT count(*) FROM translator t
         WHERE EXISTS (SELECT 1 FROM lktms_stg.trantb_main s WHERE lktms_stg.lk_text(s.tran_code) = t.tran_code)),
       (SELECT count(*) FROM lktms_stg.trantb_main s
         WHERE NOT EXISTS (SELECT 1 FROM translator t WHERE t.tran_code = lktms_stg.lk_text(s.tran_code)))
UNION ALL
-- in_csv here is the number of legacy rows that CARRY weights, not the
-- 3,847 translators -- the 3,477 with an empty CAT 설정 table are left
-- without a row on purpose (stage 2 section 2f), so counting them as
-- missing would report a decision as a fault.
SELECT 'translator_cat_tool',
       (SELECT count(*) FROM lktms_stg.trantb_main s
         WHERE coalesce(lktms_stg.lk_num(s.tran_cat_0), 0) <> 0 OR coalesce(lktms_stg.lk_num(s.tran_cat_1), 0) <> 0
            OR coalesce(lktms_stg.lk_num(s.tran_cat_2), 0) <> 0 OR coalesce(lktms_stg.lk_num(s.tran_cat_3), 0) <> 0
            OR coalesce(lktms_stg.lk_num(s.tran_cat_4), 0) <> 0 OR coalesce(lktms_stg.lk_num(s.tran_cat_5), 0) <> 0
            OR coalesce(lktms_stg.lk_num(s.tran_cat_6), 0) <> 0),
       (SELECT count(*) FROM translator_cat_tool ct JOIN translator t ON t.id = ct.translator_id
         WHERE EXISTS (SELECT 1 FROM lktms_stg.trantb_main s WHERE lktms_stg.lk_text(s.tran_code) = t.tran_code)),
       NULL
UNION ALL
SELECT 'translator_rate',
       (SELECT count(*) FROM lktms_stg.trantb_lang),
       (SELECT count(*) FROM translator_rate r JOIN translator t ON t.id = r.translator_id
         WHERE EXISTS (SELECT 1 FROM lktms_stg.trantb_lang s
                        WHERE lktms_stg.lk_text(s.tran_code) = t.tran_code
                          AND lktms_stg.lk_text(s.tran_la_seq) = r.tran_la_seq)),
       (SELECT count(*) FROM lktms_stg.trantb_lang s
         WHERE NOT EXISTS (SELECT 1 FROM translator_rate r JOIN translator t ON t.id = r.translator_id
                            WHERE t.tran_code = lktms_stg.lk_text(s.tran_code)
                              AND r.tran_la_seq = lktms_stg.lk_text(s.tran_la_seq)))
UNION ALL
SELECT 'project',
       (SELECT count(*) FROM lktms_stg.prjtb_main),
       (SELECT count(*) FROM project p
         WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_main s WHERE s.prj_code = p.prj_code)),
       (SELECT count(*) FROM lktms_stg.prjtb_main s
         WHERE NOT EXISTS (SELECT 1 FROM project p WHERE p.prj_code = s.prj_code))
UNION ALL
SELECT 'job',
       (SELECT count(*) FROM lktms_stg.prjtb_job),
       (SELECT count(*) FROM job j
         WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_job s WHERE s.job_code = j.job_code)),
       (SELECT count(*) FROM lktms_stg.prjtb_job s
         WHERE NOT EXISTS (SELECT 1 FROM job j WHERE j.job_code = s.job_code))
UNION ALL
SELECT 'job_detail_linguistic',
       (SELECT count(*) FROM lktms_stg.prjtb_job),
       (SELECT count(*) FROM job_detail_linguistic d JOIN job j ON j.id = d.job_id
         WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_job s WHERE s.job_code = j.job_code)),
       NULL
UNION ALL
SELECT 'purchase_order',
       (SELECT count(*) FROM lktms_stg.prjtb_po),
       (SELECT count(*) FROM purchase_order po
         WHERE EXISTS (SELECT 1 FROM lktms_stg.po_code_map m WHERE m.loaded_code = po.po_code)),
       (SELECT count(*) FROM lktms_stg.po_code_map m
         WHERE NOT EXISTS (SELECT 1 FROM purchase_order po WHERE po.po_code = m.loaded_code))
UNION ALL
SELECT 'po_detail_linguistic',
       (SELECT count(*) FROM lktms_stg.prjtb_po),
       (SELECT count(*) FROM po_detail_linguistic d JOIN purchase_order po ON po.id = d.po_id
         WHERE EXISTS (SELECT 1 FROM lktms_stg.po_code_map m WHERE m.loaded_code = po.po_code)),
       NULL;

\echo ''
\echo '== 2.2 did the money survive ========================================'
-- Compared against the STAGING value put through the same converter, not
-- against the raw text: numeric(18,2) rounds, and a few thousand legacy
-- cells carry more than two decimals, so the raw sum is expected to
-- differ in the pennies. A difference here that is not pennies means a
-- row was dropped, and 2.1 will say which table.
SELECT 'job.job_price_sum' AS column,
       (SELECT sum(round(lktms_stg.lk_num(s.job_price_sum), 2))
          FROM lktms_stg.prjtb_job s JOIN job j ON j.job_code = s.job_code) AS staging,
       (SELECT sum(j.job_price_sum) FROM job j
         WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_job s WHERE s.job_code = j.job_code))
UNION ALL
SELECT 'job.job_price_ksum',
       (SELECT sum(round(lktms_stg.lk_num(s.job_price_ksum), 2))
          FROM lktms_stg.prjtb_job s JOIN job j ON j.job_code = s.job_code),
       (SELECT sum(j.job_price_ksum) FROM job j
         WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_job s WHERE s.job_code = j.job_code))
UNION ALL
SELECT 'purchase_order.po_price_ksum',
       (SELECT sum(round(lktms_stg.lk_num(s.po_price_ksum), 2))
          FROM lktms_stg.prjtb_po s
          JOIN lktms_stg.po_code_map m ON m.stg_id = s.stg_id
          JOIN purchase_order po ON po.po_code = m.loaded_code),
       (SELECT sum(po.po_price_ksum) FROM purchase_order po
         WHERE EXISTS (SELECT 1 FROM lktms_stg.po_code_map m WHERE m.loaded_code = po.po_code));

\echo ''
\echo '== 2.3 foreign keys that did not resolve ============================'
-- Every one of these is expected and was accepted in advance. What the
-- report is for is the SIZE of each: staff misses should be large (the
-- people have left), customer and translator misses should be zero or
-- near it, and a large customer number means the customer load has not
-- finished rather than that the projects are wrong.
--
-- As of 2026-12-30 this ETL loads the masters itself, so customer_id,
-- corp_id and translator_id are expected to be EXACTLY zero. Anything
-- else means a master section failed; read 2.1 first.
--
-- customer_contact_id is the one that is legitimately not zero -- 3,361
-- on the 2026-12-30 dump. Every one of them is a project naming a
-- CUS_MGR sequence that CUSTB_MGR does not contain: legacy had no
-- foreign key between the two, so a contact deleted years ago is still
-- named by the projects it was on. 3,345 of the 3,361 still carry the
-- person's name in project.cus_mgr_name, which is what that denormalised
-- column is for; the other 16 had no name in legacy either.
--
-- The staff columns are expected to be large and are explained by 2.3b.
-- If staff has not been loaded at all they are simply the full row
-- count, which is not a failure of this ETL -- staff does not come from
-- these dumps.
SELECT 'project.prj_mgr_id'   AS fk, count(*) FILTER (WHERE p.prj_mgr_id IS NULL) AS unresolved, count(*) AS total
  FROM project p WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_main s WHERE s.prj_code = p.prj_code)
UNION ALL
SELECT 'project.prj_pm_id', count(*) FILTER (WHERE p.prj_pm_id IS NULL), count(*)
  FROM project p WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_main s WHERE s.prj_code = p.prj_code)
UNION ALL
SELECT 'project.customer_id', count(*) FILTER (WHERE p.customer_id IS NULL), count(*)
  FROM project p WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_main s WHERE s.prj_code = p.prj_code)
UNION ALL
SELECT 'project.customer_contact_id', count(*) FILTER (WHERE p.customer_contact_id IS NULL), count(*)
  FROM project p WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_main s WHERE s.prj_code = p.prj_code)
UNION ALL
SELECT 'project.corp_id', count(*) FILTER (WHERE p.corp_id IS NULL), count(*)
  FROM project p WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_main s WHERE s.prj_code = p.prj_code)
UNION ALL
SELECT 'job.job_pm_id', count(*) FILTER (WHERE j.job_pm_id IS NULL), count(*)
  FROM job j WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_job s WHERE s.job_code = j.job_code)
UNION ALL
SELECT 'purchase_order.translator_id', count(*) FILTER (WHERE po.translator_id IS NULL), count(*)
  FROM purchase_order po WHERE EXISTS (SELECT 1 FROM lktms_stg.po_code_map m WHERE m.loaded_code = po.po_code)
UNION ALL
SELECT 'purchase_order.po_pm_id', count(*) FILTER (WHERE po.po_pm_id IS NULL), count(*)
  FROM purchase_order po WHERE EXISTS (SELECT 1 FROM lktms_stg.po_code_map m WHERE m.loaded_code = po.po_code);

\echo ''
\echo '== 2.3b which departed logins, and how much work they hold ==========='
-- The list to hand back for manual reassignment. Ordered by how much is
-- attached, because that is the order in which reassigning helps.
SELECT lktms_stg.lk_text(s.prj_pm) AS legacy_login,
       max(lktms_stg.lk_text(s.prj_pm_name)) AS legacy_name,
       count(*) AS projects
  FROM lktms_stg.prjtb_main s
 WHERE lktms_stg.lk_text(s.prj_pm) IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM staff st WHERE st.mgr_id = lktms_stg.lk_text(s.prj_pm))
 GROUP BY 1
 ORDER BY projects DESC;

\echo ''
\echo '== 2.4 rows the ETL declined to load, and why ========================'
SELECT stage, reason, count(*) AS rows
  FROM lktms_stg.etl_reject
 GROUP BY stage, reason
 ORDER BY rows DESC;

\echo ''
\echo '-- the individual rejects, in full (expect ~70 rows) --'
SELECT stage, legacy_tbl, stg_id, legacy_key, column_name, raw_value, reason
  FROM lktms_stg.etl_reject
 ORDER BY stage, legacy_tbl, stg_id;

\echo ''
\echo '== 2.5 cells the converters could not convert ========================'
-- A value that was present in legacy and is NULL in NEOTMS. Each of
-- these is a typo in the source, listed so it can be fixed by hand on
-- the screen that owns it -- the ETL will not guess a date.
SELECT 'PRJTB_MAIN' AS tbl, s.stg_id, s.prj_code AS legacy_key, c.col, c.raw
  FROM lktms_stg.prjtb_main s
 CROSS JOIN LATERAL (VALUES
        ('PRJ_SDAY', s.prj_sday), ('PRJ_EDAY', s.prj_eday), ('INV_DT', s.inv_dt)
      ) AS c(col, raw)
 WHERE lktms_stg.lk_text(c.raw) IS NOT NULL AND lktms_stg.lk_date(c.raw) IS NULL
UNION ALL
SELECT 'PRJTB_JOB', s.stg_id, s.job_code, c.col, c.raw
  FROM lktms_stg.prjtb_job s
 CROSS JOIN LATERAL (VALUES ('JOB_SDAY', s.job_sday), ('JOB_EDAY', s.job_eday)) AS c(col, raw)
 WHERE lktms_stg.lk_text(c.raw) IS NOT NULL AND lktms_stg.lk_date(c.raw) IS NULL
UNION ALL
SELECT 'PRJTB_PO', s.stg_id, s.po_code, c.col, c.raw
  FROM lktms_stg.prjtb_po s
 CROSS JOIN LATERAL (VALUES
        ('PO_SDAY', s.po_sday), ('PO_EDAY', s.po_eday),
        ('PO_MONEY_DAY', s.po_money_day), ('INV_DT', s.inv_dt)
      ) AS c(col, raw)
 WHERE lktms_stg.lk_text(c.raw) IS NOT NULL AND lktms_stg.lk_date(c.raw) IS NULL
 ORDER BY 1, 2;

\echo ''
\echo '-- numbers that did not convert (expect only COIN_RATE = WON) --'
SELECT 'coin_rate' AS col, s.coin_rate AS raw, count(*) AS rows
  FROM lktms_stg.prjtb_job s
 WHERE lktms_stg.lk_text(s.coin_rate) IS NOT NULL AND lktms_stg.lk_num(s.coin_rate) IS NULL
 GROUP BY 1, 2
UNION ALL
SELECT 'po_coin_rate', s.po_coin_rate, count(*)
  FROM lktms_stg.prjtb_po s
 WHERE lktms_stg.lk_text(s.po_coin_rate) IS NOT NULL AND lktms_stg.lk_num(s.po_coin_rate) IS NULL
 GROUP BY 1, 2
 ORDER BY rows DESC;

\echo ''
\echo '== 2.6 CAT analysis ================================================='
SELECT 'legacy says CAT_USE=Y'                       AS fact,
       count(*) FILTER (WHERE s.po_cat_use = 'Y')    AS rows
  FROM lktms_stg.prjtb_po s
UNION ALL
SELECT 'of those, carried no analysis -> loaded with the flag off',
       count(*) FROM lktms_stg.prjtb_po s
 WHERE s.po_cat_use = 'Y' AND lktms_stg.lk_vec(s.po_cat_word) IS NULL
UNION ALL
SELECT 'carried words but no weights -> loaded with all-zero weights',
       count(*) FROM lktms_stg.prjtb_po s
 WHERE lktms_stg.lk_vec(s.po_cat_word) IS NOT NULL
   AND lktms_stg.lk_vec(s.po_cat_mid) IS NULL
UNION ALL
SELECT 'vector present but not 7 elements -> rejected whole',
       count(*) FROM lktms_stg.prjtb_po s
 WHERE lktms_stg.lk_text(s.po_cat_word) IS NOT NULL
   AND lktms_stg.lk_vec(s.po_cat_word) IS NULL;

\echo ''
\echo '== 2.7 amounts worth a human look ==================================='
-- Not an ETL problem -- these are legacy data-entry errors that the ETL
-- is faithfully carrying across, and they dominate any total anybody
-- computes. A 35-billion-won purchase order is a slipped keyboard.
SELECT po.po_code, po.po_price_ksum, p.prj_code, po.po_tran_name
  FROM purchase_order po
  JOIN job j ON j.id = po.job_id
  JOIN project p ON p.id = j.project_id
 WHERE po.po_price_ksum > 1000000000
   AND EXISTS (SELECT 1 FROM lktms_stg.po_code_map m WHERE m.loaded_code = po.po_code)
 ORDER BY po.po_price_ksum DESC
 LIMIT 40;

\echo ''
\echo '== 2.8 state distribution as loaded ================================='
SELECT 'project.prj_state' AS column, p.prj_state AS value, count(*) AS rows
  FROM project p WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_main s WHERE s.prj_code = p.prj_code)
 GROUP BY 1, 2
UNION ALL
SELECT 'job.job_state', j.job_state, count(*)
  FROM job j WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_job s WHERE s.job_code = j.job_code)
 GROUP BY 1, 2
UNION ALL
SELECT 'purchase_order.po_approved', po.po_approved::text, count(*)
  FROM purchase_order po WHERE EXISTS (SELECT 1 FROM lktms_stg.po_code_map m WHERE m.loaded_code = po.po_code)
 GROUP BY 1, 2
UNION ALL
SELECT 'purchase_order.po_money_state', po.po_money_state, count(*)
  FROM purchase_order po WHERE EXISTS (SELECT 1 FROM lktms_stg.po_code_map m WHERE m.loaded_code = po.po_code)
 GROUP BY 1, 2
 ORDER BY 1, 3 DESC;

\echo ''
\echo '== 2.9 deleted rows ================================================='
SELECT 'project'        AS table, count(*) FILTER (WHERE p.deleted)  AS soft_deleted, count(*) AS total
  FROM project p WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_main s WHERE s.prj_code = p.prj_code)
UNION ALL
SELECT 'job', count(*) FILTER (WHERE j.deleted), count(*)
  FROM job j WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_job s WHERE s.job_code = j.job_code)
UNION ALL
SELECT 'purchase_order', count(*) FILTER (WHERE po.deleted), count(*)
  FROM purchase_order po WHERE EXISTS (SELECT 1 FROM lktms_stg.po_code_map m WHERE m.loaded_code = po.po_code);

\echo ''
\echo '-- live purchase orders hanging off a deleted job (legacy allowed it) --'
SELECT count(*) AS live_po_on_deleted_job
  FROM purchase_order po JOIN job j ON j.id = po.job_id
 WHERE j.deleted AND NOT po.deleted;

\echo ''
\echo '== 2.10 PM acceptance backfilled by stage 2 section 9 ================'
-- `accepted` should equal `pm_resolved` minus the deleted ones: every
-- live migrated project with a PM is accepted, dated its own start date.
--
-- `unanswered` is the queue these PMs would otherwise have faced on the
-- first morning. A non-zero value here with pm_resolved non-zero means
-- section 9 did not run or was rolled back -- NOT that it half-ran: the
-- row and the column are written in one transaction.
--
-- `answered_elsewhere` counts migrated projects carrying an acceptance
-- that is NOT the backfill -- a real answer given through the console on
-- top of a rehearsal load. Section 9 leaves those alone, so the number
-- should stay put across a re-run.
SELECT count(*) FILTER (WHERE p.prj_pm_id IS NOT NULL)                       AS pm_resolved,
       count(*) FILTER (WHERE p.prj_pm_id IS NOT NULL AND p.deleted)         AS pm_resolved_deleted,
       count(*) FILTER (WHERE p.acceptance_status = 1)                       AS accepted,
       count(*) FILTER (WHERE p.acceptance_status = 0)                       AS unanswered,
       count(*) FILTER (WHERE p.acceptance_status = -1)                      AS rejected,
       count(*) AS total
  FROM project p
 WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_main s WHERE s.prj_code = p.prj_code);

SELECT count(*) FILTER (WHERE a.created_by = 'lktms-etl')  AS backfilled,
       count(*) FILTER (WHERE a.created_by IS DISTINCT FROM 'lktms-etl') AS answered_elsewhere,
       min(a.created_at) FILTER (WHERE a.created_by = 'lktms-etl')::date AS earliest_backfill,
       max(a.created_at) FILTER (WHERE a.created_by = 'lktms-etl')::date AS latest_backfill
  FROM project_acceptance a
  JOIN project p ON p.id = a.project_id
 WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_main s WHERE s.prj_code = p.prj_code);

\echo ''
\echo '-- acceptances dated later than the migration (should be none) -------'
-- The date is the project's START date, so every backfilled row must
-- predate the load. One in the future means prj_sday did.
SELECT count(*) AS dated_after_today
  FROM project_acceptance a
 WHERE a.created_by = 'lktms-etl' AND a.created_at > now();

\echo ''
\echo '== 2.11 job VAT as stage 2 section 4 computed it ====================='
-- Every KRW job carries round(job_price_ksum * 0.1); every other
-- currency carries NULL. `krw_without_vat` must be 0 except for jobs
-- whose job_price_ksum itself is NULL, which is the next column along.
--
-- `mismatched` re-does the arithmetic against the figure
-- neotms_job_vat_effective() WOULD impute for the same row -- the first
-- argument is passed as NULL on purpose, because the function returns a
-- stored value unchanged and comparing it with itself would check
-- nothing. That imputed figure is what 정산, 청구 and the IMC/MICE
-- worksheets fall back to, so the two must agree to the won or a
-- migrated project's tax total changes depending on which screen asks.
SELECT coalesce(j.coin_code, '(null)')                                      AS coin,
       count(*)                                                            AS jobs,
       count(*) FILTER (WHERE j.job_price_vat IS NOT NULL)                  AS with_vat,
       count(*) FILTER (WHERE j.job_price_vat IS NULL
                          AND j.job_price_ksum IS NOT NULL)                 AS no_vat_but_priced,
       sum(j.job_price_vat)                                                 AS vat_total
  FROM job j
 WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_job s WHERE s.job_code = j.job_code)
 GROUP BY 1
 ORDER BY 2 DESC;

SELECT count(*) AS mismatched
  FROM job j
 WHERE EXISTS (SELECT 1 FROM lktms_stg.prjtb_job s WHERE s.job_code = j.job_code)
   AND j.job_price_vat IS NOT NULL
   AND j.job_price_vat <> neotms_job_vat_effective(NULL, j.job_price_ksum, j.coin_code);

\echo ''
\echo '== done. Read 2.1 and 2.2 first; everything else is detail. =========='
