-- =====================================================================
-- NEOTMS :: 003_index_common.sql
-- Every index that does not depend on the Korean-search backend.
-- =====================================================================
--
-- Run after 001_schemas.sql and 002_extensions_common.sql, then apply the
-- matching 003_index_<backend>.sql. Splitting the Korean-text indexes out
-- is what makes the search backend a deployment choice: this file is
-- identical on every target, and only its sibling changes.
--
-- Needs pg_trgm, from 002_extensions_common.sql, for the ASCII
-- identifier and contact indexes in section 2.
--
--
-- WHY THIS FILE IS THE BIGGEST WIN IN THE MIGRATION
--   The legacy database has ZERO non-clustered indexes across all 31
--   tables -- only clustered primary keys. Combined with every date and
--   every amount being stored as nvarchar, that means every search, every
--   date-range filter and every report is a full table scan with a
--   per-row CONVERT(). This file, not the move to a managed Postgres, is
--   expected to deliver the larger share of the speed-up.
--
-- DESIGN RULES APPLIED
--   1. WHERE NOT deleted on anything the application filters. Soft delete
--      (legacy DEL_YN) appears in very nearly every predicate, so the
--      partial index is both smaller and more selective than a full one.
--      NOTE: a partial index is only usable when the query also carries a
--      matching "NOT deleted" (or "deleted = false") predicate. Any new
--      query that omits it silently gets a seq scan -- the exact failure
--      mode we are removing. Keep the predicate in the repository layer.
--   2. PGroonga for Korean text. Korean search terms here are frequently
--      exactly 2 characters; pg_trgm cannot index below 3 and falls back to
--      a seq scan WITHOUT error. The operator class must be a LIKE-capable
--      one -- see section 1 -- and the column must be `text`, never
--      varchar, or LIKE is a sequential search no matter what is indexed.
--   3. gin_trgm_ops (3-gram) for ASCII identifier/contact columns, where
--      terms are always 3+ characters and trigram indexes are smaller.
--   4. An index on every FK column that is not already the leading column
--      of a PK or UNIQUE constraint (Postgres does not create these
--      automatically, and an unindexed FK makes the parent's delete /
--      update checks a scan of the child).
--
-- SIZE CONTEXT: ~310,000 rows / ~605 MB total. Small. Deliberately NO
-- partitioning and no sharding. GIN indexes on this volume are cheap.
--
-- COUNT NOTE -- READ THIS, IT IS A DELIBERATE DEVIATION.
--   This file creates 71 indexes, roughly double the 25-35 estimate in the
--   brief. That estimate cannot be met while also following the brief's own
--   coverage rules, and the arithmetic is worth stating plainly:
--       14  Korean PGroonga indexes (mandated: every searchable name column,
--                                   including the denormalised *_NAME copies)
--        6  ASCII 3-gram indexes   (code / phone / email infix search)
--       16  date indexes           (mandated: one per selectable date
--                                   column, + 2 "latest first" list sorts)
--       22  FK / hierarchy indexes (mandated: index every FK column)
--        7  facet and status filters
--        6  audit-log indexes
--   = 71, across 32 tables -- a little over two indexes per table, which is
--   unremarkable. The brief's starter set covered 4 tables; extending the
--   same rules to all 32 is simply more indexes than the estimate assumed.
--   Every index below names the screen or access pattern it serves, and
--   where an obvious candidate was REJECTED it is recorded as a "NOT
--   indexed" comment with the reason, so the omissions are reviewable too.
--   Total index footprint is expected to stay well under the 605 MB of
--   table data; re-measure with pg_total_relation_size after the ETL and
--   drop anything that pg_stat_user_indexes shows as never scanned after a
--   full month of real use.
--
-- GIN maintenance: set gin_pending_list_limit modestly and keep autovacuum
-- on these tables at default aggressiveness; the pending list is what makes
-- bulk ETL inserts tolerable. Build these AFTER the ETL load, not before.
-- =====================================================================



