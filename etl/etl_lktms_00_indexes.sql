-- =====================================================================
-- etl/etl_lktms_00_indexes.sql   (LKTMS -> NEOTMS, rev. 2026-12-30)
-- =====================================================================
-- OPTIONAL stage 0. Parks the search indexes for the duration of the
-- load. Run it before etl_lktms_01_staging.sql.
--
-- Stage 3 puts every index back, from the definitions recorded here, and
-- refuses to finish quietly if any are still missing. That is why the
-- restore lives in the mandatory stage rather than in a stage 4 that
-- somebody could skip: an index that never comes back is not an error
-- anywhere, it is just a search screen that got slow.
--
-- ## Why this exists
--
-- project / job / purchase_order carry 10 PGroonga indexes and 5 GIN
-- trigram indexes between them -- five on `project` alone. Those are
-- full-text structures, and maintaining them row by row through a
-- 397,027-row insert is most of the load's runtime, measured.
--
-- Rebuilding them once at the end, from the finished table, is the same
-- work done the fast way.
--
-- ## What it does NOT touch
--
-- Only `pgroonga` and `gin` indexes, never btree. The btree indexes
-- include every PRIMARY KEY and UNIQUE constraint, and the load depends
-- on them: ON CONFLICT (prj_code) DO NOTHING is what makes stage 2
-- re-runnable, and it needs the unique index to exist. Dropping those
-- would also mean the load could no longer detect the duplicate PO_CODEs
-- it exists to handle.
--
-- ## If you skip this file
--
-- Nothing breaks. The load is slower. Stage 3's restore finds no
-- recorded indexes and does nothing.
--
-- ## If the load fails after this file
--
-- The indexes are still recorded in lktms_stg.dropped_index, so stage 3
-- restores them on its own. To put them back WITHOUT finishing the load:
--
--   DO $$ DECLARE r record; BEGIN
--     FOR r IN SELECT ddl FROM lktms_stg.dropped_index LOOP EXECUTE r.ddl; END LOOP;
--   END $$;
--
-- Do not DROP SCHEMA lktms_stg while anything is recorded there and not
-- yet rebuilt -- that is the only copy of those definitions outside
-- db/001_schemas.sql.
-- =====================================================================

BEGIN;

SET LOCAL statement_timeout = 0;

CREATE SCHEMA IF NOT EXISTS lktms_stg;

-- Recorded with pg_get_indexdef() rather than copied out of
-- db/001_schemas.sql: a definition transcribed by hand is a definition
-- that can drift from the one actually in the database, and the whole
-- point is to put back exactly what was there.
DROP TABLE IF EXISTS lktms_stg.dropped_index;
CREATE TABLE lktms_stg.dropped_index AS
SELECT c.relname::text  AS index_name,
       t.relname::text  AS table_name,
       am.amname::text  AS access_method,
       pg_get_indexdef(c.oid) AS ddl,
       pg_relation_size(c.oid) AS bytes_before
  FROM pg_class c
  JOIN pg_index  i ON i.indexrelid = c.oid
  JOIN pg_class  t ON t.oid = i.indrelid
  JOIN pg_am    am ON am.oid = c.relam
  JOIN pg_namespace n ON n.oid = t.relnamespace
 WHERE n.nspname = 'public'
   AND t.relname IN ('project', 'job', 'purchase_order',
                     'job_detail_linguistic', 'po_detail_linguistic',
                     -- The master tables, added 2026-12-30 with the
                     -- master load: 3 PGroonga (customer.cus_name,
                     -- customer_contact.cus_mgr_name, translator.tran_name)
                     -- and 2 GIN trigram (translator.tran_phone,
                     -- tran_email).
                     --
                     -- Honestly: at 4,834 customers, 10,373 contacts and
                     -- 3,847 translators this saves seconds, not minutes
                     -- -- the measured win is all in the 370,000-row
                     -- project chain above. They are here for
                     -- consistency, so that "stage 0 parks the search
                     -- indexes" is true of everything this ETL writes
                     -- rather than of most of it, and so a later dump ten
                     -- times this size needs no edit.
                     'customer', 'customer_contact', 'translator',
                     'translator_rate')
   AND am.amname IN ('pgroonga', 'gin')
   -- Belt and braces. A GIN index can not currently back a constraint,
   -- but if one ever does, dropping it here would silently remove the
   -- constraint and stage 2 would load duplicates.
   AND NOT i.indisunique
   AND NOT i.indisprimary
   AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = c.oid);

COMMENT ON TABLE lktms_stg.dropped_index IS
  'Search indexes parked for the LKTMS load by db/etl_lktms_00_indexes.sql, with the exact '
  'pg_get_indexdef() needed to rebuild them. db/etl_lktms_03_finalise.sql rebuilds from this table '
  'and checks the result. Do not drop this table while a row in it has not been rebuilt.';

DO $$
DECLARE r record; n int := 0; total bigint := 0;
BEGIN
  FOR r IN SELECT index_name, table_name, access_method, bytes_before FROM lktms_stg.dropped_index
           ORDER BY table_name, index_name
  LOOP
    EXECUTE format('DROP INDEX IF EXISTS public.%I', r.index_name);
    n := n + 1;
    total := total + r.bytes_before;
    RAISE NOTICE 'parked %  on %  (%, %)',
                 rpad(r.index_name, 24), rpad(r.table_name, 16), r.access_method,
                 pg_size_pretty(r.bytes_before);
  END LOOP;
  RAISE NOTICE '% index(es) parked, % reclaimed. Stage 3 rebuilds them.', n, pg_size_pretty(total);
  IF n = 0 THEN
    RAISE NOTICE 'nothing to park -- already dropped, or this is not the NEOTMS schema.';
  END IF;
END $$;

COMMIT;

SELECT table_name, index_name, access_method, pg_size_pretty(bytes_before) AS was
  FROM lktms_stg.dropped_index
 ORDER BY table_name, index_name;
