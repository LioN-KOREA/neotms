-- =====================================================================
-- NEOTMS :: 003_index_pgroonga.sql
-- Korean substring search indexes. THE DEFAULT.
-- =====================================================================
--
-- Requires 002_extensions_pgroonga.sql. Apply EITHER this or
-- 003_index_pgbigm.sql, matching whichever extension was installed --
-- never both, since both index the same 13 columns and the second set
-- would be dead weight on every write.
--
-- Run after 003_index_common.sql. Order between the two does not matter
-- to PostgreSQL; it matters to the person reading a failure, because a
-- missing-extension error here is unambiguous and one in the middle of
-- 102 unrelated indexes is not.
--
-- =====================================================================
-- 1. Korean-text substring search (PGroonga)
--    Serves: the search box on the project list, job list, PO list,
--    customer list, translator list, staff list and both invoice screens.
--    Every one of these is LIKE '%term%' on an operator-chosen column
--    today, and the term is very often 2 Korean characters (삼성, 번역).
-- =====================================================================
--
-- THE OPERATOR CLASS IS THE WHOLE POINT OF THIS SECTION.
--   `USING pgroonga (col)` with no operator class builds an index that
--   serves PGroonga's own operators (&@~ and friends) and does NOT serve
--   LIKE. Since the application emits LIKE '%term%' -- deliberately, so
--   that the ~20 dbops modules and the legacy query shapes are unchanged
--   -- that index would be built, reported as healthy, never used, and
--   every search would be a sequential scan. Exactly the defect being
--   removed.
--
--   `pgroonga_text_regexp_ops_v2` is the class chosen here. PGroonga
--   documents three LIKE-capable classes; this one is picked over
--   `pgroonga_text_full_text_search_ops_v2` because full-text search
--   tokenises, so it can only match on token boundaries -- which means a
--   term that lands mid-token (a partial alphanumeric code, or a Korean
--   substring the tokeniser did not split there) silently misses rows.
--   The regexp class indexes for arbitrary substring matching, which is
--   what LIKE '%term%' actually means.
--
--   PGroonga rewrites `col LIKE '%KEYWORD%'` into `col %% 'KEYWORD'`
--   internally. The resulting plan is a Bitmap Index Scan WITH a Recheck
--   (the rewrite is approximate, so the recheck re-applies the real LIKE);
--   that recheck is normal and is not a sign the index is being ignored.
--   db/verify_search_pgroonga.sql asserts the plan is not a Seq Scan.
--
--   COLUMN TYPE: every column below is `text` in 001_schemas.sql. If any is
--   ever changed to varchar(n), PGroonga cannot use an index against it
--   and LIKE becomes a sequential search -- with no error and no plan
--   warning. This is the single sharpest edge in the file.
--
--   THE OPERATOR CLASS IS SCHEMA-QUALIFIED, and must stay that way.
--   002_extensions_common.sql installs PGroonga and pg_trgm `WITH SCHEMA
--   extensions`, following Supabase's own convention, so the operator
--   classes those extensions define live in `extensions` -- not in
--   `public`. An unqualified `pgroonga_text_regexp_ops_v2` is resolved
--   against the search_path, and a role whose search_path does not include
--   `extensions` gets:
--
--     ERROR: operator class "pgroonga_text_regexp_ops_v2" does not exist
--            for access method "pgroonga"
--
--   which reads as "PGroonga is broken / this class does not exist" and
--   says nothing whatsoever about the search_path. It is also the FIRST
--   statement in this file, so with ON_ERROR_STOP the whole index build
--   stops there. Qualifying the name removes the dependency outright:
--   this file then applies identically from psql, from the Supabase SQL
--   editor, from a migration runner, and over the pooler -- where a
--   session-level `SET search_path` would not reliably survive to the next
--   statement anyway (transaction mode hands out a different server
--   connection per transaction).

-- Core chain names
CREATE INDEX ix_prj_name_pgrn ON project USING pgroonga (prj_name extensions.pgroonga_text_regexp_ops_v2);
CREATE INDEX ix_job_name_pgrn ON job USING pgroonga (job_name extensions.pgroonga_text_regexp_ops_v2);
CREATE INDEX ix_po_name_pgrn ON purchase_order USING pgroonga (po_name extensions.pgroonga_text_regexp_ops_v2);
CREATE INDEX ix_cus_name_pgrn ON customer USING pgroonga (cus_name extensions.pgroonga_text_regexp_ops_v2);
CREATE INDEX ix_tran_name_pgrn ON translator USING pgroonga (tran_name extensions.pgroonga_text_regexp_ops_v2);

-- Denormalised *_NAME copies. These are maintained copies of the
-- authoritative *_id relationship (see the column comments in 002), and the
-- list screens search them directly rather than joining -- so they need
-- their own indexes or the denormalisation buys nothing.
CREATE INDEX ix_prj_mgr_name_pgrn ON project USING pgroonga (prj_mgr_name extensions.pgroonga_text_regexp_ops_v2);
CREATE INDEX ix_prj_pm_name_pgrn ON project USING pgroonga (prj_pm_name extensions.pgroonga_text_regexp_ops_v2);
CREATE INDEX ix_prj_cus_name_pgrn ON project USING pgroonga (cus_code_name extensions.pgroonga_text_regexp_ops_v2);
CREATE INDEX ix_prj_cus_mgr_pgrn ON project USING pgroonga (cus_mgr_name extensions.pgroonga_text_regexp_ops_v2);
CREATE INDEX ix_job_pm_name_pgrn ON job USING pgroonga (job_pm_name extensions.pgroonga_text_regexp_ops_v2);
CREATE INDEX ix_po_tran_name_pgrn ON purchase_order USING pgroonga (po_tran_name extensions.pgroonga_text_regexp_ops_v2);
CREATE INDEX ix_po_pm_name_pgrn ON purchase_order USING pgroonga (po_pm_name extensions.pgroonga_text_regexp_ops_v2);
CREATE INDEX ix_cus_mgr_name_pgrn ON customer_contact USING pgroonga (cus_mgr_name extensions.pgroonga_text_regexp_ops_v2);
CREATE INDEX ix_staff_name_pgrn ON staff USING pgroonga (mgr_name extensions.pgroonga_text_regexp_ops_v2);

-- Invoice screens search on the name snapshot held on the invoice itself,
-- not on the live customer/translator row.
CREATE INDEX ix_inv_cus_name_pgrn ON invoice_customer USING pgroonga (cus_name extensions.pgroonga_text_regexp_ops_v2);
CREATE INDEX ix_inv_tran_name_pgrn ON invoice_translator USING pgroonga (tran_name extensions.pgroonga_text_regexp_ops_v2);

-- NOT indexed: translator.tran_dup (the duplicate-check alias field). It is
-- substring-matched when registering a new vendor, but that happens a few
-- times a day against 310k rows -- not worth the write cost.