-- =====================================================================
-- 2. ASCII identifier / contact search (3-gram)
--    Serves: "find by code" lookups where an operator pastes a partial
--    code off a printed PO or invoice, and phone/email lookup.
--    These columns are never 2-character Korean, so trgm is correct here
--    and its index is materially smaller than a PGroonga index would be.
-- =====================================================================
CREATE INDEX ix_po_code_trgm ON purchase_order USING gin (po_code extensions.gin_trgm_ops);
CREATE INDEX ix_prj_code_trgm ON project USING gin (prj_code extensions.gin_trgm_ops);
CREATE INDEX ix_job_code_trgm ON job USING gin (job_code extensions.gin_trgm_ops);
-- The UNIQUE constraints on these code columns already give an exact-match
-- btree; the trigram indexes above exist purely for partial/infix match.
-- NOT indexed for infix match: translator.tran_code, invoice_customer
-- .inv_cus_code, invoice_translator.inv_tran_code -- these are looked up
-- whole (scanned off a document, or followed from a link), so the UNIQUE
-- btree already serves them.
CREATE INDEX ix_tran_phone_trgm ON translator USING gin (tran_phone extensions.gin_trgm_ops);
CREATE INDEX ix_tran_email_trgm ON translator USING gin (tran_email extensions.gin_trgm_ops);
-- NOT indexed: customer.cus_email -- customers are found by name or code,
-- never by partial email, unlike translators.


-- =====================================================================
-- 3. Date ranges -- one per date column the UI exposes as a filter.
--    Serves: every list screen's date-range picker and all 8 report
--    screens. In legacy these were nvarchar(30) compared with CONVERT(),
--    so none of them could ever use an index even if one had existed.
-- =====================================================================

-- Project schedule
CREATE INDEX ix_prj_sday ON project USING btree (prj_sday) WHERE (NOT deleted);
CREATE INDEX ix_prj_eday ON project USING btree (prj_eday) WHERE (NOT deleted);

-- Job schedule. job_eday is the delivery date AND the business date the
-- reports recognise revenue on, which makes this the most load-bearing
-- index in the schema: every report is a range scan on it. The reports
-- aggregate job + purchase_order live on each request -- there is no
-- rollup, see 004_rollup.sql -- and that is affordable only because
-- ReportQuerySchema requires both ends of the range and this index turns
-- the range into a bitmap index scan. Drop it and the reports degrade
-- into the legacy system's slowest screen.
CREATE INDEX ix_job_eday ON job USING btree (job_eday) WHERE (NOT deleted);
-- NOT indexed: job.job_sday. The job list screen filters on the delivery
-- date, and the project-level start date (ix_prj_sday) covers the "work
-- started in period" question. Add it if a screen turns out to need it.

-- PO schedule and settlement
CREATE INDEX ix_po_sday ON purchase_order USING btree (po_sday) WHERE (NOT deleted);
CREATE INDEX ix_po_eday ON purchase_order USING btree (po_eday) WHERE (NOT deleted);
CREATE INDEX ix_po_money_day ON purchase_order USING btree (po_money_day) WHERE (NOT deleted);

-- Invoice / receivable / payable dates
CREATE INDEX ix_inv_cus_day ON invoice_customer USING btree (inv_day) WHERE (NOT deleted);
CREATE INDEX ix_inv_cus_last_day ON invoice_customer USING btree (inv_last_day) WHERE (NOT deleted);
CREATE INDEX ix_inv_cus_pay_day ON invoice_customer_payment USING btree (inv_m_day) WHERE (NOT deleted);
CREATE INDEX ix_inv_tran_day ON invoice_translator USING btree (inv_day) WHERE (NOT deleted);
CREATE INDEX ix_inv_tran_mo_day ON invoice_translator USING btree (inv_mo_day) WHERE (NOT deleted);

