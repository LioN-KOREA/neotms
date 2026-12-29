-- =====================================================================
-- NEOTMS :: 003_index_pgbigm.sql
-- Korean substring search indexes, ALTERNATIVE backend.
-- =====================================================================
--
-- Requires 002_extensions_pgbigm.sql -- READ ITS HEADER FIRST. Two
-- conditions decide whether this file is usable at all: pg_bigm needs
-- shared_preload_libraries (so it cannot run on Supabase), and its
-- operator class is documented for LIKE while the application emits
-- ILIKE. Both are spelled out there.
--
-- Apply EITHER this or 003_index_pgroonga.sql, never both: they index the
-- same 13 columns and the second set is dead weight on every write.
--
-- ---------------------------------------------------------------------
-- THE ILIKE PROBLEM, RESTATED WHERE THE INDEXES ARE
-- ---------------------------------------------------------------------
-- `searchClause` in NeotmsQuery.ts emits `column ILIKE :search`. The
-- indexes below use `gin_bigm_ops`, which pg_bigm documents as serving
-- `LIKE` (`~~`). If it does not also serve `~~*`, every index here is
-- built, reported healthy, and never used.
--
-- VERIFY ON A REAL INSTANCE before relying on this backend. Do not infer
-- it from the index existing, and do not infer it from `\d project`:
--
--   EXPLAIN ANALYZE SELECT id FROM project WHERE prj_name ILIKE '%삼성%';
--
-- A Bitmap Index Scan with a Recheck is correct. A Seq Scan means the
-- application cannot use these indexes as written, and the fix is a pair
-- of changes that must land together:
--
--   1. HERE: index the lowered expression instead of the column --
--        CREATE INDEX ix_prj_name_bigm ON project
--          USING gin (lower(prj_name) extensions.gin_bigm_ops);
--   2. IN THE APPLICATION: `searchClause` must emit
--        lower(column) LIKE lower(:search)
--      so the predicate matches the indexed expression exactly.
--
-- Half of that pair is worse than neither: a functional index with the
-- application still emitting ILIKE is an unused index, and a lowered
-- predicate with a plain column index is an unused index the other way
-- round. Note also that change 2 is NOT backend-neutral -- `lower(col)`
-- is an expression, and PGroonga's LIKE rewrite attaches to a bare
-- indexed column, so making the application emit it would require
-- 003_index_pgroonga.sql to grow matching functional indexes too.
--
-- ---------------------------------------------------------------------
-- COLUMN TYPE
-- ---------------------------------------------------------------------
-- Every column below is `text` in 001_schemas.sql, and must stay that
-- way. The varchar trap documented in 003_index_pgroonga.sql is not
-- PGroonga-specific: PostgreSQL resolves LIKE on varchar by casting to
-- text first, and `(col)::text` is an expression rather than the indexed
-- column, so no GIN operator class rescues it either.
--
-- ---------------------------------------------------------------------
-- The operator class is schema-qualified, and must stay that way
-- ---------------------------------------------------------------------
-- 002_extensions_pgbigm.sql installs pg_bigm `WITH SCHEMA extensions`, so
-- `gin_bigm_ops` lives in `extensions`, not `public`. Unqualified, it is
-- resolved against the search_path and fails on any role whose path does
-- not include that schema -- as "operator class does not exist for access
-- method gin", which says nothing about the search_path. Over a pooler in
-- transaction mode a session-level SET would not reliably survive to the
-- next statement anyway.
--
-- =====================================================================

-- Core chain names
CREATE INDEX ix_prj_name_bigm ON project USING gin (prj_name extensions.gin_bigm_ops);
CREATE INDEX ix_job_name_bigm ON job USING gin (job_name extensions.gin_bigm_ops);
CREATE INDEX ix_po_name_bigm ON purchase_order USING gin (po_name extensions.gin_bigm_ops);
CREATE INDEX ix_cus_name_bigm ON customer USING gin (cus_name extensions.gin_bigm_ops);
CREATE INDEX ix_tran_name_bigm ON translator USING gin (tran_name extensions.gin_bigm_ops);

-- Denormalised *_NAME copies
CREATE INDEX ix_prj_mgr_name_bigm ON project USING gin (prj_mgr_name extensions.gin_bigm_ops);
CREATE INDEX ix_prj_pm_name_bigm ON project USING gin (prj_pm_name extensions.gin_bigm_ops);
CREATE INDEX ix_prj_cus_name_bigm ON project USING gin (cus_code_name extensions.gin_bigm_ops);
CREATE INDEX ix_prj_cus_mgr_bigm ON project USING gin (cus_mgr_name extensions.gin_bigm_ops);
CREATE INDEX ix_job_pm_name_bigm ON job USING gin (job_pm_name extensions.gin_bigm_ops);
CREATE INDEX ix_po_tran_name_bigm ON purchase_order USING gin (po_tran_name extensions.gin_bigm_ops);
CREATE INDEX ix_po_pm_name_bigm ON purchase_order USING gin (po_pm_name extensions.gin_bigm_ops);
CREATE INDEX ix_cus_mgr_name_bigm ON customer_contact USING gin (cus_mgr_name extensions.gin_bigm_ops);
CREATE INDEX ix_staff_name_bigm ON staff USING gin (mgr_name extensions.gin_bigm_ops);

-- Invoice name snapshots
CREATE INDEX ix_inv_cus_name_bigm ON invoice_customer USING gin (cus_name extensions.gin_bigm_ops);
CREATE INDEX ix_inv_tran_name_bigm ON invoice_translator USING gin (tran_name extensions.gin_bigm_ops);

-- NOT indexed: translator.tran_dup (the duplicate-check alias field), for
-- the same reason as on the PGroonga side -- substring-matched a few times
-- a day against 310k rows, not worth the write cost.