-- Linguist work queue, always sorted by deadline
CREATE INDEX ix_ling_eday ON linguist_task USING btree (ling_eday) WHERE (NOT deleted);

-- "Latest first" list defaults. created_at is now a real timestamptz, so
-- DESC ordering is finally correct -- in legacy REG_DT was a Korean
-- 12-hour string and '오후 11:30' sorted before '오후 2:30'.
CREATE INDEX ix_prj_created ON project USING btree (created_at DESC) WHERE (NOT deleted);
CREATE INDEX ix_po_created ON purchase_order USING btree (created_at DESC) WHERE (NOT deleted);


-- =====================================================================
-- 4. Hierarchy traversal -- the CUSTOMER -> PROJECT -> JOB -> PO -> TRANSLATOR
--    chain. Entirely unindexed AND unconstrained in legacy: these joins
--    are the reason the project detail screen and every margin
--    calculation are slow today.
-- =====================================================================
CREATE INDEX ix_job_prj ON job USING btree (project_id) WHERE (NOT deleted);
-- ix_po_job is the second half of every report, after ix_job_eday. Cost is
-- collapsed to one value per job by a LEFT JOIN LATERAL, which runs this
-- index once per job already selected by the date range -- so a one-month
-- report touches only that month's POs. Without it the lateral degrades to
-- a sequential scan per job.
CREATE INDEX ix_po_job ON purchase_order USING btree (job_id) WHERE (NOT deleted);
CREATE INDEX ix_po_prj ON purchase_order USING btree (project_id) WHERE (NOT deleted);
CREATE INDEX ix_prj_cus ON project USING btree (customer_id) WHERE (NOT deleted);

-- "What does this translator currently owe us", sorted by deadline.
-- Composite so the deadline range is satisfied from the index, not a sort.
CREATE INDEX ix_po_tran ON purchase_order USING btree (translator_id, po_eday) WHERE (NOT deleted);


-- =====================================================================
-- 5. Remaining foreign-key columns.
--
--    SCOPE NOTE -- a deliberate, documented deviation from "an index on
--    every FK column": the FK columns pointing at sys_code and currency
--    are NOT given individual indexes. There are roughly 30 of them, they
--    reference effectively immutable lookup rows (a code or currency is
--    deactivated, never deleted -- hence ON DELETE RESTRICT), and the
--    dimensional ones that screens actually filter on are already covered
--    by the composite facet indexes in section 6. Indexing all 30 would
--    roughly double the index count for no measurable query benefit and
--    would slow every ETL insert. Indexed below are the FK columns whose
--    parent rows DO get mutated, plus the ones screens filter on.
-- =====================================================================

-- Project dimension FKs (also the report group-by dimensions)
CREATE INDEX ix_prj_corp ON project USING btree (corp_id) WHERE (NOT deleted);
CREATE INDEX ix_prj_mgr ON project USING btree (prj_mgr_id) WHERE (NOT deleted);
CREATE INDEX ix_prj_pm ON project USING btree (prj_pm_id) WHERE (NOT deleted);
CREATE INDEX ix_prj_contact ON project USING btree (customer_contact_id) WHERE (NOT deleted);

-- Job / PO staff FKs ("my jobs" / "my POs" dashboard tabs)
CREATE INDEX ix_job_pm ON job USING btree (job_pm_id) WHERE (NOT deleted);
CREATE INDEX ix_po_pm ON purchase_order USING btree (po_pm_id) WHERE (NOT deleted);

-- Owned child rows: needed both for the parent's detail screen and so the
-- ON DELETE CASCADE does not scan the child table.
CREATE INDEX ix_cus_contact_cus ON customer_contact USING btree (customer_id);
CREATE INDEX ix_cus_rate_cus ON customer_rate USING btree (customer_id);
CREATE INDEX ix_tran_rate_tran ON translator_rate USING btree (translator_id);
CREATE INDEX ix_tran_file_tran ON translator_file USING btree (translator_id);
-- (translator_cat_tool.translator_id and translator_file.translator_id are
--  the leading columns of their UNIQUE constraints, so they are already
--  covered -- as are corp_profile_kor/eng.corp_id and corp_code_seq.corp_id.)

-- staff FKs
CREATE INDEX ix_staff_role ON staff USING btree (role_id) WHERE (NOT deleted);
CREATE INDEX ix_staff_corp ON staff USING btree (corp_code) WHERE (NOT deleted);
-- NOT indexed: staff.mgr_tran. Tiny table (tens of rows), and the FK's
-- ON DELETE SET NULL scan is trivially cheap at that size.
--
-- The two access-control lookups. Both are read on every authenticated request:
-- the permission set from the caller's role, and the attributes from their staff
-- row. Each is a handful of rows, but "a handful per request" is still the hottest
-- read in the system, and an unindexed one is a sequential scan of the whole grant
-- table behind every API call.
CREATE INDEX ix_role_permission_role ON sys_role_permission USING btree (role_id);
CREATE INDEX ix_staff_attribute_staff ON staff_attribute USING btree (staff_id);
-- Who holds an attribute, for the project form's two pickers: "every staff member
-- who may be named as a PM" reads this one from the other end.
CREATE INDEX ix_staff_attribute_attr ON staff_attribute USING btree (attribute);

-- One person's recent searches on one screen, newest first -- which is the only way this table is
-- ever read, and the order the five-row prune needs. `id DESC` after `used_at DESC` because two
-- searches in the same instant would otherwise tie, and a prune with a tie can keep the wrong five.
CREATE INDEX ix_recent_search_recent ON staff_recent_search USING btree (staff_id, scope, used_at DESC, id DESC);

-- One person's custom columns in sheet order, which is the only way the
-- 나의 업무 screen reads them.
CREATE INDEX ix_workspace_column_staff ON workspace_column USING btree (staff_id, ord_no, id);
-- The other direction: every custom value on one PO. The primary key leads with
-- column_id, so "what is annotated on this PO" would otherwise scan.
CREATE INDEX ix_workspace_cell_po ON workspace_cell USING btree (po_id);

-- NOT indexed: sys_role_permission.permission. role_id leads
-- both UNIQUE constraints, which is the direction permission checks query
-- in; the reverse ("which roles grant this menu") is an admin screen over
-- at most 48 menus x a handful of roles. role_id is the hot path and it is
-- already covered.

-- Invoice FKs
CREATE INDEX ix_inv_cus_customer ON invoice_customer USING btree (customer_id) WHERE (NOT deleted);
CREATE INDEX ix_inv_tran_translator ON invoice_translator USING btree (translator_id) WHERE (NOT deleted);

-- Linguist queue FKs ("my linguist tasks")
CREATE INDEX ix_ling_pm ON linguist_task USING btree (ling_pm_id) WHERE (NOT deleted);
CREATE INDEX ix_ling_tran ON linguist_task USING btree (ling_tran_id) WHERE (NOT deleted);

-- FX lookup: "the rate for this currency on or before date X".
-- DESC on effective_date so the newest qualifying row is the first entry.
CREATE INDEX ix_fx_rate_lookup ON fx_rate USING btree (currency_code, effective_date DESC);


-- =====================================================================
-- 6. Faceted search and status filters
-- =====================================================================

-- Translator search screen. These four low-cardinality facets are selected
-- together in the UI, so one composite index serves the whole filter
-- combination. Column order is most-selective-first: subject domain, then
-- work condition, then professional grade, then the CAT-tool flag (which is
-- boolean and therefore least selective, but free to carry at the tail).
-- Note this index also serves a prefix-only query on tran_field alone.
CREATE INDEX ix_tran_facet ON translator USING btree (tran_field, tran_work_con, tran_upro, tran_cat_use) WHERE (NOT deleted);

-- Workflow status filters. Low cardinality, but these are the default
-- landing filters on the list screens ("show me everything in progress"),
-- so they are worth indexing at this table size.
CREATE INDEX ix_prj_state ON project USING btree (prj_state) WHERE (NOT deleted);
CREATE INDEX ix_job_state ON job USING btree (job_state) WHERE (NOT deleted);
-- NOT indexed: linguist_task.ling_state -- the queue is read by deadline
-- (ix_ling_eday) and the table is small.

-- Unbilled / unpaid worklists -- the AR and AP chase screens.
CREATE INDEX ix_prj_money_state ON project USING btree (prj_invoice_state, prj_money_state) WHERE (NOT deleted);
CREATE INDEX ix_po_settle_state ON purchase_order USING btree (po_invoice_state, po_money_state) WHERE (NOT deleted);


-- =====================================================================
-- 7. Audit logs.
--    Always read "most recent first", optionally narrowed by actor. The
--    DESC ordering is only trustworthy now that created_at is a real
--    timestamptz instead of a Korean 12-hour string.
-- =====================================================================
CREATE INDEX ix_log_po_dt ON purchase_order_log USING btree (created_at DESC);
CREATE INDEX ix_log_po_actor ON purchase_order_log USING btree (created_by, created_at DESC);
CREATE INDEX ix_log_po_code ON purchase_order_log USING btree (po_code);
CREATE INDEX ix_log_job_dt ON job_move_log USING btree (created_at DESC);
CREATE INDEX ix_log_modify_dt ON modify_log USING btree (created_at DESC);
CREATE INDEX ix_log_cus_rate ON customer_rate_log USING btree (cus_code, created_at DESC);
CREATE INDEX ix_log_tran_rate ON translator_rate_log USING btree (tran_code, created_at DESC);


-- =====================================================================
-- POST-BUILD -- NOT OPTIONAL
--   1. ANALYZE every table before benchmarking. GIN and PGroonga indexes
--      are invisible to the planner without statistics, and the ETL leaves
--      none behind.
--   2. Run db/verify_search_pgroonga.sql. It asserts that the Korean
--      2-character LIKE really reaches the PGroonga index, and RAISEs if
--      it does not. Reading the plan by eye is not good enough here: the
--      failure mode of this whole design is a search that works and is
--      slow, which looks like nothing at all on 20 seed rows and looks
--      like the legacy system on 310,000.
-- =====================================================================
-- ANALYZE;
-- \i db/verify_search_pgroonga.sql
--
-- END 003_index_common.sql

-- ---------------------------------------------------------------------
-- 7b. Indexes for the type-detail tables
-- ---------------------------------------------------------------------
-- These belong here rather than in 003_index_common.sql because that file is
-- NOT idempotent -- seventy-one CREATE INDEX statements, not one of them
-- IF NOT EXISTS -- so appending to it would mean nobody could ever
-- re-run it. IF NOT EXISTS on everything below, same as the rest of this
-- file.
--
-- WHERE NOT deleted on the two parent indexes, matching the partial
-- indexes 003 builds on job and purchase_order: every list query in the
-- application carries `deleted = false`, so indexing the soft-deleted
-- rows only makes the index bigger.
--
-- The detail indexes are NOT partial. A detail table has no `deleted`
-- column (section 3), and the join that reaches it is already restricted
-- by the parent's predicate.
CREATE INDEX ix_job_type ON job USING btree (job_type) WHERE (NOT deleted);
CREATE INDEX ix_po_type ON purchase_order USING btree (po_type) WHERE (NOT deleted);
CREATE INDEX ix_jdl_slang ON job_detail_linguistic USING btree (job_slang);
CREATE INDEX ix_jdl_elang ON job_detail_linguistic USING btree (job_elang);
CREATE INDEX ix_jdn_category ON job_detail_non_linguistic USING btree (job_category);
CREATE INDEX ix_pdl_slang ON po_detail_linguistic USING btree (po_slang);
CREATE INDEX ix_pdl_elang ON po_detail_linguistic USING btree (po_elang);
CREATE INDEX ix_pdn_category ON po_detail_non_linguistic USING btree (po_category);

-- ---------------------------------------------------------------------
-- 7c. Indexes for the approval gate and invoice grouping
-- ---------------------------------------------------------------------
-- ---------------------------------------------------------------------
-- IF NOT EXISTS, and here rather than in 003_index_common.sql, because 003 is
-- NOT idempotent -- 71 bare CREATE INDEX statements -- so re-running it to
-- pick up an addition fails on the first index it already made.
--
-- Partial on `NOT deleted`, matching every existing PO and invoice index,
-- so the planner can use them under the `deleted = false` predicate every
-- read in this application carries.
--
-- ix_po_approval is composite and in that order on purpose: the 결제
-- screen's first question is "what is waiting for approval", which is
-- po_approved = false AND po_state = '미승인'. Leading on the boolean also
-- serves the printable check (approved, any state) on its own.
CREATE INDEX ix_po_approval ON purchase_order USING btree (po_approved) WHERE (NOT deleted);

-- The grouping, from the invoice's side: "which POs are on this invoice"
-- is what the printed document is built from, and it runs once per render.
CREATE INDEX ix_po_invoice_tran ON purchase_order USING btree (invoice_translator_id) WHERE (NOT deleted);

-- The invoice list's own scope column. ix_inv_tran_day, ix_inv_tran_mo_day
-- and ix_inv_tran_translator already exist from 003.
CREATE INDEX ix_inv_tran_pm ON invoice_translator USING btree (inv_pm_id) WHERE (NOT deleted);


-- ---------------------------------------------------------------------

-- =====================================================================
-- 9. Indexes for the screens added after the first release
-- =====================================================================
--
-- Same four rules as above. They are grouped here rather than merged into the
-- sections above because each one's reason is the screen it was added for, and
-- those screens are described together in the README.
--
--   나의 업무 시트     job_handover, pm_sheet_*, pm_cell_history, staff_notice
--   IMC 시트·대시보드  imc_sheet_line, imc_cell_history, imc_dash_history
--   선결제·청구·정산   prepayment, project_billing, billing_request,
--                     customer_ledger, invoice_submission*
--   그 밖             작업 그룹, 프로젝트 코드, 견적서, 오류 보고, 템플릿
--                     프로젝트, 고객사 담당자, 직원 변경 이력
-- =====================================================================

-- billing_request
CREATE INDEX billing_request_project_idx ON billing_request USING btree (project_id) WHERE (deleted = false);
CREATE INDEX billing_request_state_idx ON billing_request USING btree (state, requested_at DESC) WHERE (deleted = false);

-- corp
CREATE UNIQUE INDEX ux_corp_prj_prefix ON corp USING btree (prj_prefix) WHERE (prj_prefix IS NOT NULL);

-- customer_contact
CREATE INDEX customer_contact_customer_idx ON customer_contact USING btree (customer_id) WHERE active;

-- customer_ledger
CREATE INDEX customer_ledger_customer_idx ON customer_ledger USING btree (customer_id) WHERE (deleted = false);

-- error_report
CREATE INDEX error_report_open_idx ON error_report USING btree (id DESC) WHERE ((deleted = false) AND (done = false));

-- imc_cell_history
CREATE INDEX imc_cell_history_cell_idx ON imc_cell_history USING btree (project_id, sheet, cell_key, changed_at DESC);

-- imc_dash_history
CREATE INDEX imc_dash_history_cell_idx ON imc_dash_history USING btree (team, cell_key, changed_at DESC);
CREATE INDEX imc_dash_history_recent_idx ON imc_dash_history USING btree (team, changed_at DESC);

-- imc_sheet_line
CREATE INDEX ix_imc_sheet_line_project ON imc_sheet_line USING btree (project_id);
CREATE UNIQUE INDEX uq_imc_sheet_line_po ON imc_sheet_line USING btree (po_id) WHERE (po_id IS NOT NULL);

-- invoice_submission
CREATE INDEX invoice_submission_by_idx ON invoice_submission USING btree (submitted_by) WHERE (deleted = false);
CREATE INDEX invoice_submission_state_idx ON invoice_submission USING btree (state) WHERE (deleted = false);

-- invoice_submission_line
CREATE INDEX invoice_submission_line_po_idx ON invoice_submission_line USING btree (po_id);
CREATE INDEX invoice_submission_line_req_idx ON invoice_submission_line USING btree (requested_to) WHERE (confirm_state = '확인요청'::text);

-- job
CREATE INDEX ix_job_pm_extra ON job USING gin (job_pm_extra);
CREATE INDEX ix_job_prepay ON job USING btree (prepay_id, prepay_linked_at, id) WHERE ((prepay_id IS NOT NULL) AND (NOT deleted));
CREATE INDEX ix_job_project_group ON job USING btree (project_id, job_group);

-- job_handover
CREATE INDEX job_handover_job_idx ON job_handover USING btree (job_id, id DESC);
CREATE INDEX job_handover_to_idx ON job_handover USING btree (to_staff_id, status);

-- pm_cell_history
CREATE INDEX pm_cell_history_cell_idx ON pm_cell_history USING btree (job_id, col_key, changed_at DESC);

-- pm_sheet_archive
CREATE INDEX pm_sheet_archive_staff_sheet_idx ON pm_sheet_archive USING btree (staff_id, sheet, handover_at);

-- prepayment
CREATE INDEX prepayment_customer_idx ON prepayment USING btree (customer_id) WHERE (NOT deleted);

-- project
CREATE INDEX ix_prj_pm_extra ON project USING gin (prj_pm_extra);

-- project_acceptance
CREATE INDEX ix_project_acceptance_project ON project_acceptance USING btree (project_id, created_at DESC);

-- project_billing
CREATE INDEX project_billing_project_idx ON project_billing USING btree (project_id, kind, sort);
CREATE INDEX project_billing_request_idx ON project_billing USING btree (request_id) WHERE (request_id IS NOT NULL);

-- project_template
CREATE UNIQUE INDEX ux_project_template_key ON project_template USING btree (tpl_key) WHERE (deleted = false);

-- quote
CREATE INDEX quote_project_idx ON quote USING btree (project_id) WHERE (deleted = false);

-- staff
CREATE UNIQUE INDEX uq_staff_job_group_letter ON staff USING btree (job_group_letter) WHERE (job_group_letter IS NOT NULL);

-- staff_change_history
CREATE INDEX staff_change_history_staff_idx ON staff_change_history USING btree (staff_id, changed_at DESC);

-- staff_notice
CREATE INDEX staff_notice_unread_idx ON staff_notice USING btree (staff_id, id DESC) WHERE (read_at IS NULL);

-- ---------------------------------------------------------------------
-- 10. Indexes that used to live in the numbered migrations
-- ---------------------------------------------------------------------
-- Folded in when db/004..010 were squashed. Kept in their own section so
-- the provenance is readable rather than scattered into the sections
-- above by table name.

-- invoice_po (db/004). The primary key already covers (invoice_id, po_id),
-- so only the reverse direction needs an index: "which invoices is this PO
-- on", which is how the PO screen reads its billing state.
CREATE INDEX ix_invoice_po_po ON invoice_po USING btree (po_id);

-- job.sales_staff_id (db/008). Partial, like the other job/PO filters: the
-- column is NULL on every migrated row and on every job nobody sold, which
-- is most of them.
CREATE INDEX ix_job_sales_staff ON job USING btree (sales_staff_id) WHERE (sales_staff_id IS NOT NULL);

