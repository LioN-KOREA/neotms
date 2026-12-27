-- =====================================================================
-- NEOTMS :: 001_schemas.sql
-- The whole database structure, in one file. Run first, then 002, then 003.
-- =====================================================================
--
-- THIS FILE BUILDS A NEW DATABASE. It does not migrate an existing one,
-- and unlike 002 and 003 it is NOT re-runnable: the second run stops on
-- `relation "currency" already exists`. That is deliberate. CREATE TABLE
-- IF NOT EXISTS would let this file be pointed at a database that already
-- has a schema and report success while changing nothing -- including the
-- case where that schema is an OLDER version of this one, which is the
-- failure worth being loud about.
--
-- It is the second consolidation this schema has had. The first folded the
-- sixteen files that built the original structure (001_extensions through
-- 016_project_fields) into one. This one (2026-12-21) folds in the
-- fifty-six migrations that followed, which had the same problem again:
-- the shape of `purchase_order` could only be worked out by reading seven
-- files in order, and two pairs of them shared a number.
--
-- WHAT THE CONSOLIDATION DROPS, DELIBERATELY:
--
--   * THE DATA MIGRATIONS. Backfills, the PO state renames, the 분야
--     reclassification, the job-group and project-code renumbering, the
--     SY_ROLE_AUTH -> sys_role_permission translation. Against a fresh
--     database they match no rows, and an UPDATE that touches nothing is
--     worse than absent -- it reads as having run and been fine. They are
--     in git history, which is where a question about what happened to
--     production data belongs.
--   * THE ADD-THEN-DROP PAIRS. purchase_order.po_state and po_state_dt
--     (added, then removed by the approval redesign), translator_cat_tool
--     .cat_tool_id (added against an unseeded table, so never writable),
--     and the fourteen CHECK constraints that were dropped and re-added
--     each time a permission was introduced. Only the final shape is here.
--   * THE ROLLUP TEARDOWN, and the old `sys_role_auth` table it read.
--
-- HOW THIS FILE WAS BUILT, AND HOW TO CHECK IT
--   Every structure below was read back out of a database built by running
--   the old chain in order, so the file is a description of that database
--   rather than a retyping of the migrations. To re-verify after an edit:
--   build one database from the old chain and one from this file, and
--   compare columns, constraints, indexes, functions, views and comments.
--
-- THE SECTIONS, IN THE ORDER THEY MUST RUN:
--
--   1. EXTENSIONS       pgroonga and pg_trgm, in their own schema.
--   2. SEQUENCES        the document-code counters.
--   3. TABLES           all 65, with their table and column comments.
--   4. LATE FOREIGN KEYS  the three that cannot be inline.
--   5. VIEWS            fx_rate_latest and prepay_allocation.
--   6. FUNCTIONS        the 27 the application calls by name.
--   7. TRIGGERS         the three that keep the prepayment balances right.
--   8. INDEXES          all 118, including the PGroonga and trigram ones.
--
-- Tables come before the late foreign keys because two of those point in a
-- circle. Views come before functions because a LANGUAGE sql function is
-- parsed as it is created and one of them selects from prepay_allocation.
-- Indexes come last, several being partial on columns that only exist once
-- every table is there.
--
-- =====================================================================

-- =====================================================================
-- 1. EXTENSIONS
-- =====================================================================
--
-- HOW TO RUN THIS
--   psql, not the Data API. The Aurora variant could not run this file at
--   all without a bastion or a custom resource, because the RDS Data API
--   rejects a payload containing more than one statement and the cluster
--   sat in an isolated subnet. Here it is:
--
--     export NEOTMS_DB_PASSWORD=...      # from Secrets Manager
--     PGPASSWORD=$NEOTMS_DB_PASSWORD psql \
--       -h aws-0-ap-northeast-2.pooler.supabase.com -p 6543 \
--       -U postgres.<project-ref> -d postgres -f db/001_schemas.sql
--
--   Use the exact host from the dashboard's Connect dialog; it is not
--   derivable from the region (the leading index is assigned per project).
--
-- PRE-BUILD CHECK (blocking):
--   PGroonga availability MUST be confirmed on the project before anything
--   is built on top of it:
--       SELECT * FROM pg_available_extensions WHERE name = 'pgroonga';
--   PGroonga is a first-class Supabase extension, so this is a check rather
--   than a risk - but it is NOT available on vanilla RDS/Aurora, which is
--   precisely why this file differs from its counterpart on the other
--   branch. If it is ever missing, STOP: the Korean search strategy in
--   003_indexes.sql has no fallback that works at two characters.
--   Do not silently substitute pg_trgm -- see below.
--
-- =====================================================================

-- ---------------------------------------------------------------------
-- The `extensions` schema, and why it matters here
-- ---------------------------------------------------------------------
-- Supabase keeps extensions out of `public` by convention, and its own
-- documentation installs PGroonga with `WITH SCHEMA extensions`. Doing the
-- same keeps `public` holding only this application's tables.
--
-- The consequence is a search_path dependency: the operators PGroonga
-- defines (`&@~`, `%%`) and the operator CLASSES the indexes in
-- 003_indexes.sql name all live in that schema, not in `public`.
--
-- 003_indexes.sql therefore SCHEMA-QUALIFIES every operator class
-- (`extensions.pgroonga_text_regexp_ops_v2`). This is not defensive
-- styling; applying these files to a PGroonga-enabled Postgres whose role
-- search_path did not include `extensions` failed on the very first index
-- with:
--
--   ERROR: operator class "pgroonga_text_regexp_ops_v2" does not exist
--          for access method "pgroonga"
--
-- which reads as "PGroonga is broken" and mentions nothing about the
-- search_path. Qualifying removes the dependency rather than documenting
-- it, and matters especially over the pooler, where a session-level
-- `SET search_path` is not guaranteed to survive to the next statement.
--
-- The OPERATORS are a separate matter and are NOT qualified anywhere,
-- because nothing in this project names one: the application emits plain
-- `LIKE` and PGroonga rewrites it internally (see below), so there is no
-- `%%` or `&@~` token for the parser to resolve. If a future query ever
-- spells an operator out by hand, it needs `extensions` on the search_path
-- or an OPERATOR(extensions.%%) form.
CREATE SCHEMA IF NOT EXISTS extensions;

-- ---------------------------------------------------------------------
-- PGroonga. REQUIRED for Korean text search.
-- ---------------------------------------------------------------------
-- Korean search terms in LKTMS are very frequently exactly 2 characters
-- (삼성, 번역, 계약 ...). pg_trgm's GIN operator class cannot index a
-- pattern shorter than 3 characters: the LIKE '%ab%' predicate produces no
-- indexable trigram key, the index is skipped, and the planner falls back
-- to a sequential scan WITHOUT raising any error. That silent fallback is
-- exactly the legacy performance defect we are here to remove.
--
-- PGroonga rather than pg_bigm, which is what the Aurora variant used:
-- pg_bigm needs an entry in shared_preload_libraries, which on a managed
-- Supabase project is not ours to set. PGroonga needs no preload, is
-- shipped and supported by Supabase, and is a strictly stronger tool - it
-- tokenises CJK text properly instead of taking every 2-character window,
-- so the index is smaller and the recheck cheaper.
--
-- The property this project depends on is PGroonga's LIKE rewrite: it
-- converts `column LIKE '%KEYWORD%'` into `column %% 'KEYWORD'`
-- internally, which means the search layer in NeotmsQuery.ts keeps
-- emitting ordinary LIKE and the ~20 dbops modules are untouched.
-- Two conditions on that, both load-bearing:
--
--   1. THE COLUMN MUST BE `text`, NOT `varchar`. LIKE on a varchar column
--      is ALWAYS a sequential search - silently, with the index sitting
--      there unused. Every searched column in 002_tables.sql is `text` for
--      this reason, and a test parses the schema to keep it that way.
--
--      The mechanism, since "PGroonga cannot index varchar" invites the
--      reasonable-sounding fix of using a varchar operator class instead:
--      PGroonga DOES ship `pgroonga_varchar_regexp_ops_v2`, and an index
--      built with it on a varchar column is created without complaint. It
--      still is not used, because PostgreSQL resolves `LIKE` on varchar by
--      casting first - the plan reads
--
--        Seq Scan on t
--          Filter: ((name)::text ~~ '%삼성%'::text)
--
--      and that `(name)::text` is an expression, not the indexed column, so
--      there is nothing for the rewrite to attach to. Measured, not
--      inferred: 30,000 rows, index present, ANALYZEd, Seq Scan anyway.
--      Changing a column to varchar(n) re-creates the legacy defect, and no
--      choice of operator class rescues it.
--   2. The index must use a LIKE-capable operator class
--      (`pgroonga_text_regexp_ops_v2` here; see 003_indexes.sql).
--      The default class does not serve LIKE.
CREATE EXTENSION IF NOT EXISTS pgroonga WITH SCHEMA extensions;

-- ---------------------------------------------------------------------
-- pg_trgm. ASCII identifier and contact columns only.
-- ---------------------------------------------------------------------
-- po_code, prj_code, job_code, phone, email - terms always longer than 3
-- characters. Trigram indexes are materially smaller than the equivalent
-- full-text index on the same column, and pg_trgm gives us similarity()
-- for fuzzy ranking.
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

-- ---------------------------------------------------------------------
-- What is deliberately NOT here: aws_s3 / aws_commons
-- ---------------------------------------------------------------------
-- The Aurora variant installed both, for one reason: the RDS Data API
-- caps a single result set at 1 MiB, so any report export larger than
-- that had to leave the database through aws_s3.query_export_to_s3() and
-- be collected from an SSE-KMS bucket. That dragged in an IAM role on the
-- cluster, a KMS key, and a key policy - all of it machinery to work
-- around a transport limit.
--
-- Over a socket there is no such cap, and these extensions do not exist
-- outside RDS anyway. A large report is now rendered by the Lambda and, if
-- it exceeds the 6MB response payload, written to the export bucket by the
-- FUNCTION and handed back as a presigned URL. No database involvement.

-- ---------------------------------------------------------------------
-- Statement timeout, set on the ROLE rather than per session
-- ---------------------------------------------------------------------
-- A runaway query is the legacy system's signature failure, and the
-- backstop against it has to be set here rather than in the application.
-- In transaction mode the pooler returns the server connection to the
-- pool at COMMIT, so session-level state does not survive: a `SET
-- statement_timeout` issued by the function applies to that transaction
-- and is then lost, and a `SET` outside a transaction may not even land on
-- the connection the next statement gets. ALTER ROLE persists in the
-- catalogue, so every backend picks it up at login regardless.
--
-- 30 seconds, matched to the function's own 29-second timeout: a statement
-- the caller can no longer receive should not keep burning database CPU.
-- Run as a superuser/owner; harmless to re-run.
ALTER ROLE postgres SET statement_timeout = '30s';

-- ---------------------------------------------------------------------
-- Post-install verification. Expect 2 rows.
-- ---------------------------------------------------------------------
-- SELECT extname, extversion FROM pg_extension
--  WHERE extname IN ('pgroonga','pg_trgm')
--  ORDER BY extname;
--
-- Smoke-test that PGroonga really indexes a 2-character Korean term.
-- Run AFTER 003_indexes.sql. The plan MUST be a Bitmap Index Scan with a
-- Recheck, not a Seq Scan -- see db/verify_search.sql, which asserts
-- this and fails loudly rather than leaving it to be read by eye:
-- EXPLAIN ANALYZE SELECT id FROM project WHERE prj_name LIKE '%삼성%';


-- =====================================================================

-- 2. SEQUENCES
-- =====================================================================
--
-- WHY THESE EXIST
--   Every entity in the revenue chain carries a human-readable natural key
--   that is printed on documents and quoted to customers and translators:
--   customer.cus_code, project.prj_code, job.job_code,
--   purchase_order.po_code (e.g. LPO_149817) and translator.tran_code
--   (e.g. TRAN_xxxxxx). These are NOT the primary keys -- the PK is a
--   surrogate bigint -- but they are externally visible and must never be
--   regenerated for an existing row.
--
--   Legacy generated them in application code: SELECT the current maximum,
--   add one, INSERT. That is a lost-update race. Two PMs creating a PO in
--   the same second get the same PO_CODE, and because PRJTB_PO had no
--   unique constraint on PO_CODE, legacy had no backstop either -- the
--   second write simply produced a duplicate code on a real purchase
--   order. A sequence removes the race: nextval is atomic, never hands the
--   same value out twice, and the UNIQUE constraint declared in
--   002_tables.sql is the second line of defence.
--
--   A sequence deliberately has gaps. A rolled-back INSERT consumes a
--   value and does not give it back, so codes are not contiguous. That is
--   correct and must not be "fixed": making codes contiguous requires
--   serialising every create, and a missing code number is not a missing
--   document.
--
-- ---------------------------------------------------------------------
-- MANDATORY ETL STEP
--
--   These sequences start at 1, which WILL collide with migrated legacy
--   codes. After the ETL loads the legacy rows, every sequence must be
--   advanced past the highest numeric suffix already present, e.g.
--
--     SELECT setval('seq_po_code', (
--       SELECT COALESCE(MAX(NULLIF(regexp_replace(po_code, '\D', '', 'g'), ''))::bigint, 0) + 1
--         FROM purchase_order), false);
--
--   Skipping this does not corrupt anything - the UNIQUE constraint turns
--   it into a failed INSERT - but it fails every create until someone
--   works out why, so it belongs in the ETL runbook rather than in
--   somebody's memory.
-- ---------------------------------------------------------------------
-- =====================================================================

SELECT setval('seq_customer_code', 100000);
SELECT setval('seq_invoice_tran_code', 100000);
SELECT setval('seq_job_code', 100000);
SELECT setval('seq_po_code', 250000);
SELECT setval('seq_prepay_code', 250000);
SELECT setval('seq_project_code', 100000);
SELECT setval('seq_project_code_bpj', 100000);
SELECT setval('seq_project_code_jpj', 100000);
SELECT setval('seq_project_code_lpj', 100000);
SELECT setval('seq_project_code_trj', 100000);
SELECT setval('seq_project_code_wpj', 100000);
SELECT setval('seq_translator_code', 100000);
CREATE SEQUENCE IF NOT EXISTS job_group_seq AS bigint START WITH 6000 INCREMENT BY 1 MINVALUE 6000 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS seq_customer_code AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS seq_invoice_tran_code AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS seq_job_code AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS seq_po_code AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS seq_prepay_code AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS seq_project_code AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS seq_project_code_bpj AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS seq_project_code_jpj AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS seq_project_code_lpj AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS seq_project_code_trj AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS seq_project_code_wpj AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS seq_translator_code AS bigint START WITH 1 INCREMENT BY 1 NO CYCLE;


-- =====================================================================
-- 3. TABLES
-- =====================================================================
--
-- One table per sub-banner, each followed by its COMMENT ON statements.
-- Those comments are not decoration -- they are what the next person reads
-- instead of this file, and `\d+` prints them.
--
-- ---------------------------------------------------------------------
-- DELIBERATELY NOT MIGRATED -- decision record
-- ---------------------------------------------------------------------
--   1. TRANTB_MAIN_TEMP  -> dropped, no NEOTMS equivalent. It was a
--      staging table for a registration screen that posted twice.
--   2. COINTB_LOG        -> dropped, replaced by fx_rate. The legacy table
--      logged a rate per edit rather than per day, so it cannot answer
--      "what was the rate on the 3rd".
--   3. SY_MGR.MGR_PASS   -> column NEVER migrated. Authentication belongs
--      to the account system; see COMMENT ON staff.
--

-- =====================================================================
-- SECTION 1 -- currency, FX, corporate entities
-- =====================================================================

-- ---------------------------------------------------------------------
-- currency
-- ---------------------------------------------------------------------

CREATE TABLE currency (
  id          bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  coin_code   varchar(20) NOT NULL UNIQUE,
  coin_name   text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz,
  created_by  text,
  created_ip  inet
);

COMMENT ON TABLE currency IS
  'Currency lookup. Legacy COINTB_MAIN ("COIN" = currency in LKTMS naming). Referenced by every monetary row '
  'via coin_code.';
COMMENT ON COLUMN currency.coin_code IS
  'Legacy COINTB_MAIN.COIN_CODE. Natural key, referenced by FK from '
  'job/purchase_order/customer/translator/invoice tables. ISO-4217 codes are 3 characters, but the legacy '
  'column is nvarchar(20) and may contain non-ISO house codes, so the width is kept at 20 and NO length CHECK '
  'is applied until the ETL has profiled the actual distinct values.';
COMMENT ON COLUMN currency.coin_name IS
  'Legacy COIN_NAME. Display name, usually Korean.';
COMMENT ON COLUMN currency.created_by IS
  'Who created the row. ''neotms-seed'' marks a row inserted by db/002_initial_seeding.sql rather than by the ETL '
  'or by a user -- these are the seven currencies the console''s hardcoded COIN_CODES list can submit (plus '
  'retired CNY, kept only as a possible parent row), seeded because every *_coin / coin_code column is a '
  'restricting foreign key onto this table and all five registration forms default to ''KRW''. A NULL here on a '
  'currency row means the ETL loaded it from legacy COINTB_MAIN.';

-- ---------------------------------------------------------------------
-- fx_rate
-- ---------------------------------------------------------------------
-- fx_rate  (NEW -- no legacy equivalent; replaces COINTB_LOG)

CREATE TABLE fx_rate (
  id              bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  currency_code   varchar(3) NOT NULL,
  effective_date  date NOT NULL,
  rate            numeric(18,6) NOT NULL,
  source          text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_fx_rate_ccy_date UNIQUE (currency_code, effective_date),
  CONSTRAINT fx_rate_currency_code_check CHECK (((currency_code)::text ~ '^[A-Z]{3}$'::text)),
  CONSTRAINT fx_rate_rate_check CHECK ((rate > (0)::numeric))
);

COMMENT ON TABLE fx_rate IS
  'Dated FX rate table. NEW in NEOTMS; fixes the legacy defect of a single global rate with no effective date, '
  'which made every historical report irreproducible. One row per currency per business day. Populated by the '
  'scheduled rate-fetcher Lambda (lambdas/neotms/nodejs/fxrate.ts) from the Korea Export-Import Bank open API. '
  'This is now a LIVE INPUT to reporting, not merely a reference series -- see the fx_rate_latest view.';
COMMENT ON COLUMN fx_rate.currency_code IS
  'ISO-4217 alphabetic code. This is a NEW table fully under our control, so the 3-character business rule IS '
  'enforced here by CHECK -- unlike currency.coin_code, which must stay permissive for the ETL.';
COMMENT ON COLUMN fx_rate.effective_date IS
  'Business date the rate applies to, in KST. The upstream publishes one table per business day, so weekends '
  'and holidays simply have no row and the newest row stays newest. For a SETTLED transaction the rate actually '
  'used is captured on the transaction itself (job.coin_rate, purchase_order.po_coin_rate) and this table is '
  'not consulted; for an OPEN one, fx_rate_latest IS the figure.';
COMMENT ON COLUMN fx_rate.rate IS
  'Units of KRW per 1 unit of currency_code. numeric(18,6): six decimals, because low-value currencies (JPY, '
  'VND) need them.';
COMMENT ON COLUMN fx_rate.source IS
  'Provenance of the quote. ''koreaexim'' for the scheduled fetcher, ''manual'' for an operator override. Free text '
  'on purpose. A manual row wins over an API row for the same day only by being inserted later with a later '
  'created_at -- fx_rate_latest orders by effective_date alone, so an override for a day that already has a '
  'quote must UPDATE it rather than insert a second one. uq_fx_rate_ccy_date enforces that.';

-- ---------------------------------------------------------------------
-- corp
-- ---------------------------------------------------------------------

CREATE TABLE corp (
  id          bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  corp_code   text NOT NULL UNIQUE,
  corp_name   text,
  active      boolean NOT NULL DEFAULT true,
  deleted     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz,
  created_by  text,
  created_ip  inet,
  prj_prefix  text,
  prj_order   integer
);

COMMENT ON TABLE corp IS
  'Legal entity / billing company of the agency group. Legacy CORPTB_MAIN. A project is booked to one corp, '
  'which decides which letterhead and bank details appear on the invoice (see corp_profile_kor / '
  'corp_profile_eng).';
COMMENT ON COLUMN corp.corp_code IS
  'Legacy CORPTB_MAIN.CORP_CODE. Natural key, externally visible on issued documents.';
COMMENT ON COLUMN corp.active IS
  'Legacy STATE (Y/N).';
COMMENT ON COLUMN corp.prj_prefix IS
  '프로젝트 코드 앞 세 글자 (db/032). 법인을 고르면 next_project_code(prj_prefix) 로 코드를 만든다. NULL = 프로젝트 등록창에 나오지 않는 법인.';
COMMENT ON COLUMN corp.prj_order IS
  '프로젝트 등록창 법인 목록 순서 (db/032).';

-- ---------------------------------------------------------------------
-- corp_profile_kor
-- ---------------------------------------------------------------------

CREATE TABLE corp_profile_kor (
  id               bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  corp_id          bigint NOT NULL UNIQUE REFERENCES corp (id) ON DELETE CASCADE,
  corp_kor_name    text,
  corp_kor_no      text,
  corp_kor_ceo     text,
  corp_kor_phone   text,
  corp_kor_fax     text,
  corp_kor_email   text,
  corp_kor_hphone  text,
  corp_kor_zip     text,
  corp_kor_addr    text,
  corp_kor_bank    text,
  corp_kor_bank_h  text,
  corp_kor_acc     text,
  corp_kor_paypal  text,
  tax_code         text,
  deleted          boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz,
  created_by       text,
  created_ip       inet
);

COMMENT ON TABLE corp_profile_kor IS
  'Korean-language letterhead/remittance profile for a corp. Legacy CORPTB_KOR, which was keyed on CORP_CODE '
  'alone (one profile per corp) -- the UNIQUE on corp_id preserves that. Owned child of corp, hence ON DELETE '
  'CASCADE. ETL NOTE: the legacy chain has no FKs, so orphan profiles pointing at missing CORPTB_MAIN rows must '
  'be reconciled before this FK will validate.';
COMMENT ON COLUMN corp_profile_kor.corp_kor_no IS
  'Business registration number (사업자등록번호). Kept as text -- it is formatted with hyphens on printed invoices.';
COMMENT ON COLUMN corp_profile_kor.corp_kor_hphone IS
  'Legacy CORP_KOR_HPHONE. Mobile ("hand phone") number, as opposed to corp_kor_phone (landline).';
COMMENT ON COLUMN corp_profile_kor.corp_kor_bank_h IS
  'Legacy CORP_KOR_BANK_H. Account holder name (예금주) on the bank account in corp_kor_acc. The "_H" suffix is '
  '"holder" -- inferred from the nvarchar(20) width and its pairing with corp_kor_bank/corp_kor_acc; '
  'UNCONFIRMED.';
COMMENT ON COLUMN corp_profile_kor.tax_code IS
  'Legacy TAX_CODE. Tax treatment classification for invoices issued by this corp. Left as unconstrained text: '
  'it is a code-table value but legacy data may contain retired codes absent from sys_code.';

-- ---------------------------------------------------------------------
-- corp_profile_eng
-- ---------------------------------------------------------------------

CREATE TABLE corp_profile_eng (
  id               bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  corp_id          bigint NOT NULL UNIQUE REFERENCES corp (id) ON DELETE CASCADE,
  corp_eng_name    text,
  corp_eng_no      text,
  corp_eng_ceo     text,
  corp_eng_phone   text,
  corp_eng_fax     text,
  corp_eng_email   text,
  corp_eng_hphone  text,
  corp_eng_zip     text,
  corp_eng_addr    text,
  corp_eng_bank    text,
  corp_eng_bank_h  text,
  corp_eng_acc     text,
  corp_eng_paypal  text,
  tax_code         text,
  deleted          boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz,
  created_by       text,
  created_ip       inet
);

COMMENT ON TABLE corp_profile_eng IS
  'English-language letterhead/remittance profile for a corp, used on invoices to overseas customers and on POs '
  'to overseas translators. Legacy CORPTB_ENG, same shape as CORPTB_KOR. Owned child of corp, ON DELETE '
  'CASCADE. ETL NOTE: orphan rows must be reconciled before this FK will validate.';
COMMENT ON COLUMN corp_profile_eng.corp_eng_bank_h IS
  'Account holder name on corp_eng_acc. See corp_profile_kor.corp_kor_bank_h -- same unconfirmed "_H" = holder '
  'inference.';
COMMENT ON COLUMN corp_profile_eng.tax_code IS
  'Legacy TAX_CODE. See corp_profile_kor.tax_code.';

-- ---------------------------------------------------------------------
-- corp_code_seq
-- ---------------------------------------------------------------------

CREATE TABLE corp_code_seq (
  id               bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  corp_id          bigint NOT NULL REFERENCES corp (id) ON DELETE CASCADE,
  corp_code_gubun  text NOT NULL,
  corp_code_name   text,
  ord_no           integer,
  CONSTRAINT uq_corp_code_seq UNIQUE (corp_id, corp_code_gubun)
);

COMMENT ON TABLE corp_code_seq IS
  'Per-corp document-code configuration. Legacy CORPTB_CODE, PK (CORP_CODE, CORP_CODE_GUBUN). Owned child of '
  'corp, ON DELETE CASCADE. ETL NOTE: orphan rows must be reconciled before this FK will validate. CAUTION: the '
  'exact role of this table is UNCONFIRMED -- the table name was chosen on the reading that it holds the code '
  'prefix/sequence per document type for a corp. Verify against the ASP code before any application logic '
  'depends on it.';
COMMENT ON COLUMN corp_code_seq.corp_code_gubun IS
  'Legacy CORP_CODE_GUBUN. "GUBUN" = type/classification: which kind of document code this row configures. Left '
  'as text, not an FK -- the legacy value set is not known to live in SY_CODE.';
COMMENT ON COLUMN corp_code_seq.corp_code_name IS
  'Legacy CORP_CODE_NAME, nvarchar(20). Purpose UNCONFIRMED: plausibly the code prefix string, or the display '
  'label for the gubun. Kept verbatim as text rather than guessed at.';
COMMENT ON COLUMN corp_code_seq.ord_no IS
  'Display sort order. Already an int in legacy.';


-- =====================================================================
-- SECTION 2 -- system code tables, menus, roles
-- =====================================================================

-- ---------------------------------------------------------------------
-- sys_code
-- ---------------------------------------------------------------------

CREATE TABLE sys_code (
  id             bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  code           text NOT NULL UNIQUE,
  code_name      text,
  code_eng_name  text,
  code_parent    text REFERENCES sys_code (code) ON DELETE RESTRICT,
  ord_no         integer,
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE sys_code IS
  'Generic code table maintained through the application''s code-table admin screen. Legacy SY_CODE. '
  'Self-referencing hierarchy via code_parent: the parent code acts as the "domain" (e.g. a parent for service '
  'types, one for billing units, one for languages, one for subject fields). Most *_code columns elsewhere in '
  'this schema FK to sys_code(code) rather than sys_code(id), so the legacy string survives untouched and the '
  'ETL does not have to remap every code column. ETL NOTE: code_parent is self-referencing, so load parents '
  'first, or defer the constraint; orphan parents must be reconciled before it will validate.';
COMMENT ON COLUMN sys_code.code IS
  'Legacy SY_CODE.CODE. Natural key and the FK target used across the schema.';
COMMENT ON COLUMN sys_code.code_eng_name IS
  'English label, used when a document is rendered in English (see purchase_order.po_lang).';
COMMENT ON COLUMN sys_code.code_parent IS
  'Parent code = the code domain this entry belongs to. NULL for a top-level domain row. '
  'db/002_initial_seeding.sql seeds the domain rows from sy_code.csv, the list the business keeps. Only some of '
  'them are read by the application, by those literal codes (NeotmsCodeDomain in NeotmsCode.dbops.ts); the rest '
  'are seeded so that the 코드관리 screen shows the same list the business works from. Renaming a domain the '
  'application names breaks every dropdown that reads it; adding one is free, but nothing will query it until a '
  'NeotmsCodeDomain entry exists too.';
COMMENT ON COLUMN sys_code.active IS
  'Legacy USE_YN (Y/N).';

-- ---------------------------------------------------------------------
-- sys_menu
-- ---------------------------------------------------------------------

CREATE TABLE sys_menu (
  id           bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  menu_id      text NOT NULL UNIQUE,
  menu_name    text,
  menu_parent  text REFERENCES sys_menu (menu_id) ON DELETE RESTRICT,
  menu_depth   smallint,
  menu_url     text,
  ord_no       integer,
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE sys_menu IS
  'Navigation tree. Legacy SY_MENU, 48 menus. Navigation only: it carries each screen''s label, parent and '
  'order. It is NOT the unit permissions are granted on -- that is sys_role_permission, a flat list of '
  'permission names -- and visibility is derived from it, a menu being shown when its read permission is held. '
  'Self-referencing via menu_parent -- load parents first. ETL NOTE: orphan menu_parent values must be '
  'reconciled before the FK will validate.';
COMMENT ON COLUMN sys_menu.menu_id IS
  'Legacy SY_MENU.MENU_ID. Natural key and FK target for the permission tables.';
COMMENT ON COLUMN sys_menu.menu_depth IS
  'Nesting level in the navigation tree. Legacy MENU_DEPTH was nvarchar(2); narrowed to smallint since it is an '
  'integer level.';
COMMENT ON COLUMN sys_menu.menu_url IS
  'Legacy MENU_URL. Still holds the old .asp paths in migrated data; the rebuild maps these to new routes.';
COMMENT ON COLUMN sys_menu.active IS
  'Legacy USE_YN (Y/N).';

-- ---------------------------------------------------------------------
-- sys_role
-- ---------------------------------------------------------------------

CREATE TABLE sys_role (
  id          bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  role_code   text NOT NULL UNIQUE,
  role_name   text,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz,
  created_by  text,
  created_ip  inet
);

COMMENT ON TABLE sys_role IS
  'Permission role. Legacy SY_ROLE. A staff member has exactly one role (staff.role_id), and the role '
  'determines what they may do (sys_role_permission). What they may BE named as is separate and per-person -- '
  'see staff_attribute.';
COMMENT ON COLUMN sys_role.role_code IS
  'Legacy SY_ROLE.ROLE_ID, renamed to role_code to avoid colliding with the surrogate id. Natural key; staff '
  'rows and the permission tables were keyed on this string in legacy. NOT typed in by anybody any more: a role '
  'created through the 역할 관리 screen gets a minted code (newRoleCode() in NeotmsRoleAdmin.dbops.ts -- ''ROLE_'' '
  'plus a UUID), because the value is a surrogate and asking an administrator for one asked them to follow '
  'rules they had no reason to know, permanently. Only the RESERVED codes carry meaning -- NEOTMS_SYSADMIN, '
  'which two functions and the seed resolve by name, and the codes the ETL carried over from legacy. Nothing '
  'can rename one; the human-readable label is role_name.';
COMMENT ON COLUMN sys_role.role_name IS
  'Display label for the role. The row with role_code ''NEOTMS_SYSADMIN'' is labelled 시스템관리자 and is created by '
  'db/002_initial_seeding.sql: it is the application''s superuser (every menu, every action) and the role handed '
  'to a holder of LPX''s lpx.admin.access authority on first sign-in, by staff_bootstrap_superuser(). Do not '
  'delete that row, and do not narrow its grants expecting them to stay narrowed -- re-running the bootstrap '
  'restores them.';
COMMENT ON COLUMN sys_role.active IS
  'Legacy STATE (Y/N).';

-- ---------------------------------------------------------------------
-- sys_role_permission
-- ---------------------------------------------------------------------
-- Replaces legacy SY_ROLE_AUTH, the 48-menu x 5-flag matrix, and
-- SY_ROLE_DETAIL, which decided menu visibility separately.
--
-- WHY A LIST OF STRINGS AND NOT A MATRIX
--
-- The matrix could not express two rights this application has. Approving
-- the money on a purchase order had to borrow the payment menu's update
-- bit, so "may sign off an amount" and "may record that it was paid" were
-- one grant. Sending a project handover mail had to borrow PROJECT read,
-- so anyone who could open a project could mail its contents out. Both are
-- a permission of their own here.
--
-- It also carried a fifth flag nobody could name: the legacy columns are
-- ROLE_1..ROLE_5 and the mapping to read/create/update/delete/export was a
-- documented guess that was never confirmed against the ASP source. A
-- permission that cannot be named cannot be granted deliberately.
--
-- Menu VISIBILITY is no longer stored at all. The console derives it: a
-- menu is shown when its read permission is held. Two tables that could
-- disagree about whether a screen is reachable are one table too many --
-- the old pair could, and when they did the symptom was a menu that
-- appears and then refuses every action inside it.
--
-- The CHECK is generated from NEOTMS_PERMISSIONS in
-- lambdas/neotms/nodejs/auth/NeotmsAuthorities.ts, and a test asserts the
-- two lists are equal. Without it a typo stores a grant that silently
-- matches nothing, which is indistinguishable from not having granted it.

CREATE TABLE sys_role_permission (
  id          bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  role_id     bigint NOT NULL REFERENCES sys_role (id) ON DELETE CASCADE,
  permission  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  text,
  CONSTRAINT uq_sys_role_permission UNIQUE (role_id, permission),
  CONSTRAINT ck_sys_role_permission CHECK ((permission IN (
      'NEOTMS_PERMISSION_PROJECT_READ',
      'NEOTMS_PERMISSION_PROJECT_CREATE',
      'NEOTMS_PERMISSION_PROJECT_UPDATE',
      'NEOTMS_PERMISSION_PROJECT_DELETE',
      'NEOTMS_PERMISSION_PROJECT_EMAIL',
      'NEOTMS_PERMISSION_JOB_READ',
      'NEOTMS_PERMISSION_JOB_CREATE',
      'NEOTMS_PERMISSION_JOB_UPDATE',
      'NEOTMS_PERMISSION_JOB_DELETE',
      'NEOTMS_PERMISSION_PO_READ',
      'NEOTMS_PERMISSION_PO_CREATE',
      'NEOTMS_PERMISSION_PO_UPDATE',
      'NEOTMS_PERMISSION_PO_DELETE',
      'NEOTMS_PERMISSION_PO_APPROVE',
      'NEOTMS_PERMISSION_PAYMENT_PO_APPROVE',
      'NEOTMS_PERMISSION_PO_EMAIL',
      'NEOTMS_PERMISSION_TRANSLATOR_READ',
      'NEOTMS_PERMISSION_TRANSLATOR_CREATE',
      'NEOTMS_PERMISSION_TRANSLATOR_UPDATE',
      'NEOTMS_PERMISSION_TRANSLATOR_DELETE',
      'NEOTMS_PERMISSION_INVOICE_READ',
      'NEOTMS_PERMISSION_INVOICE_CREATE',
      'NEOTMS_PERMISSION_INVOICE_UPDATE',
      'NEOTMS_PERMISSION_INVOICE_DELETE',
      'NEOTMS_PERMISSION_CUSTOMER_READ',
      'NEOTMS_PERMISSION_CUSTOMER_CREATE',
      'NEOTMS_PERMISSION_CUSTOMER_UPDATE',
      'NEOTMS_PERMISSION_CUSTOMER_DELETE',
      'NEOTMS_PERMISSION_REPORT_READ',
      'NEOTMS_PERMISSION_DASHBOARD_SALES_READ',
      'NEOTMS_PERMISSION_DASHBOARD_PM_READ',
      'NEOTMS_PERMISSION_MAINTENANCE_READ',
      'NEOTMS_PERMISSION_MAINTENANCE_CREATE',
      'NEOTMS_PERMISSION_MAINTENANCE_UPDATE',
      'NEOTMS_PERMISSION_MAINTENANCE_DELETE',
      'NEOTMS_PERMISSION_STAFF_READ',
      'NEOTMS_PERMISSION_STAFF_UPDATE',
      'NEOTMS_PERMISSION_WORKSPACE_READ',
      'NEOTMS_PERMISSION_DASHBOARD_IMC_READ',
      'NEOTMS_PERMISSION_DASHBOARD_MICE_READ',
      'NEOTMS_PERMISSION_INVOICE_SUBMISSION_READ',
      'NEOTMS_PERMISSION_PAYMENT_PO_READ',
      'NEOTMS_PERMISSION_PREPAYMENT_READ',
      'NEOTMS_PERMISSION_BILLING_REQUEST_READ',
      'NEOTMS_PERMISSION_SETTLEMENT_READ',
      'NEOTMS_PERMISSION_ROLE_ADMIN',
      'NEOTMS_PERMISSION_MY_INFO_READ',
      'NEOTMS_PERMISSION_ERROR_REPORT_READ',
      'NEOTMS_PERMISSION_PROJECT_BILLING_READ',
      'NEOTMS_PERMISSION_PROJECT_BILLING_REQUEST',
      'NEOTMS_PERMISSION_PROJECT_BILLING_SECTION',
      'NEOTMS_PERMISSION_WORKSPACE_PM_SHEET',
      'NEOTMS_PERMISSION_WORKSPACE_SALES_SHEET',
      'NEOTMS_PERMISSION_INVOICE_SUBMISSION_PROCESS',
      'NEOTMS_PERMISSION_SETTLEMENT_DELETE',
      'NEOTMS_PERMISSION_PREPAYMENT_WRITE',
      'NEOTMS_PERMISSION_WORKSPACE_IMC_SHEET',
      'NEOTMS_PERMISSION_WORKSPACE_MICE_SHEET',
      'NEOTMS_PERMISSION_PO_FINANCE_VIEW',
      'NEOTMS_PERMISSION_PM_OWN_VIEW',
      'NEOTMS_PERMISSION_PROJECT_TEMPLATE'
    )))
);

COMMENT ON TABLE sys_role_permission IS
  'What a role may do, as a list of permission names. Replaces the legacy SY_ROLE_AUTH matrix (48 menus x '
  'ROLE_1..ROLE_5) and SY_ROLE_DETAIL. SECURITY: server-authoritative. Resolved from staff.role_id on the '
  'server for every request; no client-supplied role or permission is ever trusted -- in legacy the role came '
  'from an unsigned cookie, and that is the defect being closed. The permitted values are the CHECK above, '
  'generated from NEOTMS_PERMISSIONS in NeotmsAuthorities.ts.';
COMMENT ON COLUMN sys_role_permission.permission IS
  'One NEOTMS_PERMISSION_* name. A row here IS the grant -- there is no active flag, because revoking is '
  'deleting the row, and a disabled grant that still exists is a second way to say the same thing.';

-- ---------------------------------------------------------------------
-- cat_tool
-- ---------------------------------------------------------------------

CREATE TABLE cat_tool (
  id             bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  cat_tool_code  text NOT NULL UNIQUE,
  name           text,
  ord_no         integer,
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz,
  created_by     text,
  created_ip     inet
);

COMMENT ON TABLE cat_tool IS
  'CAT-tool lookup, one row per tool (Trados, memoQ, ...). Legacy SY_CATTOOL stored the whole list as a '
  'repeating group CAT_0..CAT_6 on a single row keyed by CAT_TOOL_CODE -- a hard 7-slot ceiling. Normalised '
  'here to one row per tool. ETL NOTE: the loader must PIVOT the legacy CAT_0..CAT_6 columns into rows and '
  'discard blanks; the numbered columns are NOT carried over. Referenced from translator_cat_tool.';
COMMENT ON COLUMN cat_tool.cat_tool_code IS
  'Stable code for the tool. Legacy had no per-tool code (only the slot position), so the ETL must mint one per '
  'distinct tool name and record the mapping.';
COMMENT ON COLUMN cat_tool.ord_no IS
  'Display order. Seed from the legacy slot index (CAT_0 -> 0 ... CAT_6 -> 6) to preserve the current UI '
  'ordering.';


-- =====================================================================
-- SECTION 3 -- translators (the cost side of the business)
-- =====================================================================

-- ---------------------------------------------------------------------
-- translator
-- ---------------------------------------------------------------------

CREATE TABLE translator (
  id             bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  tran_code      text NOT NULL UNIQUE,
  tran_name      text,
  tran_phone     text,
  tran_email     text,
  tran_dup       text,
  tran_msg       text,
  tran_work_con  text REFERENCES sys_code (code) ON DELETE RESTRICT,
  tran_cat_use   boolean NOT NULL DEFAULT false,
  tran_calc      text,
  tran_upro      text REFERENCES sys_code (code) ON DELETE RESTRICT,
  tran_field     text REFERENCES sys_code (code) ON DELETE RESTRICT,
  tran_unfield   text REFERENCES sys_code (code) ON DELETE RESTRICT,
  tran_coin      varchar(20) REFERENCES currency (coin_code) ON DELETE RESTRICT,
  tran_give      text,
  tran_ictax     text,
  tran_bank      text,
  tran_acc       text,
  tran_paypal    text,
  tran_reg_day   date,
  active         boolean NOT NULL DEFAULT true,
  deleted        boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz,
  created_by     text,
  created_ip     inet
);

COMMENT ON TABLE translator IS
  'Freelance translator / vendor master. Legacy TRANTB_MAIN. The cost side of the chain: CUSTOMER -> PROJECT -> '
  'JOB -> PURCHASE_ORDER -> TRANSLATOR. Cost is booked on purchase_order, never here. The repeating groups '
  'TRAN_CAT_0..TRAN_CAT_6 and TRAN_FILE_1..TRAN_FILE_5 are NOT carried over; they are normalised into '
  'translator_cat_tool and translator_file. ETL NOTE: the sys_code/currency FKs below will not validate until '
  'retired code values present in legacy rows are reconciled.';
COMMENT ON COLUMN translator.tran_code IS
  'Legacy TRANTB_MAIN.TRAN_CODE, e.g. TRAN_xxxxxx. Natural key, printed on purchase orders sent to the '
  'translator -- never regenerate.';
COMMENT ON COLUMN translator.tran_dup IS
  'Legacy TRAN_DUP. Named for its legacy use (duplicate-check alias: alternate spellings and romanisations of '
  'one person). IN PRACTICE THIS COLUMN HOLDS THE TRANSLATOR''S 주민등록번호 (Korean resident registration number) AND '
  'NOTHING ELSE -- confirmed by the team 2026-12-18, and the console labels it 주민등록번호. Treat it as 고유식별정보 under '
  'PIPA Art. 24-2: it is still stored as plain text, still listed in TRANSLATOR_SEARCH_COLUMNS (so the '
  'free-text translator search runs LIKE over it), and still printed in the translator list screen. Those three '
  'predate the relabelling and are open decisions, not settled design. The column name is kept because the '
  'legacy name is load-bearing in the ETL.';
COMMENT ON COLUMN translator.tran_msg IS
  'Legacy TRAN_MSG = 메신저: the translator''s messenger id (KakaoTalk / Skype / WeChat and the like). Barely '
  'populated in legacy -- 1 row in 14 sampled. NOT an internal note about the translator: the console used to '
  'label this 배정 시 참고사항 and present it as a PM-facing memo, which is a field the legacy system does not have.';
COMMENT ON COLUMN translator.tran_work_con IS
  'Legacy TRAN_WORK_CON = 근무형태: the ARRANGEMENT under which this translator works -- 프리랜서 / 인하우스 / 번역업체 (legacy '
  'WORKC_000001..3). References sys_code, domain WORKC, seeded in db/053. NOT the kind of work they take on: '
  'the console labelled this 작업 조건 and pointed it at the WORK domain (번역/감수/편집/DTP), which is a different '
  'question and left the legacy values with nowhere to land.';
COMMENT ON COLUMN translator.tran_cat_use IS
  'Legacy TRAN_CAT_USE (Y/N): does this translator work with CAT tools at all. Converted to boolean. Kept even '
  'though translator_cat_tool exists, because it is a search facet and because "uses CAT tools but has not told '
  'us which" is a real state.';
COMMENT ON COLUMN translator.tran_calc IS
  'Legacy TRAN_CALC = 계산방법, stored as the legacy radio values: A = 절삭계산 (truncate), B = 반올림계산 (round). A is the '
  'legacy form default. Still free text rather than a two-value domain so an unrecognised legacy value loads '
  'rather than being refused; the console shows the Korean label and writes A or B.';
COMMENT ON COLUMN translator.tran_upro IS
  'Legacy TRAN_UPRO. "UPRO" = 사용 프로그램: which translation (CAT) application this translator works in. FK to '
  'sys_code(code), domain ''UPRO''. Load-bearing for dispatch rather than for pricing -- a Trados package sent to '
  'a translator who does not run Trados comes back unopened. NULL means never asked; the code ''사용 안 함'' means '
  'asked, and works without one.';
COMMENT ON COLUMN translator.tran_field IS
  'Legacy TRAN_FIELD. Subject domain this translator handles (legal, medical, IT, ...). Search facet.';
COMMENT ON COLUMN translator.tran_unfield IS
  'Legacy TRAN_UNFIELD. The INVERSE of tran_field: subject domain this translator will NOT take / is excluded '
  'from. Note legacy stores a single value, so only one excluded domain can be recorded.';
COMMENT ON COLUMN translator.tran_coin IS
  'Legacy TRAN_COIN. Default settlement currency for this translator.';
COMMENT ON COLUMN translator.tran_give IS
  'Legacy TRAN_GIVE. Payment method / remittance channel (bank transfer, PayPal, ...). Left as text with no FK: '
  'it is probably a SY_CODE value but that is UNCONFIRMED, and a wrong FK would block the ETL.';
COMMENT ON COLUMN translator.tran_ictax IS
  'Legacy TRAN_ICTAX = 사업소득세: the withholding RATE as a percentage, one of 0 / 3.3 / 8.8 / 10 / -10 (legacy '
  'ICTAX_000001..5). 3.3 on nearly every legacy row. 001''s comment said it was unknown whether this was a rate '
  'or a classification code -- it is a rate, confirmed against the legacy form 2026-12-18. Kept as text, not '
  'numeric: -10 exists, and a legacy row carrying something else must still load.';
COMMENT ON COLUMN translator.tran_bank IS
  'Bank name for remittance.';
COMMENT ON COLUMN translator.tran_acc IS
  'Bank account number. Text, not numeric -- leading zeros and hyphens are significant.';
COMMENT ON COLUMN translator.tran_reg_day IS
  'Legacy TRAN_REG_DT, nvarchar(30). The date the translator was ONBOARDED, which is a business fact maintained '
  'by staff -- distinct from created_at (legacy REG_DT), the row-insert audit timestamp. Renamed to '
  'tran_reg_day and typed date to stop the two being confused, since legacy kept both.';
COMMENT ON COLUMN translator.active IS
  'Legacy STATE (Y/N): currently usable for assignment.';
COMMENT ON COLUMN translator.deleted IS
  'Legacy DEL_YN (Y/N). Soft delete; appears in nearly every application predicate, hence the partial indexes '
  'in 003_indexes.sql.';

-- ---------------------------------------------------------------------
-- translator_rate
-- ---------------------------------------------------------------------

CREATE TABLE translator_rate (
  id             bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  translator_id  bigint NOT NULL REFERENCES translator (id) ON DELETE CASCADE,
  tran_la_seq    text NOT NULL,
  work_code      text REFERENCES sys_code (code) ON DELETE RESTRICT,
  tran_la_slang  text REFERENCES sys_code (code) ON DELETE RESTRICT,
  tran_la_elang  text REFERENCES sys_code (code) ON DELETE RESTRICT,
  tran_la_unit   text REFERENCES sys_code (code) ON DELETE RESTRICT,
  tran_la_coin   varchar(20) REFERENCES currency (coin_code) ON DELETE RESTRICT,
  tran_la_cost   numeric(18,2),
  active         boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz,
  created_by     text,
  created_ip     inet,
  CONSTRAINT uq_translator_rate UNIQUE (translator_id, tran_la_seq)
);

COMMENT ON TABLE translator_rate IS
  'Agreed rate card per translator, per language pair, per service type, per billing unit. Legacy TRANTB_LANG, '
  'PK (TRAN_CODE, TRAN_LA_SEQ). "LA" = language. Owned child rate line, ON DELETE CASCADE. Changes are '
  'journalled into translator_rate_log. ETL NOTE: legacy has no FKs here, so rate lines referencing missing '
  'TRANTB_MAIN rows must be reconciled before translator_id will validate.';
COMMENT ON COLUMN translator_rate.tran_la_seq IS
  'Legacy TRAN_LA_SEQ, the per-translator line number. Kept as text (legacy nvarchar(20)) and retained in the '
  'UNIQUE constraint so the ETL can map (TRAN_CODE, TRAN_LA_SEQ) to this row.';
COMMENT ON COLUMN translator_rate.work_code IS
  'Legacy WORK_CODE. Service type: translation, proofreading, DTP, etc.';
COMMENT ON COLUMN translator_rate.tran_la_slang IS
  'Source language ("SLANG").';
COMMENT ON COLUMN translator_rate.tran_la_elang IS
  'Target language ("ELANG" = end language).';
COMMENT ON COLUMN translator_rate.tran_la_unit IS
  'Billing unit: per source word, per page, per hour, flat fee, ...';
COMMENT ON COLUMN translator_rate.tran_la_cost IS
  'Cost per unit in tran_la_coin. Legacy TRAN_LA_COST was nvarchar(50); now numeric(18,2).';
COMMENT ON COLUMN translator_rate.active IS
  'Legacy STATE (Y/N).';

-- ---------------------------------------------------------------------
-- translator_rate_log
-- ---------------------------------------------------------------------

CREATE TABLE translator_rate_log (
  id             bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  tran_la_seq    text,
  tran_code      text,
  work_code      text,
  tran_la_slang  text,
  tran_la_elang  text,
  tran_la_unit   text,
  tran_la_coin   text,
  tran_la_cost   numeric(18,2),
  created_at     timestamptz NOT NULL DEFAULT now(),
  created_by     text,
  created_ip     inet
);

COMMENT ON TABLE translator_rate_log IS
  'Append-only journal of translator rate-card changes. Legacy LOG_TRANTB (SEQ int IDENTITY PK). Deliberately '
  'has NO foreign keys: an audit log must survive the deletion of the translator and the sys_code entries it '
  'refers to, and translator_rate rows are CASCADE-deleted with their parent. tran_code is therefore a '
  'denormalised snapshot of the code at the time of the change, not a live reference.';
COMMENT ON COLUMN translator_rate_log.tran_code IS
  'Snapshot of translator.tran_code at change time. Not an FK, on purpose -- see table comment. Join on '
  'tran_code when the translator still exists.';
COMMENT ON COLUMN translator_rate_log.tran_la_cost IS
  'The cost value recorded by this log entry. Legacy nvarchar(50) -> numeric(18,2).';
COMMENT ON COLUMN translator_rate_log.created_at IS
  'Legacy REG_DT. Queried almost exclusively as "most recent first", which was silently broken in legacy '
  'because REG_DT was an unsortable Korean 12-hour string.';

-- ---------------------------------------------------------------------
-- translator_cat_tool
-- ---------------------------------------------------------------------
-- translator_cat_tool  (NEW -- replaces TRANTB_MAIN.TRAN_CAT_0..6)

CREATE TABLE translator_cat_tool (
  id             bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  translator_id  bigint NOT NULL REFERENCES translator (id) ON DELETE CASCADE,
  created_at     timestamptz NOT NULL DEFAULT now(),
  cat_rep        numeric(5,2) NOT NULL DEFAULT 0,
  cat_100        numeric(5,2) NOT NULL DEFAULT 0,
  cat_95         numeric(5,2) NOT NULL DEFAULT 0,
  cat_85         numeric(5,2) NOT NULL DEFAULT 0,
  cat_75         numeric(5,2) NOT NULL DEFAULT 0,
  cat_50         numeric(5,2) NOT NULL DEFAULT 0,
  cat_no_match   numeric(5,2) NOT NULL DEFAULT 0,
  updated_at     timestamptz,
  CONSTRAINT uq_translator_cat_weights UNIQUE (translator_id),
  CONSTRAINT ck_translator_cat_weight_range CHECK (((cat_rep BETWEEN 0 AND 100) AND (cat_100 BETWEEN 0 AND 100) AND (cat_95 BETWEEN 0 AND 100) AND (cat_85 BETWEEN 0 AND 100) AND (cat_75 BETWEEN 0 AND 100) AND (cat_50 BETWEEN 0 AND 100) AND (cat_no_match BETWEEN 0 AND 100)))
);

COMMENT ON TABLE translator_cat_tool IS
  'Per-translator CAT discount weights, one row per translator. Legacy TRANTB_MAIN.TRAN_CAT_0..TRAN_CAT_6, '
  'which this table was always meant to hold -- its original comment described it as a list of CAT tools, which '
  'was a misreading corrected in db/053 and acted on here (db/054). The seven columns are the seven fuzzy-match '
  'bands of the legacy CAT TOOL 설정 table, as percentages of the unit price: a 100% match weighted 0 is paid '
  'nothing, a No Match weighted 100 is paid in full. Which CAT tool the translator uses is '
  'translator.tran_upro, not this table. The console reads these as the default weights for a new PO '
  '(purchase_order.po_cat_detail, db/013); a translator with no row here gets the console default.';
COMMENT ON COLUMN translator_cat_tool.cat_rep IS
  'Legacy TRAN_CAT_0. Repetitions.';
COMMENT ON COLUMN translator_cat_tool.cat_100 IS
  'Legacy TRAN_CAT_1. 100% match.';
COMMENT ON COLUMN translator_cat_tool.cat_95 IS
  'Legacy TRAN_CAT_2. 95%~99%.';
COMMENT ON COLUMN translator_cat_tool.cat_85 IS
  'Legacy TRAN_CAT_3. 85%~94%.';
COMMENT ON COLUMN translator_cat_tool.cat_75 IS
  'Legacy TRAN_CAT_4. 75%~84%.';
COMMENT ON COLUMN translator_cat_tool.cat_50 IS
  'Legacy TRAN_CAT_5. 50%~74%.';
COMMENT ON COLUMN translator_cat_tool.cat_no_match IS
  'Legacy TRAN_CAT_6. No Match -- normally 100.';

-- ---------------------------------------------------------------------
-- translator_file
-- ---------------------------------------------------------------------
-- translator_file  (NEW -- replaces TRANTB_MAIN.TRAN_FILE_1..5)

CREATE TABLE translator_file (
  id             bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  translator_id  bigint NOT NULL REFERENCES translator (id) ON DELETE CASCADE,
  seq            integer NOT NULL,
  s3_key         text NOT NULL,
  file_name      text,
  content_type   text,
  byte_size      bigint,
  uploaded_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_translator_file_seq UNIQUE (translator_id, seq),
  CONSTRAINT translator_file_byte_size_check CHECK ((byte_size BETWEEN 0 AND 104857600))
);

COMMENT ON TABLE translator_file IS
  'Attachments held against a translator (CV, NDA, tax residency certificate, ...). NEW table. Replaces the '
  'repeating group TRANTB_MAIN.TRAN_FILE_1..TRAN_FILE_5, a hard 5-file ceiling. Owned child rows, ON DELETE '
  'CASCADE -- note that deleting a row here does NOT delete the S3 object; an S3 lifecycle/cleanup job must '
  'reconcile orphaned objects.';
COMMENT ON COLUMN translator_file.seq IS
  'Display order within the translator''s file list. Seed from the legacy slot number (TRAN_FILE_1 -> 1 ... '
  'TRAN_FILE_5 -> 5).';
COMMENT ON COLUMN translator_file.s3_key IS
  'S3 object key. Files now live in S3, not on the IIS filesystem as in legacy, where TRAN_FILE_n held an '
  'nvarchar(100) server path. ETL NOTE: the legacy path must be rewritten to an S3 key as the bytes are copied; '
  'a migrated path that was never uploaded is a broken download.';
COMMENT ON COLUMN translator_file.content_type IS
  'MIME type recorded at upload, used to set Content-Type on presigned download.';
COMMENT ON COLUMN translator_file.byte_size IS
  'Object size in bytes. CHECK caps an individual file at 100 MB (104857600); in practice almost every file is '
  'under 10 MB. The cap is enforced here as a backstop -- the presigned-upload policy is the primary control.';


-- =====================================================================
-- SECTION 4 -- staff / identity
-- =====================================================================

-- ---------------------------------------------------------------------
-- staff
-- ---------------------------------------------------------------------

CREATE TABLE staff (
  id                bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  mgr_id            text NOT NULL UNIQUE,
  lpx_sub           text UNIQUE,
  mgr_name          text,
  mgr_name_eng      text,
  mgr_phone         text,
  mgr_email         text,
  mgr_position      text,
  role_id           bigint REFERENCES sys_role (id) ON DELETE RESTRICT,
  view_scope        text,
  mgr_tran          text REFERENCES translator (tran_code) ON DELETE SET NULL,
  mgr_tran_name     text,
  corp_code         text REFERENCES corp (corp_code) ON DELETE RESTRICT,
  active            boolean NOT NULL DEFAULT true,
  deleted           boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz,
  created_by        text,
  created_ip        inet,
  job_group_letter  text,
  mgr_team          text,
  CONSTRAINT ck_staff_job_group_letter CHECK ((job_group_letter ~ '^[A-Z]$'::text))
);

COMMENT ON TABLE staff IS
  'Internal staff: PMs, sales managers, administrators. Legacy SY_MGR.
PASSWORDS: SY_MGR.MGR_PASS (nvarchar(500)) IS NOT MIGRATED AND NOT RECREATED HERE. Authentication moves entirely to an external OpenID Connect provider; NEOTMS never stores, hashes, verifies or transports a password again. Do not add a password column to this table.
ETL NOTE: mgr_tran / corp_code / role_id FKs will not validate until references to deleted translators, corps and roles are reconciled.';
COMMENT ON COLUMN staff.mgr_id IS
  'Legacy SY_MGR.MGR_ID. Natural key. This is the value stored in every REG_ID column across the legacy '
  'database, which is why created_by is plain text rather than an FK -- historical rows reference mgr_ids that '
  'no longer exist.';
COMMENT ON COLUMN staff.lpx_sub IS
  'OIDC "sub" claim from the external identity provider -- the stable external identity key. NULLABLE BY '
  'DESIGN: accounts are linked just-in-time on first successful sign-in, because the legacy staff accounts and '
  'the identity provider''s accounts have virtually no overlap. The ETL MUST NOT attempt to populate this '
  'column; it is written by the JIT-linking path at first sign-in. A NULL here means "legacy staff record not '
  'yet claimed by a real identity", which is a normal, expected state after migration.';
COMMENT ON COLUMN staff.mgr_name_eng IS
  'Romanised/English name, used on English-language POs and invoices.';
COMMENT ON COLUMN staff.mgr_position IS
  'Job title (직위). Printed on outgoing documents. Since db/033 the 사용자 관리 screen writes one of 매니저 / 파트장 / 팀장 / '
  '이사 / 대표 (in rank order); older free-text values stay until an administrator changes them. The rank decides '
  'who may edit another person''s IMC work sheet (팀장 and above).';
COMMENT ON COLUMN staff.role_id IS
  'Legacy MGR_AUTH_CODE (which held SY_ROLE.ROLE_ID), now an FK to sys_role. LOAD-BEARING SECURITY COLUMN: menu '
  'and action permissions are resolved server-side from this column only. In the legacy system the role was '
  'read from an unsigned cookie and was therefore trivially forgeable -- that is the defect being closed. Never '
  'accept a role from the client.';
COMMENT ON COLUMN staff.view_scope IS
  'Legacy MGR_VIEW, nvarchar(3). NOT ENFORCED AT PRESENT. The value is still loaded, still read onto the caller '
  'and still logged, but NeotmsAuthGuard reports seesEveryRow = true for everybody, so the scope clauses narrow '
  'nothing: anyone who may open a screen sees every row on it. That is a deliberate decision, not a defect -- '
  'row-level visibility is not wanted for now, and the 사용자 관리 screen no longer offers it. The column is kept '
  'rather than dropped because it carries the legacy intent, which is the only record of who used to be '
  'restricted; re-enabling is one line in NeotmsAuthGuard plus putting the control back.';
COMMENT ON COLUMN staff.mgr_tran IS
  'Legacy MGR_TRAN. Links a staff member to their own translator record, for in-house staff who also take '
  'translation work. FK to translator(tran_code) with ON DELETE SET NULL -- removing the translator record must '
  'not remove the employee.';
COMMENT ON COLUMN staff.mgr_tran_name IS
  'Denormalised copy of translator.tran_name for the staff list screen. mgr_tran is authoritative; this is a '
  'maintained copy that must be rewritten whenever the translator is renamed.';
COMMENT ON COLUMN staff.corp_code IS
  'Legacy MGR_CORP. Which group entity employs this person.';
COMMENT ON COLUMN staff.active IS
  'Legacy STATE (Y/N): may currently sign in / be assigned work.';
COMMENT ON COLUMN staff.deleted IS
  'Legacy DEL_YN (Y/N). Soft delete -- staff rows are never hard-deleted because historical projects reference '
  'them.';
COMMENT ON COLUMN staff.created_by IS
  'Legacy REG_ID -- the mgr_id of whoever created the row. Plain text, not an FK, because historical rows '
  'reference mgr_ids that no longer exist. THREE values are reserved, and all three mark a row created with NO '
  'NEOTMS ADMINISTRATOR INVOLVED. ''lpx-bootstrap'': MINTED at sign-in by staff_bootstrap_superuser() for a '
  'holder of LPX''s lpx.admin.access authority, silently, holding the superuser role. ''lpx-bootstrap-signup'': '
  'the same authority, but through the sign-up form -- staff_self_register_bootstrap() -- so the row carries a '
  'name, a phone number and a position somebody typed, and is likewise approved on arrival. '
  '''self-registration'': staff_self_register(), which arrives with role_id = NULL and can do nothing until '
  'somebody approves it -- the only one of the three that is not immediate access. Note ''lpx-bootstrap'' does '
  'NOT mark a row that function ADOPTED: an adopted legacy row keeps the ETL''s provenance, which is the more '
  'useful fact about it. Review all three.';
COMMENT ON COLUMN staff.job_group_letter IS
  'Letter of the job-group codes this person mints (J6000). Only sales managers get one; reserved by name: 조선미 '
  'J, 유나경 N, 조수현 H, 이하경 L; others get the first unused letter on first use.';
COMMENT ON COLUMN staff.mgr_team IS
  '팀 (db/033, 2026-12-08) - e.g. PM1팀, 마케팅팀. Free text set on the 사용자 관리 screen; the screen suggests the names '
  'already in use. Gates nothing.';

-- ---------------------------------------------------------------------
-- staff_attribute
-- ---------------------------------------------------------------------
-- What a person may BE, as distinct from what they may DO.
--
-- This is the question the old schema could not answer at all, and its
-- absence is why the project form has no 담당영업 or 담당PM input: nothing
-- recorded who was eligible to be named in those columns, so the form
-- declined to offer a picker rather than offer every staff row.
--
-- A permission is a right over a screen. An attribute is a property of the
-- person: NEOTMS_USER_ATTRIBUTE_PM does not let its holder do anything, it
-- lets somebody else put their name in project.prj_pm_id. They are not
-- mutually exclusive -- holding both is how one person sells the work and
-- then runs it, which this business does.
--
-- A table rather than two booleans on `staff`, because the set grows: a
-- third attribute is a row here and an entry in NEOTMS_USER_ATTRIBUTES,
-- where it would otherwise be an ALTER TABLE on the busiest table in the
-- schema plus a column every SELECT has to learn about.

CREATE TABLE staff_attribute (
  id          bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  staff_id    bigint NOT NULL REFERENCES staff (id) ON DELETE CASCADE,
  attribute   text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  text,
  CONSTRAINT uq_staff_attribute UNIQUE (staff_id, attribute),
  CONSTRAINT ck_staff_attribute CHECK ((attribute IN (
      'NEOTMS_USER_ATTRIBUTE_SALES_MANAGER',
      'NEOTMS_USER_ATTRIBUTE_PM',
      'NEOTMS_USER_ATTRIBUTE_HR_MANAGEMENT',
      'NEOTMS_USER_ATTRIBUTE_IMC',
      'NEOTMS_USER_ATTRIBUTE_MICE',
      'NEOTMS_USER_ATTRIBUTE_SUPERUSER'
    )))
);

COMMENT ON TABLE staff_attribute IS
  'What a person may be named as, what part of the business they belong to, and whether they override the '
  'permission system. Not legacy -- NEOTMS only. SALES_MANAGER and PM gate who may appear in a project''s 영업담당 / '
  'PM pickers and who the server will accept in prj_mgr_id / prj_pm_id. HR_MANAGEMENT, IMC and MICE gate '
  'nothing today -- they record which part of the business somebody belongs to, and no column asks for them '
  'yet; see NEOTMS_ASSIGNABLE_ATTRIBUTES in NeotmsAuthorities.ts for why they are deliberately not assignable. '
  'SUPERUSER overrides every permission check and must only be held by accounts carrying lpx.admin.access.';
COMMENT ON COLUMN staff_attribute.attribute IS
  'One NEOTMS_USER_ATTRIBUTE_* name, from NEOTMS_USER_ATTRIBUTES in NeotmsAuthorities.ts. Held or not held -- '
  'there is no active flag, for the reason sys_role_permission gives.';

-- ---------------------------------------------------------------------
-- staff_recent_search
-- ---------------------------------------------------------------------
-- staff_recent_search  (NEOTMS only)

CREATE TABLE staff_recent_search (
  id        bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  staff_id  bigint NOT NULL REFERENCES staff (id) ON DELETE CASCADE,
  scope     text NOT NULL,
  term      text NOT NULL,
  used_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_staff_recent_search UNIQUE (staff_id, scope, term),
  CONSTRAINT ck_staff_recent_search_scope CHECK ((scope IN ('projects', 'jobs', 'purchase-orders', 'customers', 'translators', 'payment/purchase-orders', 'payment/invoices'))),
  CONSTRAINT ck_staff_recent_search_term CHECK (((char_length(term) >= 1) AND (char_length(term) <= 100)))
);

COMMENT ON TABLE staff_recent_search IS
  'The last few search terms each person used on each list screen, offered back to them as suggestions. '
  'Convenience data, and the only table in this schema that is private to one person: every row is read and '
  'written through /api/v0/me/recent-searches, scoped to the caller''s own staff id, and nothing else joins it. '
  'Five rows per person per scope are kept -- the write prunes the rest, so this table does not grow with use. '
  'Safe to truncate: the consequence is an empty suggestion list.';
COMMENT ON COLUMN staff_recent_search.scope IS
  'Which list the term was typed on, named by that screen''s route path (''projects'', ''payment/invoices''). The '
  'permitted values are the CHECK above.';
COMMENT ON COLUMN staff_recent_search.term IS
  'The search term as typed, trimmed. UNIQUE per person and scope, so re-running the same search moves it to '
  'the top (used_at is bumped) rather than filling the list with one term.';
COMMENT ON COLUMN staff_recent_search.used_at IS
  'When it was last searched. The suggestion order, and what the five-row prune keeps.';

-- ---------------------------------------------------------------------
-- staff_hiworks_credential
-- ---------------------------------------------------------------------
-- staff_hiworks_credential  (NEOTMS only -- no legacy table)
-- One person's own Hiworks sign-in, so that sending a 인계메일 or a
-- PO 발주 요청 does not ask for it every time. OPTIONAL per person: no
-- row means the send dialog asks, which is how the feature worked before
-- this table existed, and nobody is required to opt in.
--
-- `staff_id` IS the primary key. One person has one Hiworks account, and
-- that is a key constraint rather than a convention -- with a surrogate
-- id and staff_id merely indexed, a bug can leave two rows behind, after
-- which every read is "the most recent one, probably" and a mail can go
-- out from an account the person thought they had replaced.
--
-- ON DELETE CASCADE, following staff_recent_search rather than the
-- RESTRICT used for company data: a departed employee's own credential
-- is not company history, and it is the row in this database that should
-- outlive them least.
--
-- No audit columns. There is exactly one possible writer -- the owner,
-- who is the primary key -- so there is no second actor to distinguish,
-- and recording the IP a password was typed from would add a fact about
-- somebody's location to the row that holds their password.
--
-- The encryption, in short: KMS mints a
-- single-use 256-bit data key, the application AES-256-GCM encrypts
-- {id, password} with it, and only the KMS-wrapped form of the key is
-- stored. The data key is bound to its owner through the KMS encryption
-- context, so a row moved to another staff_id cannot be opened.

CREATE TABLE staff_hiworks_credential (
  staff_id           bigint PRIMARY KEY REFERENCES staff (id) ON DELETE CASCADE,
  hiworks_id_hint    text NOT NULL,
  secret_ciphertext  bytea NOT NULL,
  secret_iv          bytea NOT NULL,
  secret_tag         bytea NOT NULL,
  wrapped_data_key   bytea NOT NULL,
  kms_key_id         text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_hiworks_iv_len CHECK ((octet_length(secret_iv) = 12)),
  CONSTRAINT ck_hiworks_not_empty CHECK (((octet_length(secret_ciphertext) > 0) AND (octet_length(wrapped_data_key) > 0) AND (length(btrim(hiworks_id_hint)) > 0) AND (length(btrim(kms_key_id)) > 0))),
  CONSTRAINT ck_hiworks_tag_len CHECK ((octet_length(secret_tag) = 16))
);

COMMENT ON TABLE staff_hiworks_credential IS
  'One person''s own Hiworks sign-in, so that sending a 인계메일 or a PO 발주 요청 does not ask for it every time. '
  'OPTIONAL per person -- no row means the send dialog asks, which is how the feature worked before this table '
  'existed. NEOTMS only; no legacy counterpart. Private to its staff_id: the only routes that touch it are '
  'under /api/v0/me/, scoped to the caller, and no administrative screen reads it. Envelope-encrypted; the data '
  'key is held by KMS and only the wrapped key is stored here.';
COMMENT ON COLUMN staff_hiworks_credential.hiworks_id_hint IS
  'A MASKED form of the Hiworks id, e.g. ''ab***@lionkorea.co.kr'', written by the application at save time so '
  'the 내 정보 screen can say which account is stored without a KMS call. The only part of the credential outside '
  'the ciphertext, deliberately partial, and never to be widened into the whole address.';
COMMENT ON COLUMN staff_hiworks_credential.secret_ciphertext IS
  'AES-256-GCM over the JSON {"id","password"}, under the data key in wrapped_data_key. Both halves of the '
  'credential are in here; nothing else is.';
COMMENT ON COLUMN staff_hiworks_credential.secret_iv IS
  'The 12-byte GCM nonce. Fresh on every write -- a reused nonce under the same key breaks GCM outright, which '
  'is why a save mints a new data key rather than re-using the stored one.';
COMMENT ON COLUMN staff_hiworks_credential.secret_tag IS
  'The 16-byte GCM authentication tag. Its verification is what makes a tampered ciphertext fail instead of '
  'decrypting to rubbish that is then typed into a Hiworks login form.';
COMMENT ON COLUMN staff_hiworks_credential.wrapped_data_key IS
  'The data key as KMS returns it (CiphertextBlob) -- the plaintext key exists only inside one request and is '
  'never written anywhere. Unwrapping it requires the same KMS encryption context the wrap used (app, purpose, '
  'staff id), so this blob is useless on another person''s row.';
COMMENT ON COLUMN staff_hiworks_credential.kms_key_id IS
  'Which CMK wrapped wrapped_data_key, as KMS reported it at the time. Recorded so a key rotation or '
  'replacement can find the rows it has not re-wrapped yet; the application does not choose a key from this '
  'column, it reads NEOTMS_HIWORKS_KMS_KEY_ID.';

-- ---------------------------------------------------------------------
-- staff_change_history
-- ---------------------------------------------------------------------
-- 038 사용자 정보 수정 기록 (팀장님 2026-12-09) — 사용자 관리 [수정]·[권한 변경] 으로 바뀐 값을 남긴다.
--
-- 한 줄 = 한 사람의 한 칸이 한 번 바뀐 것.
--   field      '이름' · '영문 이름' · '이메일' · '전화' · '팀' · '직위' · '역할' · '사용 여부'
--   old_value / new_value  바뀌기 전·뒤 보이는 값 (역할은 역할 이름, 사용 여부는 '사용 중'/'사용 중지')
--   changed_by 고친 사람의 로그인 id(staff.mgr_id) — 계정 전환 중이면 전환한 계정
-- 다시 실행해도 된다.

CREATE TABLE staff_change_history (
  id          bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  staff_id    bigint NOT NULL REFERENCES staff (id),
  field       text NOT NULL,
  old_value   text,
  new_value   text,
  changed_by  text,
  changed_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT staff_change_history_field_check CHECK (((length(field) >= 1) AND (length(field) <= 50)))
);

COMMENT ON TABLE staff_change_history IS
  'Value history of a staff row edited on the 사용자 관리 screen (2026-12-09): name, English name, email, phone, '
  'team, position, role, active. One row per changed field.';


-- =====================================================================
-- SECTION 5 -- customers (the revenue side of the business)
-- =====================================================================

-- ---------------------------------------------------------------------
-- customer
-- ---------------------------------------------------------------------
-- cat_tool  (legacy SY_CATTOOL -- de-repeating-grouped)

CREATE TABLE customer (
  id           bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  cus_code     text NOT NULL UNIQUE,
  cus_name     text,
  cus_email    text,
  cus_phone    text,
  cus_zip      text,
  cus_addr     text,
  cus_nation   text,
  cus_coin     varchar(20) REFERENCES currency (coin_code) ON DELETE RESTRICT,
  cus_upro     text REFERENCES sys_code (code) ON DELETE RESTRICT,
  cus_mincost  numeric(18,2),
  cus_field    text REFERENCES sys_code (code) ON DELETE RESTRICT,
  active       boolean NOT NULL DEFAULT true,
  deleted      boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz,
  created_by   text,
  created_ip   inet
);

COMMENT ON TABLE customer IS
  'Customer (client company) master. Legacy CUSTB_MAIN. Head of the revenue chain: CUSTOMER -> PROJECT -> JOB '
  '-> PURCHASE_ORDER -> TRANSLATOR. Revenue is booked on job, cost on purchase_order, so margin = job total - '
  'PO total. ETL NOTE: the currency and sys_code FKs will not validate until retired code values in legacy rows '
  'are reconciled.';
COMMENT ON COLUMN customer.cus_code IS
  'Legacy CUSTB_MAIN.CUS_CODE. Natural key, appears on issued invoices -- never regenerate.';
COMMENT ON COLUMN customer.cus_nation IS
  'Country. Legacy nvarchar(100) free text, not a code -- deliberately NOT converted to an ISO country code or '
  'given a CHECK, because the legacy values are inconsistent Korean/English country names and a CHECK would '
  'block the ETL.';
COMMENT ON COLUMN customer.cus_coin IS
  'Legacy CUS_COIN. Default billing currency for this customer.';
COMMENT ON COLUMN customer.cus_upro IS
  'Legacy CUS_UPRO. "UPRO" = 사용 프로그램: which translation (CAT) application this customer primarily works in -- '
  'Trados, memoQ and so on. FK to sys_code(code), domain ''UPRO''. NOT A GRADE OR RATE TIER; an earlier comment '
  'here said that and it was wrong. RETAINED BUT NOT WRITTEN BY THE APPLICATION: the customer registration '
  'screen dropped this field, because most clients of this company do not send translation work and so have no '
  'answer. The column stays as the ETL''s landing place for legacy values. translator.tran_upro is the live one.';
COMMENT ON COLUMN customer.cus_mincost IS
  'Legacy CUS_MINCOST. "MINCOST" = minimum charge: the floor amount billed for a job regardless of computed '
  'volume, expressed in cus_coin. Legacy nvarchar(30) -> numeric(18,2).';
COMMENT ON COLUMN customer.cus_field IS
  'Legacy CUS_FIELD. Subject domain the customer mainly orders in.';
COMMENT ON COLUMN customer.active IS
  'Legacy STATE (Y/N).';
COMMENT ON COLUMN customer.deleted IS
  'Legacy DEL_YN (Y/N). Soft delete.';

-- ---------------------------------------------------------------------
-- customer_contact
-- ---------------------------------------------------------------------

CREATE TABLE customer_contact (
  id              bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  customer_id     bigint NOT NULL REFERENCES customer (id) ON DELETE CASCADE,
  cus_mgr_seq     text NOT NULL,
  cus_mgr_name    text,
  cus_mgr_ori     text,
  cus_mgr_posi    text,
  cus_mgr_hphone  text,
  cus_mgr_phone   text,
  cus_mgr_email   text,
  cus_mgr_lang    text,
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz,
  created_by      text,
  created_ip      inet,
  cus_mgr_note    text,
  CONSTRAINT uq_customer_contact UNIQUE (customer_id, cus_mgr_seq)
);

COMMENT ON TABLE customer_contact IS
  'Contact person at a customer. Legacy CUSTB_MGR, PK (CUS_CODE, CUS_MGR_SEQ). "MGR" here means the client-side '
  'contact, not internal staff. Owned child rows, ON DELETE CASCADE. project.customer_contact_id points at the '
  'contact who ordered a given project. ETL NOTE: contacts whose CUS_CODE has no CUSTB_MAIN row must be '
  'reconciled before customer_id will validate.';
COMMENT ON COLUMN customer_contact.cus_mgr_seq IS
  'Legacy CUS_MGR_SEQ, the per-customer contact line number. Retained so the ETL can resolve the legacy '
  'composite key (CUS_CODE, CUS_MGR_SEQ) -- and so it can resolve PRJTB_MAIN.CUS_MGR, which stores this seq, '
  'into project.customer_contact_id.';
COMMENT ON COLUMN customer_contact.cus_mgr_ori IS
  'Legacy CUS_MGR_ORI. "ORI" = organisation/department (소속) within the customer company.';
COMMENT ON COLUMN customer_contact.cus_mgr_posi IS
  'Legacy CUS_MGR_POSI. "POSI" = position/job title.';
COMMENT ON COLUMN customer_contact.cus_mgr_hphone IS
  'Mobile ("hand phone") number, as opposed to cus_mgr_phone (desk line).';
COMMENT ON COLUMN customer_contact.cus_mgr_lang IS
  'Legacy CUS_MGR_LANG, nvarchar(200). The language pair(s) this contact orders, held as a legacy delimited '
  'string. Kept verbatim as text and NOT normalised: the delimiter and value format are UNCONFIRMED, and no '
  'application logic in the rebuild depends on parsing it.';
COMMENT ON COLUMN customer_contact.active IS
  'Legacy STATE (Y/N).';
COMMENT ON COLUMN customer_contact.cus_mgr_note IS
  'Free-text note about this contact, typed on the customer form (2026-12-02). New in 021; legacy CUSTB_MGR had '
  'no such column.';

-- ---------------------------------------------------------------------
-- customer_rate
-- ---------------------------------------------------------------------

CREATE TABLE customer_rate (
  id               bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  customer_id      bigint NOT NULL REFERENCES customer (id) ON DELETE CASCADE,
  cus_co_seq       text NOT NULL,
  work_code        text REFERENCES sys_code (code) ON DELETE RESTRICT,
  cus_co_slang     text REFERENCES sys_code (code) ON DELETE RESTRICT,
  cus_co_elang     text REFERENCES sys_code (code) ON DELETE RESTRICT,
  cus_co_cate      text,
  cus_co_divi      text,
  cus_co_divi_sel  text,
  cus_co_coin      varchar(20) REFERENCES currency (coin_code) ON DELETE RESTRICT,
  cus_co_price     numeric(18,2),
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz,
  created_by       text,
  created_ip       inet,
  CONSTRAINT uq_customer_rate UNIQUE (customer_id, cus_co_seq)
);

COMMENT ON TABLE customer_rate IS
  'Agreed price list per customer, per language pair, per service type. Legacy CUSTB_COST, PK (CUS_CODE, '
  'CUS_CO_SEQ) -- "CO" = cost. Owned child rate line, ON DELETE CASCADE. Changes are journalled into '
  'customer_rate_log. This is the revenue-side mirror of translator_rate. ETL NOTE: orphan rate lines must be '
  'reconciled before customer_id will validate.';
COMMENT ON COLUMN customer_rate.cus_co_seq IS
  'Legacy CUS_CO_SEQ, per-customer line number. Retained for ETL key resolution and referenced by '
  'customer_rate_log.';
COMMENT ON COLUMN customer_rate.work_code IS
  'Service type: translation, proofreading, DTP, ...';
COMMENT ON COLUMN customer_rate.cus_co_cate IS
  'Legacy CUS_CO_CATE, "CATE" = category. INTENT NOT CONFIRMED -- it is some further subdivision of the rate '
  'line beyond work_code and the language pair. Left as unconstrained text with no FK rather than guessed at.';
COMMENT ON COLUMN customer_rate.cus_co_divi IS
  'Legacy CUS_CO_DIVI. INTENT NOT CONFIRMED. Most plausibly the billing unit or a discount/surcharge '
  'classification; the legacy width differs between CUSTB_COST (nvarchar(20)) and LOG_CUSTB (nvarchar(10)), '
  'which is itself a warning sign. Left as text.';
COMMENT ON COLUMN customer_rate.cus_co_divi_sel IS
  'Legacy CUS_CO_DIVI_SEL, nvarchar(10). INTENT NOT CONFIRMED -- a selector that modifies how cus_co_divi is '
  'applied. Left as text.';
COMMENT ON COLUMN customer_rate.cus_co_price IS
  'Price per unit charged to the customer, in cus_co_coin. Legacy nvarchar(100) -> numeric(18,2).';
COMMENT ON COLUMN customer_rate.active IS
  'Legacy STATE (Y/N).';

-- ---------------------------------------------------------------------
-- customer_rate_log
-- ---------------------------------------------------------------------

CREATE TABLE customer_rate_log (
  id               bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  cus_co_seq       text,
  cus_code         text,
  work_code        text,
  cus_co_slang     text,
  cus_co_elang     text,
  cus_co_cate      text,
  cus_co_divi      text,
  cus_co_divi_sel  text,
  cus_co_coin      text,
  cus_co_price     numeric(18,2),
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       text,
  created_ip       inet
);

COMMENT ON TABLE customer_rate_log IS
  'Append-only journal of customer price-list changes. Legacy LOG_CUSTB (SEQ int IDENTITY PK). Deliberately has '
  'NO foreign keys -- an audit trail must outlive the customer, the rate line (which is CASCADE-deleted) and '
  'the sys_code entries it names. cus_code is a snapshot value, not a live reference.';
COMMENT ON COLUMN customer_rate_log.cus_code IS
  'Snapshot of customer.cus_code at change time. Not an FK, on purpose -- see table comment.';
COMMENT ON COLUMN customer_rate_log.cus_co_price IS
  'The price recorded by this log entry. Legacy nvarchar(100) -> numeric(18,2).';
COMMENT ON COLUMN customer_rate_log.created_at IS
  'Legacy REG_DT. Queried as "most recent first" -- which was silently wrong in legacy, where REG_DT was an '
  'unsortable Korean 12-hour string.';


-- =====================================================================
-- SECTION 6 -- the core chain: project -> job -> purchase_order
-- =====================================================================

-- ---------------------------------------------------------------------
-- project
-- ---------------------------------------------------------------------
--
-- This is the chain that had NO foreign keys whatsoever in legacy
-- (PRJTB_MAIN -> PRJTB_JOB -> PRJTB_PO were joined on nvarchar codes with
-- nothing enforcing them), which is why orphan rows exist today. Every FK
-- below is declared, but the ETL MUST reconcile orphans first or the
-- constraints will not validate. Revenue is booked on job, cost on
-- purchase_order; margin = SUM(job totals) - SUM(PO totals).

CREATE TABLE project (
  id                   bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  prj_code             text NOT NULL UNIQUE,
  corp_id              bigint REFERENCES corp (id) ON DELETE RESTRICT,
  coin_code            varchar(20) REFERENCES currency (coin_code) ON DELETE RESTRICT,
  prj_name             text,
  prj_mgr_id           bigint REFERENCES staff (id) ON DELETE RESTRICT,
  prj_mgr_name         text,
  prj_pm_id            bigint REFERENCES staff (id) ON DELETE RESTRICT,
  prj_pm_name          text,
  customer_id          bigint REFERENCES customer (id) ON DELETE RESTRICT,
  cus_code_name        text,
  customer_contact_id  bigint REFERENCES customer_contact (id) ON DELETE SET NULL,
  cus_mgr_name         text,
  prj_field            text REFERENCES sys_code (code) ON DELETE RESTRICT,
  prj_field2           text REFERENCES sys_code (code) ON DELETE RESTRICT,
  prj_state            text,
  prj_invoice_state    text,
  prj_money_state      text,
  inv_code             text,
  inv_dt               date,
  prj_sday             date,
  prj_sday_time        time without time zone,
  prj_eday             date,
  prj_eday_time        time without time zone,
  prj_content          text,
  deleted              boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz,
  created_by           text,
  created_ip           inet,
  acceptance_status    smallint NOT NULL DEFAULT 0,
  prj_path             text,
  prj_prepay_short     numeric(18,2),
  prj_pay_method       text,
  prj_pay_day          date,
  prj_pm_extra         bigint[] NOT NULL DEFAULT '{}'::bigint[],
  CONSTRAINT ck_project_acceptance_status CHECK ((acceptance_status IN (-1, 0, 1))),
  CONSTRAINT project_prj_pay_method_check CHECK (((prj_pay_method IS NULL) OR (prj_pay_method IN ('세금계산서', '카드결제', '나라빌'))))
);

COMMENT ON TABLE project IS
  'Customer order / project header. Legacy PRJTB_MAIN, PK PRJ_CODE. One project contains one or more jobs; '
  'revenue lives on the jobs, not here. ETL NOTE: legacy PRJTB_MAIN has no FKs at all, so rows referencing '
  'missing corps, customers, contacts and staff are expected -- all of them must be reconciled before the FKs '
  'declared here will validate. ON DELETE RESTRICT throughout the revenue chain so a project cannot be orphaned '
  'by deleting a customer or a staff member.';
COMMENT ON COLUMN project.prj_code IS
  'Legacy PRJ_CODE. Natural key, quoted to the customer and printed on documents -- never regenerate.';
COMMENT ON COLUMN project.corp_id IS
  'Legacy CORP_CODE. Which group entity invoices this project, and therefore which corp_profile_* letterhead is '
  'used.';
COMMENT ON COLUMN project.coin_code IS
  'Legacy COIN_CODE. Billing currency agreed for the project. Individual jobs carry their own coin_code and '
  'captured coin_rate.';
COMMENT ON COLUMN project.prj_mgr_id IS
  'Legacy PRJ_MGR (held SY_MGR.MGR_ID). The SALES manager who owns the customer relationship, as distinct from '
  'prj_pm_id, the project manager who delivers the work. This is the column the reports'' "sales manager" '
  'dimension groups on, and it is also one of the three ownership columns the reports'' row-level scope ORs '
  'together (with job.job_pm_id and prj_pm_id). The sales-vs-delivery split is inferred from the report '
  'dimensions; if the legacy screens label PRJ_MGR differently, only this comment and the dimension''s label '
  'change, not the column.';
COMMENT ON COLUMN project.prj_mgr_name IS
  'Denormalised copy of staff.mgr_name for prj_mgr_id. Deliberate denormalisation that serves the project list '
  'screen (avoids two staff joins per row). prj_mgr_id is AUTHORITATIVE; this is a maintained copy and must be '
  'rewritten when the staff member is renamed.';
COMMENT ON COLUMN project.prj_pm_id IS
  'Legacy PRJ_PM. The project manager responsible for delivery. NOT the reports'' "PM" dimension -- that groups '
  'on the job-level PM (job.job_pm_id), which can differ from this one. This column IS part of the reports'' '
  'row-level scope, however: a project PM sees their project''s revenue even on jobs assigned to another PM, '
  'which is what keeps the report visible over exactly the jobs its reader can list.';
COMMENT ON COLUMN project.prj_pm_name IS
  'Denormalised copy of staff.mgr_name for prj_pm_id. prj_pm_id is authoritative; see prj_mgr_name.';
COMMENT ON COLUMN project.customer_id IS
  'Legacy CUS_CODE, resolved to customer.id by the ETL.';
COMMENT ON COLUMN project.cus_code_name IS
  'Legacy CUS_CODE_NAME. Denormalised copy of customer.cus_name. customer_id is authoritative; this is a '
  'maintained copy that the project list screen reads and that the Korean 2-gram search index covers.';
COMMENT ON COLUMN project.customer_contact_id IS
  'Legacy CUS_MGR, which held CUSTB_MGR.CUS_MGR_SEQ -- i.e. a sequence number that was only meaningful together '
  'with CUS_CODE. The ETL must resolve the pair (CUS_CODE, CUS_MGR) to customer_contact.id. ON DELETE SET NULL: '
  'losing the contact must not block deleting them, and must not destroy the project.';
COMMENT ON COLUMN project.cus_mgr_name IS
  'Legacy CUS_MGR_NAME. Denormalised copy of customer_contact.cus_mgr_name. customer_contact_id is '
  'authoritative.';
COMMENT ON COLUMN project.prj_field IS
  'Legacy PRJ_FIELD. The COARSE subject field, chosen from the PRJCAT domain of sys_code. This is the column '
  'the reports'' 분야별 dimension resolves, by LEFT JOIN to sys_code.code, and the coarse list exists so that '
  'breakdown has usably few buckets. prj_field2 is deliberately NOT reported on: a job counted under two fields '
  'would double the revenue of any breakdown that summed the bars. A retired code with no sys_code row falls '
  'through to "(unassigned)" rather than dropping the job, so unset and retired are indistinguishable on the '
  'report -- query this column directly to tell them apart. The FK is to sys_code (code) and so does not by '
  'itself forbid a FIELD code here; the domain is enforced by the dropdown. If the dropdown is not enough, '
  'narrow it with a CHECK on the domain rather than by changing the FK.';
COMMENT ON COLUMN project.prj_field2 IS
  'Legacy PRJ_FIELD2. The DETAILED subject field, chosen from the FIELD domain of sys_code -- the same '
  'eighteen-value list that customer.cus_field and translator.tran_field read, which is why those values stay '
  'under FIELD and only the coarse list was added. Legacy declared FIELD2 before FIELD in the table; the column '
  'order here puts the primary first, which is harmless but worth knowing when diffing against the old DDL.';
COMMENT ON COLUMN project.prj_state IS
  'Legacy PRJ_STATE. Workflow status of the project. Left as unconstrained text with NO CHECK and NO FK to '
  'sys_code on purpose: live data contains retired status values that no longer exist in SY_CODE, so either a '
  'CHECK or an FK would hard-fail the ETL. Profile the distinct values post-migration, then add a constraint.';
COMMENT ON COLUMN project.prj_invoice_state IS
  'Legacy PRJ_INVOICE_STATE. Has the project been invoiced yet. Unconstrained text -- see prj_state.';
COMMENT ON COLUMN project.prj_money_state IS
  'Legacy PRJ_MONEY_STATE. Has payment been received. Unconstrained text -- see prj_state.';
COMMENT ON COLUMN project.inv_code IS
  'Legacy INV_CODE. The customer invoice this project was billed on; corresponds to '
  'invoice_customer.inv_cus_code. NOT declared as an FK: legacy rows reference invoice codes for invoices that '
  'were subsequently deleted, and the relationship is informational on this table.';
COMMENT ON COLUMN project.inv_dt IS
  'Legacy INV_DT, nvarchar(30) -> date. Date the project was invoiced.';
COMMENT ON COLUMN project.prj_sday IS
  'Legacy PRJ_SDAY. Project start date. nvarchar(30) holding ''2026-10-26'' -> real date; this is the single '
  'most-filtered column in the application.';
COMMENT ON COLUMN project.prj_sday_time IS
  'Legacy PRJ_SDAY_TIME, e.g. ''18:00''. Kept as a SEPARATE time column rather than merged into prj_sday: the UI '
  'edits date and time independently and the time is frequently absent (NULL), which a timestamp could not '
  'represent.';
COMMENT ON COLUMN project.prj_eday IS
  'Legacy PRJ_EDAY. Project due/end date.';
COMMENT ON COLUMN project.prj_eday_time IS
  'Legacy PRJ_EDAY_TIME. Due time; see prj_sday_time for why it is separate.';
COMMENT ON COLUMN project.prj_content IS
  'Legacy PRJ_CONTENT, nvarchar(3000). Free-text project instructions. Length limit dropped -- text costs '
  'nothing extra in Postgres.';
COMMENT ON COLUMN project.deleted IS
  'Legacy DEL_YN (Y/N). Soft delete; drives the WHERE NOT deleted partial indexes.';
COMMENT ON COLUMN project.acceptance_status IS
  'NEOTMS only, no legacy column. Whether the assigned PM (prj_pm_id) has taken this project on: 0 = assigned '
  'and unanswered, 1 = accepted, -1 = rejected. Written ONLY by ProjectAcceptanceOps, which requires the caller '
  'to BE prj_pm_id and the current value to be 0 -- there is no un-accept, deliberately. RESET TO 0 whenever '
  'prj_pm_id changes, because the answer belonged to the previous PM and the new one has not been asked; that '
  'reset is a CASE in ProjectUpdateOps and fires only when the id actually differs, so an edit that re-submits '
  'the same PM does not wipe an acceptance. Every non-zero value also has a row in project_acceptance; this '
  'column is the CURRENT answer, that table is the history. Existing rows were left at 0 by db/005 rather than '
  'backfilled to 1 -- an acceptance nobody gave is not a fact worth inventing.';
COMMENT ON COLUMN project.prj_prepay_short IS
  'Amount still to settle outside prepayments (shortfall of prepay-linked jobs + totals of unlinked jobs), last '
  'computed by neotms_prepay_sync_project. NULL when no live job of the project draws on a prepayment.';
COMMENT ON COLUMN project.prj_pay_method IS
  '사용 안 함 (db/026 에서 project_billing 으로 옮김). 옛 정산 결제 방식 (db/024).';
COMMENT ON COLUMN project.prj_pay_day IS
  '사용 안 함 (db/026 에서 project_billing 으로 옮김). 옛 정산일 (db/024).';
COMMENT ON COLUMN project.prj_pm_extra IS
  'Additional 총괄PMs beyond prj_pm_id (db/031, IMC form). Treated exactly like prj_pm_id for acceptance, PM '
  'sheet, workspace and row scope. Staff ids; no FK (arrays cannot carry one) - the server checks each id '
  'exists and holds the PM or IMC attribute when it is written.';

-- ---------------------------------------------------------------------
-- project_acceptance
-- ---------------------------------------------------------------------
-- project_acceptance  (NEOTMS only)
-- One row per answer a PM gave about a project. Append-only.
--
-- WHY A TABLE AND NOT JUST THE COLUMN
--   project.acceptance_status says what the answer is NOW. It cannot say
--   who gave it, when, or what the previous PM said before the project was
--   moved -- and the reset on reassignment deliberately destroys that. A
--   rejected project is reassigned and accepted by somebody else; the
--   question "who turned this down, and why" is then unanswerable from the
--   column alone, and it is the question somebody asks.
--
-- NO UNIQUE CONSTRAINT, on purpose. A project can collect several rows:
--   assigned to A who rejected, reassigned to B who accepted, and -- if it
--   comes back to A later -- answered by A a second time. A UNIQUE on
--   (project_id) or (project_id, staff_id) would turn the history into one
--   row and lose exactly what this table exists for.
--
-- NO 0 ROWS. The CHECK allows only 1 and -1: 0 means "not yet answered",
--   which is the ABSENCE of an answer and therefore the absence of a row.
--   A row saying 0 would be a record of nothing having happened.
--
-- NO updated_at, NO deleted. An audit row is never edited and never
--   retracted. ON DELETE CASCADE on the project because this is part of
--   that project's history and has no meaning without it; the application
--   only ever soft-deletes a project, so the cascade fires only on a
--   genuine hard delete. ON DELETE RESTRICT on the staff member, like
--   every other staff reference -- somebody who answered cannot be erased.

CREATE TABLE project_acceptance (
  id                 bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id         bigint NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  staff_id           bigint NOT NULL REFERENCES staff (id) ON DELETE RESTRICT,
  acceptance_status  smallint NOT NULL,
  note               text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  created_by         text,
  created_ip         inet,
  CONSTRAINT ck_project_acceptance_answer CHECK ((acceptance_status IN (-1, 1)))
);

COMMENT ON TABLE project_acceptance IS
  'Every accept or reject a PM has given on a project. NEOTMS only -- no legacy table. Append-only and '
  'deliberately without a UNIQUE constraint: a project reassigned after a rejection collects a second row, and '
  'that sequence is the thing being recorded. project.acceptance_status is the current answer; this is how it '
  'was arrived at. A row exists for every non-zero value of that column, and 0 (unanswered) has no row -- see '
  'the CHECK.';
COMMENT ON COLUMN project_acceptance.staff_id IS
  'The PM who answered -- the caller, which the write path has already proved equal to project.prj_pm_id at the '
  'time. Not a copy of prj_pm_id read afterwards: by the time anybody reads this row the project may have been '
  'reassigned, which is precisely why the answer records its own author.';
COMMENT ON COLUMN project_acceptance.acceptance_status IS
  '1 accepted, -1 rejected. Same vocabulary as project.acceptance_status minus 0, which is the absence of an '
  'answer.';
COMMENT ON COLUMN project_acceptance.note IS
  'Optional free text the PM gave with the answer. The reason a rejection is actionable: without it the sales '
  'manager learns only that the project came back, and has to telephone to find out why. Optional rather than '
  'required on rejection because a blank reason given under protest ("-") is worse than none.';

-- ---------------------------------------------------------------------
-- project_template
-- ---------------------------------------------------------------------

CREATE TABLE project_template (
  id              bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  tpl_key         text NOT NULL,
  tpl_label       text NOT NULL,
  tpl_group       text NOT NULL DEFAULT 'weekly'::text,
  ord_no          integer NOT NULL DEFAULT 0,
  name_fmt        text NOT NULL,
  customer_name   text NOT NULL,
  coin_code       text NOT NULL DEFAULT 'USD'::text,
  cus_mgr_name    text,
  field_name      text,
  task_type       text NOT NULL DEFAULT '번역'::text,
  src_lang        text NOT NULL DEFAULT '영어'::text,
  tgt_lang        text NOT NULL DEFAULT '한국어'::text,
  job_unit_price  numeric(18,6),
  lead_pm_name    text,
  sales_name      text,
  po_lines        jsonb NOT NULL DEFAULT '[]'::jsonb,
  active          boolean NOT NULL DEFAULT true,
  deleted         boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      text,
  updated_at      timestamptz,
  updated_by      text,
  CONSTRAINT project_template_name_fmt_check CHECK (((length(name_fmt) >= 1) AND (length(name_fmt) <= 300))),
  CONSTRAINT project_template_tpl_group_check CHECK ((tpl_group IN ('weekly', 'extra'))),
  CONSTRAINT project_template_tpl_label_check CHECK (((length(tpl_label) >= 1) AND (length(tpl_label) <= 100)))
);

COMMENT ON TABLE project_template IS
  'Project templates for [템플릿 프로젝트 생성] (db/055, 2026-12-18). Customer/translator/staff are stored BY NAME and '
  'resolved when the template is run. name_fmt tokens: {ymd} yymmdd, {ym} yymm. po_lines: [{translator, work, '
  'unit|null, price|null}] - price null = look it up in the translator rate card, a number = fixed. tpl_group: '
  'weekly = in the weekly batch, extra = selectable only.';

-- ---------------------------------------------------------------------
-- job
-- ---------------------------------------------------------------------

CREATE TABLE job (
  id                  bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  job_code            text NOT NULL UNIQUE,
  project_id          bigint NOT NULL REFERENCES project (id) ON DELETE RESTRICT,
  job_name            text,
  work_code           text REFERENCES sys_code (code) ON DELETE RESTRICT,
  job_pm_id           bigint REFERENCES staff (id) ON DELETE RESTRICT,
  job_pm_name         text,
  job_type            text NOT NULL DEFAULT 'LINGUISTICS'::text REFERENCES sys_code (code) ON DELETE RESTRICT,
  coin_code           varchar(20) REFERENCES currency (coin_code) ON DELETE RESTRICT,
  coin_rate           numeric(18,6),
  job_price_sum       numeric(18,2),
  job_price_ksum      numeric(18,2),
  job_sday            date,
  job_sday_time       time without time zone,
  job_eday            date,
  job_eday_time       time without time zone,
  job_memo            text,
  job_state           text,
  deleted             boolean NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz,
  created_by          text,
  created_ip          inet,
  job_group           text,
  job_price_vat       numeric(18,2),
  prepay_id           bigint,
  prepay_linked_at    timestamptz,
  job_price_vat_incl  boolean NOT NULL DEFAULT false,
  job_pm_extra        bigint[] NOT NULL DEFAULT '{}'::bigint[],
  job_subtasks        jsonb NOT NULL DEFAULT '[]'::jsonb,
  job_periods         jsonb NOT NULL DEFAULT '[]'::jsonb,
  CONSTRAINT job_id_type_key UNIQUE (id, job_type)
);

COMMENT ON TABLE job IS
  'A single deliverable within a project: one language pair, one service type, one price. Legacy PRJTB_JOB, PK (PRJ_CODE, JOB_CODE).
REVENUE IS BOOKED HERE. job_price_sum (original currency) and job_price_ksum (KRW) are what the reports sum as revenue; the matching cost sits on purchase_order. Margin for a job = job.job_price_ksum - SUM(purchase_order.po_price_ksum) over its POs.
ETL NOTE: legacy had no FK from PRJTB_JOB to PRJTB_MAIN, so jobs whose PRJ_CODE has no project row are expected and must be reconciled before project_id will validate. A job can also be MOVED between projects -- see job_move_log.';
COMMENT ON COLUMN job.job_code IS
  'Legacy JOB_CODE. Natural key, externally visible. CAUTION: the legacy PK was the COMPOSITE (PRJ_CODE, '
  'JOB_CODE), so global uniqueness of JOB_CODE alone is an ASSUMPTION -- supported by the fact that LOG_JOB '
  'records moving a job between projects while keeping its code, but the ETL MUST verify it and report '
  'duplicates before this UNIQUE constraint can be created.';
COMMENT ON COLUMN job.project_id IS
  'Legacy PRJ_CODE. RESTRICT: a project with jobs cannot be deleted, because deleting it would silently destroy '
  'booked revenue.';
COMMENT ON COLUMN job.work_code IS
  'Service type (translation, proofreading, DTP, ...).';
COMMENT ON COLUMN job.job_pm_id IS
  'Legacy JOB_PM (held SY_MGR.MGR_ID). The PM accountable for this job. This is the column the reports'' "PM" '
  'dimension groups on -- the JOB-level PM, which can differ from project.prj_pm_id -- and one of the three '
  'ownership columns the reports'' row-level scope ORs together.';
COMMENT ON COLUMN job.job_pm_name IS
  'Legacy JOB_PM_NAME. Denormalised copy of staff.mgr_name. job_pm_id is AUTHORITATIVE; this is a maintained '
  'copy for the job list screen and is covered by a 2-gram search index.';
COMMENT ON COLUMN job.job_type IS
  '업무 구분. A sys_code child of the JOBTYPE domain -- LINGUISTICS, MICE or IMC. New in NEOTMS; legacy PRJTB_JOB '
  'had no such column, which is why the DEFAULT is LINGUISTICS and why it is kept permanently (the ETL does not '
  'know this column). Decides which detail table carries this job''s type-specific payload -- see the four '
  'detail tables.';
COMMENT ON COLUMN job.coin_code IS
  'Transaction currency for this job.';
COMMENT ON COLUMN job.coin_rate IS
  'The FX rate this job was EXCHANGED at, or NULL if it has not been exchanged. Read it as a settlement flag '
  'with a value attached. NULL + a non-KRW coin_code = an OPEN position, whose KRW figure the reports compute '
  'from fx_rate_latest when they run; NOT NULL = SETTLED, and job_price_ksum is then the frozen booked figure, '
  'which a report re-run years later must reproduce and does. Set to 1 by the console''s 원화로 환산 button, which '
  'simultaneously rewrites coin_code to KRW.';
COMMENT ON COLUMN job.job_price_sum IS
  'Total revenue for this job in the ORIGINAL currency (coin_code). Legacy JOB_PRICE_SUM, nvarchar(200) -> '
  'numeric(18,2). STAYS ON THE PARENT for every 업무 구분: on a LINGUISTICS job the console derives it from '
  'job_detail_linguistic.job_volume x job_price less job_price_dis, and on a MICE or IMC job the user enters it '
  'directly, because that work is not billed per unit. The server stores what it is given either way.';
COMMENT ON COLUMN job.job_price_ksum IS
  'Legacy JOB_PRICE_KSUM. "KSUM" = KRW-converted total, as opposed to job_price_sum, the original-currency '
  'total. AUTHORITATIVE FOR A SETTLED ROW (coin_code = KRW, or coin_rate IS NOT NULL) -- it may have been '
  'hand-adjusted after a negotiation and invoiced at that figure, so nothing recomputes it. For an OPEN row '
  '(non-KRW currency, coin_rate IS NULL) the reports IGNORE it in favour of job_price_sum x '
  'fx_rate_latest.rate, and it serves only as the fallback for a currency fx_rate has never carried a quote '
  'for. Margin is revenue minus the sum of the job''s POs'' KRW cost, derived per query and never stored.';
COMMENT ON COLUMN job.job_sday IS
  'Job start date. Legacy nvarchar(30) -> date.';
COMMENT ON COLUMN job.job_sday_time IS
  'Start time; kept separate from the date because the UI edits them separately and it is often absent.';
COMMENT ON COLUMN job.job_eday IS
  'Job delivery/due date, and the BUSINESS DATE of every report: delivery is when revenue is recognised, so a '
  'job is counted in the period it was delivered in, not the one it was created or invoiced in. Every report '
  'range is a range over this column (ix_job_eday), which makes it the one date the reports cannot do without '
  '-- a job with a NULL job_eday belongs to no period and therefore appears in no report at all.';
COMMENT ON COLUMN job.job_eday_time IS
  'Delivery time; see job_sday_time.';
COMMENT ON COLUMN job.job_memo IS
  'Legacy JOB_MEMO, nvarchar(max). Internal working notes.';
COMMENT ON COLUMN job.job_state IS
  'Legacy JOB_STATE. Workflow status. Unconstrained text with no CHECK and no sys_code FK -- live data contains '
  'retired status values; see project.prj_state.';
COMMENT ON COLUMN job.deleted IS
  'Legacy DEL_YN (Y/N). Soft delete. IMPORTANT for reporting: deleted jobs must be excluded from revenue, which '
  'is why every report query carries `j.deleted = false` -- written as `= false` rather than `NOT deleted` so '
  'it matches the WHERE NOT deleted predicate of ix_job_eday and the report stays an index scan.';
COMMENT ON COLUMN job.job_group IS
  'Job group code: letter + company-wide number from job_group_seq + two random [a-z0-9] (J6000a7, since '
  'db/028). Jobs created together from one job form share it; regrouped from the project page.';
COMMENT ON COLUMN job.job_price_vat IS
  'VAT amount in KRW (supply amount = job_price_ksum; VAT-inclusive total = job_price_ksum + job_price_vat). '
  'NULL for foreign-currency jobs and for jobs exchanged from a foreign currency (zero-rated). Not revenue: '
  'reports keep summing job_price_ksum.';
COMMENT ON COLUMN job.prepay_id IS
  'The prepayment this job''s revenue is drawn from (선결제 소진). Set per job or job group, never per project.';
COMMENT ON COLUMN job.prepay_linked_at IS
  'When prepay_id was last set. Jobs draw on the prepayment in this order (then by id).';
COMMENT ON COLUMN job.job_price_vat_incl IS
  'True when the unit price / discount (linguistic) or the typed total (non-linguistic) were entered '
  'VAT-inclusive. Stored amounts are unchanged in meaning: job_price_sum = job_price_ksum = supply amount '
  '(revenue), job_price_vat = VAT; only job_price and job_price_dis keep the inclusive figures as typed. KRW '
  'jobs only; default false.';
COMMENT ON COLUMN job.job_pm_extra IS
  'Additional 담당PMs beyond job_pm_id (db/031, IMC form). Treated like job_pm_id for the PM sheet and row scope.';
COMMENT ON COLUMN job.job_subtasks IS
  'IMC 세부작업 (db/031): the budget breakdown of ONE job, not separate jobs. Array of {major, minor, face, '
  'faceVatIncl, real}; face is the 액면 예산 as entered (VAT-inclusive when faceVatIncl), real is the 실 예산 '
  '(supply). Display only - nothing sums it into revenue.';
COMMENT ON COLUMN job.job_periods IS
  '과업 일자 목록 (db/041, MICE 작업): [{start, end, oneDay}], 날짜는 YYYY-MM-DD. job_sday/job_eday 는 가장 이른 start / 가장 늦은 '
  'end.';

-- ---------------------------------------------------------------------
-- purchase_order
-- ---------------------------------------------------------------------

CREATE TABLE purchase_order (
  id                     bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  po_code                text NOT NULL UNIQUE,
  project_id             bigint REFERENCES project (id) ON DELETE RESTRICT,
  job_id                 bigint NOT NULL REFERENCES job (id) ON DELETE RESTRICT,
  po_name                text,
  po_work_code           text REFERENCES sys_code (code) ON DELETE RESTRICT,
  po_cat_use             boolean NOT NULL DEFAULT false,
  po_cat_word            numeric(14,2),
  po_cat_mid             numeric(14,2),
  po_cat_stotal          numeric(14,2),
  po_pm_id               bigint REFERENCES staff (id) ON DELETE RESTRICT,
  po_pm_name             text,
  translator_id          bigint REFERENCES translator (id) ON DELETE RESTRICT,
  po_tran_name           text,
  po_type                text NOT NULL DEFAULT 'LINGUISTICS'::text REFERENCES sys_code (code) ON DELETE RESTRICT,
  po_coin_code           varchar(20) REFERENCES currency (coin_code) ON DELETE RESTRICT,
  po_coin_rate           numeric(18,6),
  po_price_sum           numeric(18,2),
  po_price_ksum          numeric(18,2),
  po_tax                 numeric(18,3),
  po_tax_price           numeric(18,2),
  po_tax_sum             numeric(18,2),
  po_sday                date,
  po_sday_time           time without time zone,
  po_eday                date,
  po_eday_time           time without time zone,
  po_lang                text,
  po_content             text,
  po_approved            boolean NOT NULL DEFAULT false,
  po_approved_at         timestamptz,
  po_approved_by         text,
  po_invoice_state       text,
  po_money_state         text,
  po_money_day           date,
  po_money_price         numeric(18,2),
  po_money_gubun         text,
  invoice_translator_id  bigint,
  inv_code               text,
  inv_dt                 date,
  deleted                boolean NOT NULL DEFAULT false,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz,
  created_by             text,
  created_ip             inet,
  po_cat_detail          jsonb,
  po_subtask             text,
  po_major               text,
  po_vendor              text,
  po_pay_method          text,
  po_spender             text,
  CONSTRAINT po_id_type_key UNIQUE (id, po_type)
);

COMMENT ON TABLE purchase_order IS
  'Purchase order issued to a translator for part or all of a job. Legacy PRJTB_PO, PK (PRJ_CODE, JOB_CODE, PO_CODE).
COST IS BOOKED HERE. po_price_sum (original currency) / po_price_ksum (KRW) are what the reports sum as cost. Margin = job revenue - PO cost, so one job may carry several POs (translation + proofreading, or a split delivery) and the sum of their costs is the job''s cost.
ETL NOTE: legacy had NO FK from PRJTB_PO to PRJTB_JOB or PRJTB_MAIN, so POs whose JOB_CODE or PRJ_CODE has no parent row are expected and must be reconciled before job_id / project_id will validate. ON DELETE RESTRICT: a job carrying POs cannot be deleted, because that would silently destroy booked cost.';
COMMENT ON COLUMN purchase_order.po_code IS
  'Legacy PO_CODE, e.g. LPO_149817. Natural key. PRINTED ON THE PURCHASE ORDER SENT TO THE TRANSLATOR and '
  'quoted on their invoice -- never regenerate. Globally unique in practice even though the legacy PK was '
  'composite; the ETL must verify.';
COMMENT ON COLUMN purchase_order.project_id IS
  'Legacy PRJ_CODE, denormalised onto the PO in legacy (it is derivable via job_id -> project_id). RETAINED '
  'because the PO list and report screens filter on it directly and the extra join is avoidable. The ETL must '
  'ensure it agrees with job.project_id; they can disagree after a job move (see job_move_log).';
COMMENT ON COLUMN purchase_order.job_id IS
  'Legacy JOB_CODE. The job whose cost this PO represents.';
COMMENT ON COLUMN purchase_order.po_work_code IS
  'Service type purchased (translation, proofreading, ...).';
COMMENT ON COLUMN purchase_order.po_cat_use IS
  'Legacy PO_CAT_USE (Y/N) -> boolean. Was a CAT-tool analysis used to price this PO (weighted word counts) '
  'rather than a flat volume.';
COMMENT ON COLUMN purchase_order.po_cat_word IS
  'Legacy PO_CAT_WORD, nvarchar(200) -> numeric(14,2). A word count from the CAT-tool analysis. PRECISE MEANING '
  'UNCONFIRMED: most plausibly the new/no-match word count. Treat the three po_cat_* columns as "CAT analysis '
  'figures of unverified breakdown" until the analysis template is checked.';
COMMENT ON COLUMN purchase_order.po_cat_mid IS
  'Legacy PO_CAT_MID. MEANING UNCONFIRMED -- plausibly the fuzzy-match ("middle") band word count. See '
  'po_cat_word.';
COMMENT ON COLUMN purchase_order.po_cat_stotal IS
  'Legacy PO_CAT_STOTAL. MEANING UNCONFIRMED -- plausibly the weighted total word count after applying CAT '
  'match discounts ("sum total"). This is the figure most likely multiplied by po_price. See po_cat_word.';
COMMENT ON COLUMN purchase_order.po_pm_id IS
  'Legacy PO_PM. The PM who issued this PO.';
COMMENT ON COLUMN purchase_order.po_pm_name IS
  'Legacy PO_PM_NAME. Denormalised copy of staff.mgr_name; po_pm_id is authoritative.';
COMMENT ON COLUMN purchase_order.translator_id IS
  'Legacy PO_TRAN (held TRANTB_MAIN.TRAN_CODE). The vendor being paid. RESTRICT: a translator with POs cannot '
  'be deleted.';
COMMENT ON COLUMN purchase_order.po_tran_name IS
  'Legacy PO_TRAN_NAME. Denormalised copy of translator.tran_name. translator_id is AUTHORITATIVE; this is a '
  'maintained copy that the PO list screen displays and that carries a Korean 2-gram search index -- it is one '
  'of the most-searched columns in the application.';
COMMENT ON COLUMN purchase_order.po_type IS
  '업무 구분 of this purchase order, INDEPENDENT of its job''s. It defaults from the job when the PO is created and '
  'is editable afterwards, because a MICE conference legitimately carries a LINGUISTICS interpretation PO. Do '
  'not confuse with po_lang (the printed PO''s letterhead language) or with the po_cat_* columns (CAT-tool '
  'analysis).';
COMMENT ON COLUMN purchase_order.po_coin_rate IS
  'The FX rate this purchase order was EXCHANGED at, or NULL if it has not been exchanged. Identical semantics '
  'to job.coin_rate -- NULL on a non-KRW PO means an OPEN position converted at read time, NOT NULL means '
  'SETTLED and po_price_ksum is frozen.';
COMMENT ON COLUMN purchase_order.po_price_sum IS
  'Total cost of this PO in the ORIGINAL currency (po_coin_code). Legacy PO_PRICE_SUM, nvarchar(200) -> '
  'numeric(18,2). STAYS ON THE PARENT for every 업무 구분 -- see job.job_price_sum.';
COMMENT ON COLUMN purchase_order.po_price_ksum IS
  'Legacy PO_PRICE_KSUM. "KSUM" = KRW-converted total (po_price_sum x po_coin_rate for a SETTLED PO). '
  'Authoritative while settled; ignored in favour of po_price_sum x fx_rate_latest.rate while the PO is OPEN, '
  'exactly as job.job_price_ksum is. Note that cost sits one level BELOW revenue -- a job has many POs -- so '
  'the reports sum it through a LATERAL subquery per job rather than a join, which would otherwise multiply the '
  'job''s revenue by its number of POs.';
COMMENT ON COLUMN purchase_order.po_tax IS
  'Legacy PO_TAX, nvarchar(200) -> numeric(18,3). READ AS a RATE/PERCENTAGE (3.300 = Korean 3.3% withholding), on the inference that po_tax (rate) x base = po_tax_price (amount) with po_tax_sum the gross. That reading is NOT confirmed: all three legacy tax columns were nvarchar(200), so any of them could hold an amount instead.
   WIDTH IS DELIBERATELY WIDER THAN THE READING NEEDS. A rate needs numeric(6,3); this is numeric(18,3) so that the column also accepts a tax AMOUNT in KRW or JPY without overflowing. The point is to make a wrong guess a LABELLING problem (the column means something other than the comment says) rather than an ETL problem (the load aborts on the first row over 999.999, mid-migration, with a numeric overflow that names no column value). Narrowing it later is a one-line ALTER; re-running a half-loaded migration is not.
   TO CONFIRM AFTER THE LOAD: SELECT max(po_tax), count(*) FILTER (WHERE po_tax > 100) FROM purchase_order WHERE po_tax IS NOT NULL. A max at or below 100 with no outliers means it is a rate, and this comment stands. Any sizeable count above 100 means it is an amount: change the reading here, retype to numeric(18,2), and switch PurchaseOrderCreateSchema.poTax from RateSchema to MoneySchema.
   Counter-evidence worth weighing: invoice_translator.inv_tax is typed as an amount, and its legacy width was nvarchar(30) rather than 200 -- the two tax columns may not follow the same convention.';
COMMENT ON COLUMN purchase_order.po_tax_price IS
  'Legacy PO_TAX_PRICE. Tax AMOUNT (withholding or VAT) on this PO. See po_tax for the uncertainty caveat.';
COMMENT ON COLUMN purchase_order.po_tax_sum IS
  'Legacy PO_TAX_SUM. Total INCLUDING tax, i.e. the amount actually remitted to the translator. See po_tax for '
  'the uncertainty caveat.';
COMMENT ON COLUMN purchase_order.po_sday IS
  'PO start date (when the translator may begin).';
COMMENT ON COLUMN purchase_order.po_sday_time IS
  'Start time; separate column because the UI edits it separately and it is often absent.';
COMMENT ON COLUMN purchase_order.po_eday IS
  'PO deadline -- the date the translator must deliver by. Heavily filtered, and indexed together with '
  'translator_id for the "what does this translator owe us" screen.';
COMMENT ON COLUMN purchase_order.po_eday_time IS
  'Deadline time; see po_sday_time.';
COMMENT ON COLUMN purchase_order.po_lang IS
  'Legacy PO_LANG, nvarchar(10). The LANGUAGE THE PO DOCUMENT IS RENDERED IN (Korean vs English letterhead for '
  'an overseas translator) -- NOT a translation language; po_slang/po_elang carry those. Inference from the '
  'width and its position after the date fields; UNCONFIRMED. Left as text.';
COMMENT ON COLUMN purchase_order.po_content IS
  'Legacy PO_CONTENT, nvarchar(600). Instructions to the translator, reproduced on the PO.';
COMMENT ON COLUMN purchase_order.po_approved IS
  'Has this PO been signed off for payment. NEW IN 015 -- no legacy counterpart; legacy expressed it as the '
  '발주/수락 state difference, which conflated sign-off with progress. Independent of po_state on purpose: a PO can '
  'be approved before work starts and can be in progress without sign-off, and only an approved PO may be '
  'printed and sent (the console refuses, and the 결제 screen is the only place this column is writable). Gated '
  'on the PAYMENT menu, NOT on PURCHASE_ORDER -- issuing a PO and approving one are different authorities, '
  'which is the whole reason for the separate menu id.';
COMMENT ON COLUMN purchase_order.po_approved_at IS
  'When po_approved was last set true. Server-stamped with now(); never accepted from a client, for the reason '
  'po_state_dt is not either -- a client-supplied "when did this happen" is not an audit trail. NULL on every '
  'unapproved PO and on legacy rows approved by section 4 (nothing knows when those were signed off, and '
  'inventing a timestamp would be worse than admitting it).';
COMMENT ON COLUMN purchase_order.po_approved_by IS
  'Who approved it -- staff.mgr_id, matching the convention created_by uses across this schema rather than a '
  'staff FK, because it must survive the approver leaving. Reads ''backfill-015'' on rows approved by section 4, '
  'so "approved by somebody we cannot name" is distinguishable from "approved by a person" in one glance.';
COMMENT ON COLUMN purchase_order.po_invoice_state IS
  'Legacy PO_INVOICE_STATE. Has the translator invoiced us for this PO. Unconstrained text; see po_state.';
COMMENT ON COLUMN purchase_order.po_money_state IS
  'Legacy PO_MONEY_STATE. Have we PAID the translator for this PO. Unconstrained text; see po_state.';
COMMENT ON COLUMN purchase_order.po_money_day IS
  'Legacy PO_MONEY_DAY, nvarchar(30) -> date. Date the translator was paid.';
COMMENT ON COLUMN purchase_order.po_money_price IS
  'Legacy PO_MONEY_PRICE. Amount actually paid, which can differ from po_tax_sum after adjustments. '
  'numeric(18,2).';
COMMENT ON COLUMN purchase_order.po_money_gubun IS
  'Legacy PO_MONEY_GUBUN. "GUBUN" = type/classification: payment method or payment batch type. Left as text, no '
  'FK -- value set UNCONFIRMED.';
COMMENT ON COLUMN purchase_order.invoice_translator_id IS
  'The translator invoice this PO is billed on. NEW IN 015. AUTHORITATIVE for the grouping -- the printed '
  'invoice lists the POs that point here, so this column decides what the document totals. inv_code beside it '
  'is the denormalised copy kept for the ETL and legacy reports (see its own comment for why IT has no FK). '
  'NULL means not yet invoiced, which is every PO before 납품 and the normal state of most of the table.';
COMMENT ON COLUMN purchase_order.inv_code IS
  'Legacy INV_CODE. The translator invoice (invoice_translator.inv_tran_code) this PO was settled on. NOT an FK '
  '-- legacy references invoices that were later deleted.';
COMMENT ON COLUMN purchase_order.inv_dt IS
  'Legacy INV_DT -> date. Date of that translator invoice.';
COMMENT ON COLUMN purchase_order.deleted IS
  'Legacy DEL_YN (Y/N). Soft delete. Deleted POs must be excluded from cost, which is why the reports'' cost '
  'LATERAL filters `po.deleted = false` -- spelled `= false` to match the WHERE NOT deleted predicate of '
  'ix_po_job.';
COMMENT ON COLUMN purchase_order.po_cat_detail IS
  'CAT analysis table of the PO form: {"words":[rep,100,95,85,75,50,new],"weights":[...%]}. Subtotal per band = '
  'round(words * weight / 100), total = sum of subtotals = the PO volume in words. Weights are stored as '
  'applied so a later change of the defaults does not alter issued POs. po_cat_word / po_cat_mid / '
  'po_cat_stotal keep being filled (new words / 95-50% words / weighted total).';
COMMENT ON COLUMN purchase_order.po_subtask IS
  'IMC PO 소분류 (db/031): which 세부작업 (job.job_subtasks[].minor) this spend belongs to. Free text copied from the '
  'job at the time; not a reference.';
COMMENT ON COLUMN purchase_order.po_major IS
  'MICE PO 대분류 (db/042)';
COMMENT ON COLUMN purchase_order.po_vendor IS
  'MICE PO 협력업체 (db/042)';
COMMENT ON COLUMN purchase_order.po_pay_method IS
  'MICE PO 결제방식 — 계좌이체/법인카드/세금계산서/직접 입력 (db/042)';
COMMENT ON COLUMN purchase_order.po_spender IS
  'MICE PO 지출자명 (db/042)';


-- =====================================================================
-- SECTION 7 -- linguist tasks and invoicing
-- =====================================================================

-- ---------------------------------------------------------------------
-- linguist_task
-- ---------------------------------------------------------------------

CREATE TABLE linguist_task (
  id            bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  ling_code     text NOT NULL UNIQUE,
  prj_log       text,
  ling_eday     date,
  ling_etime    time without time zone,
  ling_pm_id    bigint REFERENCES staff (id) ON DELETE RESTRICT,
  ling_tran_id  bigint REFERENCES translator (id) ON DELETE RESTRICT,
  ling_word     numeric(14,2),
  ling_memo     text,
  ling_chk      text,
  ling_state    text,
  ling_id       text,
  ling_name     text,
  deleted       boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    text
);

COMMENT ON TABLE linguist_task IS
  'In-house linguist work queue. Legacy LINGTB_MAIN, PK LING_CODE. "LING" = linguist. Tracks internal '
  'linguistic work (review, QA, terminology) with a deadline and a word count, separately from the '
  'project/job/PO chain. CAUTION: this table''s role is the least well understood of the migrated set -- several '
  'columns below could not be identified with confidence. It has no legacy FKs; references to missing '
  'staff/translator rows must be reconciled before the FKs here will validate.';
COMMENT ON COLUMN linguist_task.ling_code IS
  'Legacy LING_CODE. Natural key.';
COMMENT ON COLUMN linguist_task.prj_log IS
  'Legacy PRJ_LOG, nvarchar(200). PURPOSE NOT DETERMINED. The name suggests a project reference or a free-text '
  'activity log; at nvarchar(200) it is too wide for a PRJ_CODE and too narrow for a real log. Carried over '
  'verbatim as text, with no FK, pending inspection of the ASP screen that writes it.';
COMMENT ON COLUMN linguist_task.ling_eday IS
  'Legacy LING_EDAY -> date. Deadline for the linguist task.';
COMMENT ON COLUMN linguist_task.ling_etime IS
  'Legacy LING_ETIME -> time. Deadline time, kept as a separate column from ling_eday per the date/time '
  'convention.';
COMMENT ON COLUMN linguist_task.ling_pm_id IS
  'Legacy LING_PM. The PM who raised the task.';
COMMENT ON COLUMN linguist_task.ling_tran_id IS
  'Legacy LING_TRAN. The linguist/translator the task is assigned to, resolved to translator.id.';
COMMENT ON COLUMN linguist_task.ling_word IS
  'Legacy LING_WORD, nvarchar(30) -> numeric(14,2). Word count for the task.';
COMMENT ON COLUMN linguist_task.ling_chk IS
  'Legacy LING_CHK. "CHK" = checked flag. NOT converted to boolean: the legacy column is nvarchar(30), far too '
  'wide for Y/N, which suggests it holds something other than a flag (possibly a checker''s name or a check '
  'result code). INTENT NOT CONFIRMED -- left as text.';
COMMENT ON COLUMN linguist_task.ling_state IS
  'Legacy LING_STATE. Workflow status. Unconstrained text; see project.prj_state.';
COMMENT ON COLUMN linguist_task.ling_id IS
  'Legacy LING_ID, nvarchar(30). PURPOSE NOT DETERMINED -- it is NOT the PK (ling_code is) and it is NOT the '
  'audit REG_ID (that is created_by). Possibly the mgr_id of the person who performed the check. Carried over '
  'verbatim; do not build logic on it until confirmed.';
COMMENT ON COLUMN linguist_task.ling_name IS
  'Legacy LING_NAME, nvarchar(30). PURPOSE NOT DETERMINED; most likely the display name paired with ling_id. '
  'Carried over verbatim.';
COMMENT ON COLUMN linguist_task.deleted IS
  'Legacy DEL_YN (Y/N). Soft delete.';
COMMENT ON COLUMN linguist_task.created_at IS
  'Legacy REG_DT. Note LINGTB_MAIN had no UPD_DT, so there is no updated_at column here.';

-- ---------------------------------------------------------------------
-- invoice_customer
-- ---------------------------------------------------------------------

CREATE TABLE invoice_customer (
  id            bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  inv_cus_code  text NOT NULL UNIQUE,
  customer_id   bigint REFERENCES customer (id) ON DELETE RESTRICT,
  cus_name      text,
  mgr_code      text,
  mgr_name      text,
  inv_mgr       text,
  inv_mgr_name  text,
  inv_gubun     text,
  inv_day       date,
  inv_last_day  date,
  inv_mo_state  text,
  inv_state     text,
  inv_total     numeric(18,2),
  inv_vat       numeric(18,3),
  inv_memo      text,
  coin_code     varchar(20) REFERENCES currency (coin_code) ON DELETE RESTRICT,
  inv_p_job     numeric(18,2),
  inv_p_dis     numeric(18,2),
  inv_p_vat     numeric(18,2),
  inv_p_total   numeric(18,2),
  deleted       boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    text,
  created_ip    inet
);

COMMENT ON TABLE invoice_customer IS
  'Customer invoice (receivable). Legacy INVTB_CUS, PK INV_CUS_CODE. Groups the billable jobs for a customer '
  'over a billing period; project.inv_code / purchase_order.inv_code point back here by code. ETL NOTE: '
  'references to deleted customers must be reconciled before customer_id will validate.';
COMMENT ON COLUMN invoice_customer.inv_cus_code IS
  'Legacy INV_CUS_CODE. Natural key. PRINTED ON THE INVOICE SENT TO THE CUSTOMER -- never regenerate.';
COMMENT ON COLUMN invoice_customer.cus_name IS
  'Denormalised copy of customer.cus_name AS AT ISSUE TIME. customer_id is authoritative for the relationship, '
  'but note that on an invoice the historical name is arguably the correct thing to display -- do not "fix" '
  'this value on a customer rename.';
COMMENT ON COLUMN invoice_customer.mgr_code IS
  'Legacy MGR_CODE with its paired MGR_NAME. The customer-side contact for this invoice. Kept as text, NOT an '
  'FK: the legacy value could be either a CUSTB_MGR seq or a SY_MGR id and the two cannot be told apart without '
  'profiling. MAPPING UNCONFIRMED.';
COMMENT ON COLUMN invoice_customer.mgr_name IS
  'Display name paired with mgr_code.';
COMMENT ON COLUMN invoice_customer.inv_mgr IS
  'Legacy INV_MGR with its paired INV_MGR_NAME. The internal staff member who ISSUED the invoice (holds a '
  'SY_MGR.MGR_ID). Left as text rather than an FK to staff for the same reason as created_by -- legacy rows '
  'name staff who have since been deleted.';
COMMENT ON COLUMN invoice_customer.inv_mgr_name IS
  'Display name paired with inv_mgr.';
COMMENT ON COLUMN invoice_customer.inv_gubun IS
  'Legacy INV_GUBUN. "GUBUN" = type/classification of invoice (e.g. monthly consolidated vs per-project). '
  'Unconstrained text, value set UNCONFIRMED.';
COMMENT ON COLUMN invoice_customer.inv_day IS
  'Legacy INV_DAY -> date. Invoice issue date.';
COMMENT ON COLUMN invoice_customer.inv_last_day IS
  'Legacy INV_LAST_DAY -> date. Read as the payment DUE date (last day to pay). Could alternatively be the '
  'closing date of the billing period; UNCONFIRMED.';
COMMENT ON COLUMN invoice_customer.inv_mo_state IS
  'Legacy INV_MO_STATE. "MO" denotes the payment/settlement side throughout the invoice tables: payment status '
  'for this invoice. Unconstrained text.';
COMMENT ON COLUMN invoice_customer.inv_state IS
  'Legacy INV_STATE. Invoice lifecycle status (draft / issued / cancelled). Unconstrained text.';
COMMENT ON COLUMN invoice_customer.inv_total IS
  'Legacy INV_TOTAL, nvarchar(200) -> numeric(18,2). Headline invoice total. Note the invoice also carries the '
  'inv_p_* breakdown below; where they disagree the breakdown is the more granular record.';
COMMENT ON COLUMN invoice_customer.inv_vat IS
  'Legacy INV_VAT, nvarchar(10) -> numeric(18,3). READ AS a VAT RATE (Korean VAT is 10), on two pieces of circumstantial evidence: the narrow legacy width (10, against 200 for the amount columns) and the existence of inv_p_vat, which plainly holds the amount. Stronger evidence than the po_tax case, but still not confirmation.
   WIDTH IS DELIBERATELY WIDER THAN THE READING NEEDS, for the reason given at length on purchase_order.po_tax: nvarchar(10) will hold "1234567.89" just as happily as "10", and a numeric(6,3) column turns the wrong guess into an ETL that aborts part-loaded rather than a comment that needs correcting.
   TO CONFIRM AFTER THE LOAD: SELECT max(inv_vat), count(*) FILTER (WHERE inv_vat > 100) FROM invoice_customer WHERE inv_vat IS NOT NULL. Values clustered at 10 confirm the rate reading; anything large means it duplicates inv_p_vat and should be retyped numeric(18,2).';
COMMENT ON COLUMN invoice_customer.inv_memo IS
  'Legacy INV_MEMO, nvarchar(4000). Free-text note; length limit dropped.';
COMMENT ON COLUMN invoice_customer.inv_p_job IS
  'Legacy INV_P_JOB. The "P" prefix marks the price breakdown block: sum of job charges before discount and '
  'tax.';
COMMENT ON COLUMN invoice_customer.inv_p_dis IS
  'Legacy INV_P_DIS. Discount amount applied to the invoice.';
COMMENT ON COLUMN invoice_customer.inv_p_vat IS
  'Legacy INV_P_VAT. VAT amount (as opposed to inv_vat, read as the rate).';
COMMENT ON COLUMN invoice_customer.inv_p_total IS
  'Legacy INV_P_TOTAL. Final payable = inv_p_job - inv_p_dis + inv_p_vat. This is the figure the customer pays '
  'and the one invoice_customer_payment reconciles against.';
COMMENT ON COLUMN invoice_customer.deleted IS
  'Legacy DEL_YN (Y/N). Soft delete; invoices are never hard-deleted.';

-- ---------------------------------------------------------------------
-- invoice_customer_payment
-- ---------------------------------------------------------------------

CREATE TABLE invoice_customer_payment (
  id                   bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  invoice_customer_id  bigint NOT NULL UNIQUE REFERENCES invoice_customer (id) ON DELETE CASCADE,
  inv_cus_code         text NOT NULL UNIQUE,
  customer_id          bigint REFERENCES customer (id) ON DELETE RESTRICT,
  cus_name             text,
  coin_code            varchar(20) REFERENCES currency (coin_code) ON DELETE RESTRICT,
  mgr_code             text,
  mgr_name             text,
  inv_mgr_code         text,
  inv_mgr_name         text,
  inv_gubun            text,
  inv_day              date,
  inv_m_state          text,
  inv_p_total          numeric(18,2),
  inv_p_res            numeric(18,2),
  inv_m_gubun          text,
  inv_p_req            numeric(18,2),
  inv_m_day            date,
  reg_name             text,
  deleted              boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now(),
  created_by           text,
  created_ip           inet
);

COMMENT ON TABLE invoice_customer_payment IS
  'Receipt/settlement record against a customer invoice. Legacy INVTB_CUS_MO ("MO" = 입금, money in), PK INV_CUS_CODE.
DESIGN NOTE: the legacy PK was INV_CUS_CODE ALONE, so the legacy model allows only ONE payment row per invoice -- partial payments cannot be represented. That restriction is preserved faithfully by the UNIQUE constraints on invoice_customer_id and inv_cus_code. If instalment/partial payments become a requirement, DROP those two UNIQUE constraints and add a payment sequence column; nothing else in the schema needs to change.
Owned child of invoice_customer, ON DELETE CASCADE. ETL NOTE: payment rows whose INV_CUS_CODE has no INVTB_CUS row must be reconciled before invoice_customer_id will validate.';
COMMENT ON COLUMN invoice_customer_payment.inv_cus_code IS
  'Legacy INV_CUS_CODE, retained alongside invoice_customer_id so the ETL and any legacy report can still join '
  'by code.';
COMMENT ON COLUMN invoice_customer_payment.inv_m_state IS
  'Legacy INV_M_STATE. Settlement status of this receipt. Unconstrained text.';
COMMENT ON COLUMN invoice_customer_payment.inv_p_total IS
  'Legacy INV_P_TOTAL. Invoiced total being settled, copied from invoice_customer.inv_p_total at receipt time.';
COMMENT ON COLUMN invoice_customer_payment.inv_p_res IS
  'Legacy INV_P_RES. Read as the RESIDUAL/outstanding balance after this receipt (inv_p_total - amount '
  'received). UNCONFIRMED; "RES" could also be "received". Typed numeric(18,2) either way, so the typing is '
  'safe even if the label is wrong.';
COMMENT ON COLUMN invoice_customer_payment.inv_m_gubun IS
  'Legacy INV_M_GUBUN. Receipt method/classification (bank transfer, card, offset). Unconstrained text.';
COMMENT ON COLUMN invoice_customer_payment.inv_p_req IS
  'Legacy INV_P_REQ. Read as the amount REQUESTED/claimed. UNCONFIRMED.';
COMMENT ON COLUMN invoice_customer_payment.inv_m_day IS
  'Legacy INV_M_DAY -> date. Date the money was received.';
COMMENT ON COLUMN invoice_customer_payment.reg_name IS
  'Legacy REG_NAME, nvarchar(30). Display name of the person who recorded the receipt -- the name paired with '
  'created_by (REG_ID). Kept because created_by is not an FK and the staff row may be gone.';

-- ---------------------------------------------------------------------
-- invoice_translator
-- ---------------------------------------------------------------------

CREATE TABLE invoice_translator (
  id             bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  inv_tran_code  text NOT NULL UNIQUE,
  coin_code      varchar(20) REFERENCES currency (coin_code) ON DELETE RESTRICT,
  translator_id  bigint REFERENCES translator (id) ON DELETE RESTRICT,
  tran_name      text,
  pm_code        text,
  pm_name        text,
  inv_pm_id      bigint REFERENCES staff (id) ON DELETE RESTRICT,
  inv_day        date,
  inv_sum        numeric(18,2),
  inv_tax        numeric(18,2),
  inv_mo_pday    date,
  inv_mo_state   text,
  inv_mo_gubun   text,
  inv_mo_day     date,
  inv_mo_sum     numeric(18,2),
  inv_mo_tax     numeric(18,2),
  inv_state      text,
  deleted        boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz,
  created_by     text,
  created_ip     inet
);

COMMENT ON TABLE invoice_translator IS
  'Translator invoice / payable. Legacy INVTB_TRAN, PK INV_TRAN_CODE. The cost-side counterpart of invoice_customer: GROUPS THE POs BEING SETTLED WITH ONE TRANSLATOR -- one invoice, several POs, which is what the printed LIST OF INVOICE form shows and why the invoice cannot be folded into purchase_order. Unlike the customer side, payment is tracked on this same row via the inv_mo_* columns rather than in a separate table.
WRITTEN BY THE APPLICATION SINCE 015 (the 결제 section), which added updated_at and inv_pm_id and made purchase_order.invoice_translator_id a real FK for the grouping. inv_sum / inv_tax hold WHAT WAS PRINTED on the document that was sent; purchase_order.po_money_state / po_money_day / po_money_price remain the single source of truth for what has actually been PAID. Nothing reads payment status off this table.
ETL NOTE: references to deleted translators must be reconciled before translator_id will validate.';
COMMENT ON COLUMN invoice_translator.inv_tran_code IS
  'Legacy INV_TRAN_CODE. Natural key, quoted to the translator -- never regenerate.';
COMMENT ON COLUMN invoice_translator.tran_name IS
  'Denormalised copy of translator.tran_name as at issue time; translator_id is authoritative for the '
  'relationship. Carries a Korean 2-gram search index for the payables screen.';
COMMENT ON COLUMN invoice_translator.pm_code IS
  'The PM who approved the payable (holds a SY_MGR.MGR_ID). Text, not an FK -- legacy names deleted staff.';
COMMENT ON COLUMN invoice_translator.pm_name IS
  'Display name paired with pm_code.';
COMMENT ON COLUMN invoice_translator.inv_pm_id IS
  'The PM who issued this invoice -- staff.id. NEW IN 015. pm_code / pm_name are the legacy text pair and are '
  'maintained as copies; this is the one with a foreign key, and it is what the printed signature block joins '
  'to for the issuer''s phone and email, and what the invoice list''s row scope is resolved against.';
COMMENT ON COLUMN invoice_translator.inv_day IS
  'Legacy INV_DAY -> date. Date of the translator''s invoice.';
COMMENT ON COLUMN invoice_translator.inv_sum IS
  'Legacy INV_SUM, nvarchar(200) -> numeric(18,2). Gross amount invoiced by the translator, in coin_code.';
COMMENT ON COLUMN invoice_translator.inv_tax IS
  'Legacy INV_TAX, nvarchar(30) -> numeric(18,2). Withholding tax AMOUNT on this invoice. Typed as an amount '
  '(not a rate) because the paired inv_mo_tax is clearly an amount; the narrow legacy width is a mild '
  'counter-indication, so VERIFY.';
COMMENT ON COLUMN invoice_translator.inv_mo_pday IS
  'Legacy INV_MO_PDAY -> date. Read as the PLANNED payment date (the "P" being planned/promised), as distinct '
  'from inv_mo_day, the actual payment date. UNCONFIRMED.';
COMMENT ON COLUMN invoice_translator.inv_mo_state IS
  'Legacy INV_MO_STATE. Payment status. Unconstrained text.';
COMMENT ON COLUMN invoice_translator.inv_mo_gubun IS
  'Legacy INV_MO_GUBUN. Payment method/classification. Unconstrained text.';
COMMENT ON COLUMN invoice_translator.inv_mo_day IS
  'Legacy INV_MO_DAY -> date. Date the translator was actually paid.';
COMMENT ON COLUMN invoice_translator.inv_mo_sum IS
  'Legacy INV_MO_SUM. Amount actually paid.';
COMMENT ON COLUMN invoice_translator.inv_mo_tax IS
  'Legacy INV_MO_TAX. Tax actually withheld at payment.';
COMMENT ON COLUMN invoice_translator.inv_state IS
  'Legacy INV_STATE. Invoice lifecycle status. Unconstrained text.';
COMMENT ON COLUMN invoice_translator.updated_at IS
  'Last edit. NEW IN 015 -- 002 created this table as an ETL target, and an ETL only ever inserted. NULL on '
  'every migrated row and on any invoice never edited after issue.';

-- ---------------------------------------------------------------------
-- quote
-- ---------------------------------------------------------------------
-- 020: 견적서 (팀장님 2026-12-01).
--
-- 프로젝트 상세의 [견적서 생성] 으로 만든 견적서를 프로젝트에 남긴다. 다시 열어 고치고, 확정하면 PDF·XLSX 로 내려받는다.
--   * doc       : 견적서 내용 전체 — 머리 칸(발행일·고객·담당자 …), 품목 줄(서비스 항목·언어·마감일·페이지·단가·금액),
--                 손으로 고친 합계 칸들. 화면이 쓰는 모양(QuoteDoc) 그대로 둔다. 견적서는 작업과 따로 논다 —
--                 작업이 바뀌어도 이미 만든 견적서는 그대로다.
--   * title     : 목록에 보일 이름 (첫 서비스 항목 등).
--   * total     : 총합계(부가세 포함) — 목록에 보이려고 따로 둔다.
--   * confirmed : 확정 여부 — 확정이면 화면에서 잠기고 다운로드 단추가 나온다.
--
-- 다시 실행해도 된다.

CREATE TABLE quote (
  id          bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id  bigint NOT NULL REFERENCES project (id),
  title       text,
  doc         jsonb NOT NULL DEFAULT '{}'::jsonb,
  total       numeric(18,2),
  confirmed   boolean NOT NULL DEFAULT false,
  deleted     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  text,
  updated_at  timestamptz,
  updated_by  text,
  CONSTRAINT quote_doc_check CHECK ((pg_column_size(doc) <= 262144))
);

COMMENT ON TABLE quote IS
  'Quotations made from a project''s jobs (project detail -> 견적서 생성). doc holds the whole editable quotation as '
  'the frontend''s QuoteDoc JSON (header fields, item lines, manually overridden totals); it is a snapshot '
  'independent of later job edits. total = grand total incl. VAT for lists. confirmed locks editing in the UI '
  'and enables PDF/XLSX download. Soft delete via deleted.';


-- =====================================================================
-- SECTION 8 -- billing, settlement and prepayment
-- =====================================================================

-- ---------------------------------------------------------------------
-- prepayment
-- ---------------------------------------------------------------------

CREATE TABLE prepayment (
  id                bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  prepay_code       text NOT NULL UNIQUE,
  customer_id       bigint REFERENCES customer (id) ON DELETE RESTRICT,
  contact_name      text,
  prepay_name       text NOT NULL,
  supply_amount     numeric(18,2) NOT NULL DEFAULT 0,
  vat_amount        numeric(18,2) NOT NULL DEFAULT 0,
  paid_day          date,
  memo              text,
  deleted           boolean NOT NULL DEFAULT false,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz,
  created_by        text,
  updated_by        text,
  created_ip        inet,
  pay_method        text,
  tax_invoice_day   date,
  cash_receipt_day  date,
  CONSTRAINT prepayment_check CHECK (((supply_amount >= (0)::numeric) AND (vat_amount >= (0)::numeric))),
  CONSTRAINT prepayment_pay_method_chk CHECK (((pay_method IS NULL) OR (pay_method IN ('세금계산서', '카드결제', '현금영수증'))))
);

COMMENT ON TABLE prepayment IS
  'A customer prepayment (선결제), KRW only. Total = supply_amount + vat_amount. Consumed by the jobs that point '
  'at it (job.prepay_id) in link order; see the prepay_allocation view.';
COMMENT ON COLUMN prepayment.pay_method IS
  'Payment method: 세금계산서 (tax invoice) | 카드결제 (card) | 현금영수증 (cash receipt); NULL = not set.';
COMMENT ON COLUMN prepayment.tax_invoice_day IS
  'Tax invoice issue date; used when pay_method = 세금계산서.';
COMMENT ON COLUMN prepayment.cash_receipt_day IS
  'Cash receipt issue date; used when pay_method = 현금영수증.';

-- ---------------------------------------------------------------------
-- project_billing
-- ---------------------------------------------------------------------
-- 026: 프로젝트 청구·정산 (팀장님 2026-12-04).
--
-- 프로젝트 등록·수정 창의 [청구·정산] 탭. 한 프로젝트에 청구 줄·정산 줄을 여러 개 적는다(일부 청구·일부 정산).
--   * kind   : 'bill'   (청구) — method 는 '세금계산서'(세금계산서 발행) · '나라빌'(나라빌 청구) · '현금영수증'(현금영수증 발행)
--              'settle' (정산) — method 는 '카드결제' · '계좌송금'
--              '미청구'·'미정산' 은 줄이 없는 것이다.
--   * day    : 청구일 / 정산일.
--   * amount : 공급가 기준 금액. NULL = '전액' (일부 청구·정산이 아닌 줄) — 매출액이 나중에 바뀌어도 따라간다.
--   * 매출액 = 프로젝트 작업(취소·지운 것 제외)의 job_price_ksum 합. 선결제로 소진된 금액은 청구·정산된 것으로 본다.
--
-- 저장은 프로젝트 단위로 통째 바꾼다(지우고 다시 넣기) — 화면이 늘 전체 목록을 보낸다.
-- 저장한 뒤 neotms_billing_sync_project(pid) 가 상태를 맞춘다:
--   * 프로젝트 : 줄이 하나라도 있으면 '청구·정산', 정산 잔액이 0 이하면 '종료'. 줄을 다 지우면 '납품' 으로 되돌린다.
--                ('취소' 프로젝트는 건드리지 않는다.)
--   * 작업     : 청구 줄이 있고 청구 잔액 > 0 → '일부청구', 청구 잔액 <= 0 → '전체청구'.
--                청구 줄이 없으면 '일부청구'·'전체청구' 였던 작업을 '완료' 로 되돌린다. ('취소' 작업은 그대로.)
--
-- 3. project.prj_state '완료' → '납품' (팀장님 2026-12-04: 진행 상태 목록이 견적/진행/납품/보류/취소/청구·정산/종료 로 바뀜).
-- 4. 옛 정산 칸(db/024 의 prj_pay_method·prj_pay_day)을 청구·정산 줄로 옮긴다. 두 열은 남겨 두지만 더 쓰지 않는다.
--      세금계산서 → 청구 '세금계산서' · 나라빌 → 청구 '나라빌' · 카드결제 → 정산 '카드결제' (금액은 '전액').
--
-- 다시 실행해도 된다.

CREATE TABLE project_billing (
  id          bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id  bigint NOT NULL REFERENCES project (id),
  kind        text NOT NULL,
  method      text NOT NULL,
  day         date,
  amount      numeric(18,2),
  sort        smallint NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  text,
  request_id  bigint,
  files       jsonb NOT NULL DEFAULT '[]'::jsonb,
  amount_vat  numeric(18,2),
  amount_fx   numeric(18,2),
  coin_code   varchar(20) REFERENCES currency (coin_code) ON DELETE RESTRICT,
  CONSTRAINT project_billing_amount_check CHECK (((amount IS NULL) OR (amount >= (0)::numeric))),
  CONSTRAINT project_billing_amount_fx_check CHECK (((amount_fx IS NULL) OR ((amount_fx >= (0)::numeric) AND (coin_code IS NOT NULL)))),
  CONSTRAINT project_billing_amount_vat_check CHECK (((amount_vat IS NULL) OR (amount_vat >= (0)::numeric))),
  CONSTRAINT project_billing_kind_method_check CHECK ((((kind = 'bill'::text) AND (method IN ('세금계산서', '나라빌', '현금영수증'))) OR ((kind = 'settle'::text) AND (method IN ('카드결제', '계좌송금')))))
);

COMMENT ON TABLE project_billing IS
  'Billing (kind=bill: 세금계산서/나라빌/현금영수증) and settlement (kind=settle: 카드결제/계좌송금) lines of a project, db/026 '
  '(2026-12-04). amount is the supply amount (KRW, excl. VAT); NULL means "the whole remaining amount" so a '
  'non-partial line follows later job edits. The project form replaces a project''s whole set on save, then '
  'calls neotms_billing_sync_project(pid). No soft delete: the set is rewritten as a unit.';
COMMENT ON COLUMN project_billing.files IS
  'Attachments on a billing line (db/030): array of {key, name, type, size}. key is an S3 key in the attachment '
  'bucket under billing/<project id>/. Used for card-payment quotes and receipts.';
COMMENT ON COLUMN project_billing.amount_vat IS
  'Settlement amount including VAT as typed in 결제 > 정산 확인 > 정산 등록 (db/044). NULL for lines typed as supply '
  'amounts (project form); readers convert amount by the project''s VAT ratio then.';
COMMENT ON COLUMN project_billing.amount_fx IS
  'Settlement amount in the customer''s own currency (coin_code), typed for an overseas customer in 결제 > 정산 확인 > '
  '정산 등록 (db/045, 2026-12-15). amount / amount_vat still hold the KRW value converted at the project''s job '
  'rate. NULL for KRW lines.';
COMMENT ON COLUMN project_billing.coin_code IS
  'Currency of amount_fx (db/045). NULL for KRW lines.';

-- ---------------------------------------------------------------------
-- billing_request
-- ---------------------------------------------------------------------
-- 027: 청구 요청 · 청구상태/정산상태 (팀장님 2026-12-04).
--
-- 1. billing_request — 영업담당이 프로젝트 상세(또는 영업 시트)의 [청구] 로 경영지원부에 보내는 청구 요청.
--      method : 세금계산서 · 나라빌 · 현금영수증 · 카드결제
--      amount : 청구액 (공급가, 원화). due_day : 요청 일정 (카드결제는 결제일, 나머지는 발행일). 비워 둘 수 있다.
--      state  : 요청 → 발행 → 입금   (카드결제는 요청 → 입금 한 번에),   요청 → 반려
--      경영지원부가 결제 > 청구요청 화면에서 처리한다:
--        [발행 완료] → project_billing 에 청구 줄(kind=bill, request_id) 이 생긴다
--        [입금 확인] / 카드 [결제 완료] → 정산 줄(kind=settle, 계좌송금/카드결제, request_id)
-- 2. project_billing.request_id — 그 줄을 만든 청구 요청 (청구·정산 탭에서 직접 적은 줄은 NULL).
-- 3. 청구상태·정산상태 — 저장하지 않고 읽을 때 계산한다 (작업 금액·선결제가 바뀌어도 늘 맞게).
--      neotms_project_bill_state(pid)   : NULL(미청구) · '일부 청구 요청' · '전체 청구 요청' · '일부 발행' · '전체 발행'
--          발행(청구 줄 + 카드결제 정산 줄)이 하나라도 있으면 발행 기준, 없으면 요청(반려 제외) 기준.
--      neotms_project_settle_state(pid) : NULL(미정산) · '일부 정산' · '전체 정산'
--          정산 줄이 있으면 그 합, 없어도 선결제로 소진된 금액이 있으면 정산된 것으로 본다.
--      기준 금액 = 매출액(작업 공급가 합) − 선결제 소진액.
-- 4. 프로젝트 진행 상태에서 '청구·정산'·'종료' 를 뺀다 (납품과 청구·정산은 다른 곳에서 다룬다) — 두 상태였던 프로젝트는 '납품'.
--    neotms_billing_sync_project 는 이제 작업 진행상태('일부청구'/'전체청구')만 맞춘다 (발행 금액 기준).
-- 5. staff_notice: 청구 알림 종류와 project_id.
--
-- 다시 실행해도 된다.

CREATE TABLE billing_request (
  id              bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id      bigint NOT NULL REFERENCES project (id),
  method          text NOT NULL,
  amount          numeric(18,2) NOT NULL,
  due_day         date,
  memo            text,
  state           text NOT NULL DEFAULT '요청'::text,
  requested_by    bigint REFERENCES staff (id),
  requested_name  text,
  requested_at    timestamptz NOT NULL DEFAULT now(),
  issued_day      date,
  issue_no        text,
  issued_by       text,
  issued_at       timestamptz,
  paid_day        date,
  paid_amount     numeric(18,2),
  paid_by         text,
  paid_at         timestamptz,
  reject_reason   text,
  rejected_by     text,
  rejected_at     timestamptz,
  note            text,
  deleted         boolean NOT NULL DEFAULT false,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  vat_zero        boolean NOT NULL DEFAULT false,
  CONSTRAINT billing_request_amount_check CHECK ((amount > (0)::numeric)),
  CONSTRAINT billing_request_method_check CHECK ((method IN ('세금계산서', '나라빌', '현금영수증', '카드결제'))),
  CONSTRAINT billing_request_paid_check CHECK (((paid_amount IS NULL) OR (paid_amount >= (0)::numeric))),
  CONSTRAINT billing_request_state_check CHECK ((state IN ('요청', '발행', '입금', '반려'))),
  CONSTRAINT billing_request_text_check CHECK ((((memo IS NULL) OR (length(memo) <= 2000)) AND ((note IS NULL) OR (length(note) <= 2000)) AND ((reject_reason IS NULL) OR (length(reject_reason) <= 2000)) AND ((issue_no IS NULL) OR (length(issue_no) <= 200))))
);

COMMENT ON TABLE billing_request IS
  'Billing requests from sales to 경영지원부 (db/027, 2026-12-04). state 요청 -> 발행 -> 입금 (카드결제: 요청 -> 입금), or 반려. '
  'Issuing inserts a project_billing bill line and paying a settle line, both carrying request_id.';
COMMENT ON COLUMN billing_request.vat_zero IS
  '영세율 청구 요청 (팀장님 2026-12-17). true 면 공급가액 기준으로 세액을 붙이지 않는다(부가세 0).';

-- ---------------------------------------------------------------------
-- customer_ledger
-- ---------------------------------------------------------------------
-- 044_customer_ledger.sql — 결제 > 정산 확인 개편 (팀장님 2026-12-15).
--
-- 1. customer_ledger : 업체(고객사) 단위 장부.
--      kind 'carry'  : 이월금 설정 — 업체의 전기 이월에 더하는 금액(부가세 포함, 음수면 미리 받은 돈). method 없음.
--      kind 'settle' : PRCODE 없이 등록한 정산 — 카드결제/계좌송금, 정산일, 정산액(부가세 포함).
--                      프로젝트에 붙지 않으므로 프로젝트 정산상태는 바뀌지 않는다 (팀장님 결정: 업체 합계에만).
--    지우기는 표시만(deleted) — 경영지원부만 지운다(서버가 거른다).
-- 2. project_billing.amount_vat : 정산 등록 창에서 부가세 포함가로 넣은 정산액. 공급가(amount)는 프로젝트 공급가:세액 비율로
--    바꿔 함께 저장한다(프로젝트 잔액 계산은 예전처럼 공급가). 프로젝트 상세·수정창 입력은 공급가 그대로라 NULL —
--    화면은 공급가를 같은 비율로 부가세 포함가로 바꿔 보여 준다.
--
-- 다시 실행해도 된다.

CREATE TABLE customer_ledger (
  id           bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  customer_id  bigint NOT NULL REFERENCES customer (id),
  kind         text NOT NULL,
  method       text,
  day          date,
  amount_vat   numeric(18,2) NOT NULL,
  memo         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  created_by   text,
  deleted      boolean NOT NULL DEFAULT false,
  deleted_at   timestamptz,
  deleted_by   text,
  amount_fx    numeric(18,2),
  coin_code    varchar(20) REFERENCES currency (coin_code) ON DELETE RESTRICT,
  updated_at   timestamptz,
  updated_by   text,
  CONSTRAINT customer_ledger_amount_fx_check CHECK (((amount_fx IS NULL) OR (coin_code IS NOT NULL))),
  CONSTRAINT customer_ledger_kind_check CHECK ((((kind = 'settle'::text) AND (method IN ('카드결제', '계좌송금')) AND (day IS NOT NULL) AND (amount_vat > (0)::numeric)) OR ((kind = 'carry'::text) AND (method IS NULL) AND (amount_vat <> (0)::numeric)))),
  CONSTRAINT customer_ledger_memo_check CHECK (((memo IS NULL) OR (length(memo) <= 500)))
);

COMMENT ON TABLE customer_ledger IS
  'Customer-level ledger for 결제 > 정산 확인 (db/044, 2026-12-15). kind=carry: opening balance added to the '
  'customer''s 전기 이월 (VAT incl., negative = credit). kind=settle: a settlement registered without a project code '
  '(카드결제/계좌송금, VAT incl.); it counts toward the customer only and never changes a project''s settle state. Soft '
  'delete (deleted).';
COMMENT ON COLUMN customer_ledger.amount_vat IS
  'Amount including VAT (KRW).';
COMMENT ON COLUMN customer_ledger.amount_fx IS
  'Amount in the customer''s own currency (coin_code) for an overseas customer (db/045, 2026-12-15); amount_vat '
  'keeps the KRW value at the customer''s rate. NULL for KRW rows.';
COMMENT ON COLUMN customer_ledger.coin_code IS
  'Currency of amount_fx (db/045). NULL for KRW rows.';
COMMENT ON COLUMN customer_ledger.updated_at IS
  'Last edit time — 이월금 등록 내역 [수정] (db/045).';
COMMENT ON COLUMN customer_ledger.updated_by IS
  'Last editor (staff mgr_id) — 이월금 등록 내역 [수정] (db/045).';

-- ---------------------------------------------------------------------
-- invoice_submission
-- ---------------------------------------------------------------------

CREATE TABLE invoice_submission (
  id              bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  state           text NOT NULL DEFAULT '작성중'::text,
  vendor_name     text,
  currency        text,
  total           numeric(18,3),
  file_key        text NOT NULL,
  file_name       text NOT NULL,
  file_type       text,
  file_size       bigint,
  submitted_by    bigint NOT NULL REFERENCES staff (id),
  submitted_name  text,
  submitted_at    timestamptz,
  mail_sent       boolean NOT NULL DEFAULT false,
  paid_day        date,
  paid_amount     numeric(18,3),
  decision_note   text,
  decided_by      text,
  decided_at      timestamptz,
  return_reason   text,
  returned_by     text,
  returned_at     timestamptz,
  deleted         boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz,
  CONSTRAINT invoice_submission_state_check CHECK ((state IN ('작성중', '제출', '지급완료', '일부지급', '지급보류')))
);

COMMENT ON TABLE invoice_submission IS
  'A vendor (translator) invoice uploaded by a PM on 업무 > 인보이스 확인·제출 (db/029). Lines are the POs read from it; '
  'once every line is confirmed it is submitted to finance, who record 지급완료 / 일부지급 / 지급보류 or send it back '
  '(state 작성중 + return_reason).';
COMMENT ON COLUMN invoice_submission.state IS
  '작성중 · 제출 · 지급완료 · 일부지급 · 지급보류. A returned invoice goes back to 작성중 with return_reason set.';
COMMENT ON COLUMN invoice_submission.total IS
  'Invoice total as read from the file (or typed), in currency.';
COMMENT ON COLUMN invoice_submission.file_key IS
  'S3 key in the attachment bucket, under invoice/ (no lifecycle expiry on that prefix).';
COMMENT ON COLUMN invoice_submission.paid_amount IS
  'Amount paid as recorded by finance (full = sum of lines, partial = typed).';

-- ---------------------------------------------------------------------
-- invoice_submission_line
-- ---------------------------------------------------------------------

CREATE TABLE invoice_submission_line (
  id              bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  submission_id   bigint NOT NULL REFERENCES invoice_submission (id) ON DELETE CASCADE,
  sort            integer NOT NULL DEFAULT 0,
  raw_code        text,
  po_id           bigint NOT NULL REFERENCES purchase_order (id),
  amount          numeric(18,3),
  confirm_state   text NOT NULL DEFAULT '미확인'::text,
  confirmed_by    bigint REFERENCES staff (id),
  confirmed_name  text,
  confirmed_at    timestamptz,
  requested_to    bigint REFERENCES staff (id),
  requested_name  text,
  requested_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoice_submission_line_submission_id_po_id_key UNIQUE (submission_id, po_id),
  CONSTRAINT invoice_submission_line_confirm_state_check CHECK ((confirm_state IN ('미확인', '확인요청', '확인')))
);

COMMENT ON TABLE invoice_submission_line IS
  'One PO on an uploaded vendor invoice (db/029): the amount the invoice states for it, and who confirmed it. A '
  'line for another PM''s PO can be confirmed by the uploader or sent to that PM (확인요청, requested_to).';
COMMENT ON COLUMN invoice_submission_line.raw_code IS
  'The PO number as read from the file (LPO_141828, or 141828 when the vendor dropped the prefix).';
COMMENT ON COLUMN invoice_submission_line.amount IS
  'Amount the invoice states for this PO, in the invoice currency. NULL when it could not be read.';


-- =====================================================================
-- SECTION 9 -- 나의 업무: the PM work sheet
-- =====================================================================

-- ---------------------------------------------------------------------
-- job_handover
-- ---------------------------------------------------------------------
-- 1. job_handover - one row per handover EVENT of one JOB to one PM.
--
-- Append-only, like project_acceptance: a re-handover after a revision
-- request is a new row, and the latest row per job is the current state.
--   status  0 = 대기 (waiting for the PM)
--           1 = 인계 받음 (accepted; the job is on the PM's sheet)
--           2 = 수정 요청 (PM asked the sales PM to fix something)
--          -1 = 거부 (PM refused it)
-- snapshot holds the job's sheet-relevant values at handover time, and
-- changed_keys the keys that differ from the previous handover of the
-- same job - what the handover sheet paints yellow.

CREATE TABLE job_handover (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id         bigint NOT NULL REFERENCES job (id),
  from_staff_id  bigint REFERENCES staff (id),
  to_staff_id    bigint NOT NULL REFERENCES staff (id),
  status         smallint NOT NULL DEFAULT 0,
  message        text,
  reply          text,
  snapshot       jsonb NOT NULL DEFAULT '{}'::jsonb,
  changed_keys   text[] NOT NULL DEFAULT '{}'::text[],
  created_at     timestamptz NOT NULL DEFAULT now(),
  created_by     text,
  answered_at    timestamptz,
  answered_by    text,
  rehandover     boolean NOT NULL DEFAULT false,
  path           text,
  CONSTRAINT job_handover_message_check CHECK (((message IS NULL) OR (length(message) <= 2000))),
  CONSTRAINT job_handover_reply_check CHECK (((reply IS NULL) OR (length(reply) <= 2000))),
  CONSTRAINT job_handover_status_check CHECK ((status IN (-1, 0, 1, 2)))
);

COMMENT ON COLUMN job_handover.rehandover IS
  'True when the job was already on the receiver''s sheet when this handover was sent. A waiting or '
  'revision-requested re-handover does not take the job off that sheet, it can be confirmed or sent back for '
  'revision but not rejected, and confirming it keeps the PM state.';

-- ---------------------------------------------------------------------
-- pm_sheet_row
-- ---------------------------------------------------------------------
-- 2. pm_sheet_row - one PM's own facts about one JOB on their sheet.
--
-- (staff_id, job_id): the row belongs to a SHEET, not to the job, so a
-- backup PM editing another PM's sheet writes that PM's row.
--   pm_state     the 19-step PM status (인계 수령 ... 홀딩/캔슬, 별도 관리
--                프로젝트(시작)/(종료)). Free text bounded here; the
--                vocabulary is the API's, so adding a step needs no DDL.
--   fields       sheet-only values of fixed columns (업무, 비고, 백업, 경로).
--   row_style    the row's own style (jsonb, see header).
--   ord_no       manual order (rows moved into a 별도 관리 group).
--   group_monthly 별도 관리(시작) row: add monthly header rows by 인계일.
--   merged_into  multi-language merge: this row is shown inside that
--                job's row (same project; see the API for the conditions).
--   hidden       the PM removed the row from the sheet (it stays here so
--                the sheet's cells and notes are not lost).

CREATE TABLE pm_sheet_row (
  staff_id       bigint NOT NULL REFERENCES staff (id),
  job_id         bigint NOT NULL REFERENCES job (id),
  pm_state       text,
  fields         jsonb NOT NULL DEFAULT '{}'::jsonb,
  row_style      jsonb NOT NULL DEFAULT '{}'::jsonb,
  ord_no         integer,
  group_monthly  boolean NOT NULL DEFAULT false,
  merged_into    bigint REFERENCES job (id),
  hidden         boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz,
  updated_by     text,
  CONSTRAINT pm_sheet_row_pkey PRIMARY KEY (staff_id, job_id),
  CONSTRAINT pm_sheet_row_check CHECK (((merged_into IS NULL) OR (merged_into <> job_id))),
  CONSTRAINT pm_sheet_row_check1 CHECK (((pg_column_size(fields) <= 16384) AND (pg_column_size(row_style) <= 4096))),
  CONSTRAINT pm_sheet_row_pm_state_check CHECK (((pm_state IS NULL) OR (length(pm_state) <= 50)))
);


-- ---------------------------------------------------------------------
-- pm_sheet_cell
-- ---------------------------------------------------------------------
-- 3. pm_sheet_cell - one cell of one sheet: a custom column's value, and
-- the style and note of ANY cell (fixed or custom).
--   col_key   a fixed column's key, or 'c:<id>' for a custom column.

CREATE TABLE pm_sheet_cell (
  staff_id    bigint NOT NULL REFERENCES staff (id),
  job_id      bigint NOT NULL REFERENCES job (id),
  col_key     text NOT NULL,
  value       text,
  style       jsonb NOT NULL DEFAULT '{}'::jsonb,
  note        text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text,
  CONSTRAINT pm_sheet_cell_pkey PRIMARY KEY (staff_id, job_id, col_key),
  CONSTRAINT pm_sheet_cell_col_key_check CHECK (((length(col_key) >= 1) AND (length(col_key) <= 64))),
  CONSTRAINT pm_sheet_cell_note_check CHECK (((note IS NULL) OR (length(note) <= 2000))),
  CONSTRAINT pm_sheet_cell_style_check CHECK ((pg_column_size(style) <= 4096)),
  CONSTRAINT pm_sheet_cell_value_check CHECK (((value IS NULL) OR (length(value) <= 2000)))
);


-- ---------------------------------------------------------------------
-- pm_sheet_pref
-- ---------------------------------------------------------------------
-- 4. pm_sheet_pref - one PM's sheet preferences, one document per kind.
--   kind 'columns'    order, widths, column styles/formats, custom columns
--        'cf'         conditional-format rules
--        'filters'    filter favourites (max 3)
--        'shortcuts'  custom shortcut map
--        'view'       frozen rows/columns and the like

CREATE TABLE pm_sheet_pref (
  staff_id    bigint NOT NULL REFERENCES staff (id),
  kind        text NOT NULL,
  data        jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pm_sheet_pref_pkey PRIMARY KEY (staff_id, kind),
  CONSTRAINT pm_sheet_pref_data_check CHECK ((pg_column_size(data) <= 65536)),
  CONSTRAINT pm_sheet_pref_kind_check CHECK ((kind IN ('columns', 'cf', 'filters', 'shortcuts', 'view', 'sales_columns', 'sales_cf', 'sales_filters', 'sales_view')))
);


-- ---------------------------------------------------------------------
-- pm_sheet_seen
-- ---------------------------------------------------------------------

CREATE TABLE pm_sheet_seen (
  staff_id    bigint NOT NULL REFERENCES staff (id),
  job_id      bigint NOT NULL REFERENCES job (id),
  snapshot    jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pm_sheet_seen_pkey PRIMARY KEY (staff_id, job_id)
);

COMMENT ON TABLE pm_sheet_seen IS
  'The linked values of a PM work-sheet row as its owner last confirmed them. The sheet highlights every linked '
  'cell whose current value differs; confirming copies the current value in. Writes by the owner through the '
  'job / project / PO screens update it at once, so only other people''s changes are highlighted. Keys are the '
  'sheet column keys.';

-- ---------------------------------------------------------------------
-- pm_sheet_archive
-- ---------------------------------------------------------------------
-- 016: '완료 업무' 시트 — 나의 업무에서 아카이빙한 행의 보관함 (팀장님 2026-11-26).
--
-- [아카이빙] 을 누르면 진행 상태가 '납품 완료' 인 행(작업 행·직접 만든 빈 줄 모두)이 여기로 옮겨진다.
--   * cells      : 옮길 때 화면에 보이던 그대로 — { 열 키: { t: 보이는 글자, s: 서식 } }. 읽기 전용 보관이라
--                  수식 결과·날짜 서식까지 '보이던 글자' 를 남긴다. 열 구성은 나의 업무의 열 설정을 따른다.
--   * job_id     : 작업 행이면 그 작업(나의 업무에서는 pm_sheet_row.hidden 으로 빠진다), 빈 줄이면 NULL.
--   * handover_at: 정렬과 'yyyy년 mm월' 묶음의 기준(인계일). 빈 줄에 인계일이 없으면 옮긴 때.
--
-- 다시 실행해도 된다.

CREATE TABLE pm_sheet_archive (
  id           bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  staff_id     bigint NOT NULL REFERENCES staff (id),
  job_id       bigint REFERENCES job (id),
  handover_at  timestamptz,
  cells        jsonb NOT NULL DEFAULT '{}'::jsonb,
  row_style    jsonb NOT NULL DEFAULT '{}'::jsonb,
  archived_at  timestamptz NOT NULL DEFAULT now(),
  archived_by  text,
  sheet        text NOT NULL DEFAULT 'pm'::text,
  CONSTRAINT pm_sheet_archive_check CHECK (((pg_column_size(cells) <= 65536) AND (pg_column_size(row_style) <= 4096))),
  CONSTRAINT pm_sheet_archive_sheet_check CHECK ((sheet IN ('pm', 'sales')))
);

COMMENT ON TABLE pm_sheet_archive IS
  'Rows a PM archived from their work sheet ("완료 업무"). A snapshot of what the row showed when archived (cells: '
  'column key -> {t: shown text, s: style}); read-only for now. job_id is the job for a job row (that job is '
  'hidden from the live sheet), NULL for a free row.';
COMMENT ON COLUMN pm_sheet_archive.sheet IS
  '어느 시트의 완료 업무인지 (db/025): pm = PM 업무 워크시트, sales = 영업 업무 워크시트.';

-- ---------------------------------------------------------------------
-- pm_cell_history
-- ---------------------------------------------------------------------
-- 022 셀 수정 기록 (팀장님 2026-12-02) — 업무 시트 칸의 '수정 기록 보기' (구글 시트처럼).
--
-- 한 줄 = 작업(시트 행) 하나의 칸 하나가 한 번 바뀐 것. 값만 남긴다(서식은 남기지 않음).
--   source 'sheet' : 시트에만 있는 칸 (진행 상태·업무·비고·백업·경로·가제 열·덧붙임·PO 칸 덮어쓴 글자)
--   source 'job'   : 작업의 납품일·시간 (시트에서든 작업 창에서든)
--   source 'po'    : PO 의 번역가/감수자·분량·도착일·시간 (시트에서든 PO 창에서든)
-- col_key 는 화면 시트의 열 키. changed_by 는 로그인 id(staff.mgr_id). 다시 실행해도 된다.

CREATE TABLE pm_cell_history (
  id              bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  job_id          bigint NOT NULL REFERENCES job (id),
  col_key         text NOT NULL,
  old_value       text,
  new_value       text,
  source          text NOT NULL,
  sheet_owner_id  bigint,
  changed_by      text,
  changed_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pm_cell_history_source_check CHECK ((source IN ('sheet', 'job', 'po')))
);

COMMENT ON TABLE pm_cell_history IS
  'Value history of PM work-sheet cells (2026-12-02). One row per changed cell value; styles are not recorded. '
  'Read only per cell, on demand (right-click > 수정 기록 보기).';

-- ---------------------------------------------------------------------
-- staff_notice
-- ---------------------------------------------------------------------
-- 5. staff_notice - in-app notifications (handover arrived, revision
-- requested, rejected, re-handed over). read_at NULL = unread.

CREATE TABLE staff_notice (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  staff_id     bigint NOT NULL REFERENCES staff (id),
  kind         text NOT NULL,
  job_id       bigint REFERENCES job (id),
  handover_id  bigint REFERENCES job_handover (id),
  message      text,
  from_name    text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  read_at      timestamptz,
  project_id   bigint REFERENCES project (id),
  CONSTRAINT staff_notice_kind_check CHECK ((kind IN (
      'handover',
      'rehandover',
      'revision',
      'reject',
      'accept',
      'mail_sent',
      'mail_failed',
      'billing_request',
      'billing_issued',
      'billing_reject',
      'invoice_check',
      'invoice_submit',
      'invoice_return',
      'invoice_paid',
      'error_report'
    ))),
  CONSTRAINT staff_notice_message_check CHECK (((message IS NULL) OR (length(message) <= 2000)))
);

COMMENT ON COLUMN staff_notice.kind IS
  'What this notice is about. The first five concern a JOB handover and carry job_id / handover_id. The two '
  'mail kinds (014) concern a PO request mail sent through the queue worker and carry neither -- one mail '
  'covers several purchase orders, so the codes are named in the message text instead.';
COMMENT ON COLUMN staff_notice.project_id IS
  'The project a billing notice (db/027: billing_request / billing_issued / billing_reject) is about.';


-- =====================================================================
-- SECTION 10 -- IMC: the sheet and its dashboard
-- =====================================================================

-- ---------------------------------------------------------------------
-- imc_sheet_line
-- ---------------------------------------------------------------------

CREATE TABLE imc_sheet_line (
  id            bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id    bigint NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  job_id        bigint REFERENCES job (id) ON DELETE SET NULL,
  line_subtask  text,
  line_day      date,
  line_memo     text,
  line_amount   numeric(18,2),
  line_deduct   text NOT NULL DEFAULT 'vat'::text,
  po_id         bigint REFERENCES purchase_order (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    text,
  updated_at    timestamptz,
  updated_by    text,
  CONSTRAINT ck_imc_sheet_line_deduct CHECK ((line_deduct IN ('vat', 'wht', 'none')))
);

COMMENT ON TABLE imc_sheet_line IS
  'IMC 업무 워크시트 예산 사용내역 lines written on the sheet before (or without) a PO (db/033, 2026-12-08). The sheet '
  'shows the project''s IMC POs plus these lines. po_id set = the line was registered as that PO; the sheet then '
  'shows the PO''s values, not the line''s. Deleting the PO clears po_id and the line is a draft again.';
COMMENT ON COLUMN imc_sheet_line.line_amount IS
  '지출금액, before deduction (the same basis as purchase_order.po_tax_sum).';
COMMENT ON COLUMN imc_sheet_line.line_deduct IS
  '공제 분류: vat = 부가세 공제, wht = 3.3% 공제, none = 미공제 (po_tax 10 / 3.3 / 0 once registered).';

-- ---------------------------------------------------------------------
-- imc_sheet_format
-- ---------------------------------------------------------------------
-- 034: IMC 업무 워크시트 서식 (팀장님 2026-12-08)
--
-- IMC 시트를 PM 시트처럼 엑셀 모양으로 다시 짜면서, 칸 꾸밈(굵게·색·테두리·정렬·줄바꿈·글자 크기)·칸 메모·열 폭을
-- 프로젝트(시트 한 장)마다 저장한다. 시트는 그 프로젝트를 보는 IMC 직원이 함께 보므로 서식도 함께 쓴다
-- (배율·틀 고정 같은 보기 설정은 저장하지 않는다 — 각자 브라우저).
--
--   data = { "cells": { "<칸 열쇠>": { "s": { …PmStyle… }, "n": "메모" } }, "cols": { "<열>": 폭(px) } }
--   칸 열쇠는 '<행 열쇠>:<열>' — 행 열쇠는 내용에 묶인다(세부작업 줄 = 작업·순서, 사용내역 줄 = 줄 id / PO id).
--
-- 다시 실행해도 안전하다.

CREATE TABLE imc_sheet_format (
  project_id  bigint PRIMARY KEY REFERENCES project (id) ON DELETE CASCADE,
  data        jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text,
  CONSTRAINT imc_sheet_format_data_check CHECK ((pg_column_size(data) <= 262144))
);

COMMENT ON TABLE imc_sheet_format IS
  'IMC work-sheet formatting, one document per IMC project (팀장님 2026-12-08): data.cells = { "<rowKey>:<col>": { '
  's: cell style (same shape as pm_sheet_cell.style), n: note } }, data.cols = { "<col>": width px }. Shared by '
  'everyone who sees the sheet. Written by PATCH /api/v0/imc-sheet/projects/{id}/format, which merges keys '
  '(null removes).';

-- ---------------------------------------------------------------------
-- imc_cell_history
-- ---------------------------------------------------------------------
-- 036 IMC 시트 셀 수정 기록 (팀장님 2026-12-09) — IMC 업무 워크시트 칸의 '수정 기록 보기' (PM 시트 db/022 와 같은 생각).
--
-- 한 줄 = IMC 프로젝트 시트(또는 산출내역서) 칸 하나의 값이 한 번 바뀐 것. 값만 남긴다(서식은 남기지 않음).
--   sheet     'project' (프로젝트 시트) / 'estimate' (산출내역서 시트)
--   cell_key  시트 서식 열쇠와 같은 칸 열쇠 (예: 'line:12:E', 'top:56:0:C', 'e:l:3:F') — 줄을 옮겨도 그 칸을 따라간다
--   cell_addr 바뀔 때의 칸 주소 (예: 'E12') — 보기용
-- changed_by 는 로그인 id(staff.mgr_id). 다시 실행해도 된다.

CREATE TABLE imc_cell_history (
  id          bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  project_id  bigint NOT NULL REFERENCES project (id),
  sheet       text NOT NULL DEFAULT 'project'::text,
  cell_key    text NOT NULL,
  cell_addr   text,
  old_value   text,
  new_value   text,
  changed_by  text,
  changed_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT imc_cell_history_sheet_check CHECK ((sheet IN ('project', 'estimate')))
);

COMMENT ON TABLE imc_cell_history IS
  'Value history of IMC work-sheet cells (2026-12-09). One row per changed cell value; styles are not recorded. '
  'Read only per cell, on demand (right-click > 수정 기록 보기).';

-- ---------------------------------------------------------------------
-- imc_dash_sheet
-- ---------------------------------------------------------------------
-- 037: 대시보드(IMC) — 팀이 함께 쓰는 시트 (팀장님 2026-12-09)
--
-- 대시보드 > 대시보드(IMC) 는 보는 사람 팀(staff.mgr_team)의 IMC 프로젝트를 엑셀 모양 시트 한 장으로 보인다.
-- 프로젝트 칸(금액·날짜·사람)은 그때그때 프로젝트에서 읽고 저장하지 않는다. 여기에 저장하는 것은 사람이 적는 것뿐이다:
--   비고(외근 일정, 프로젝트마다) · 메모 · 휴가 신청 현황 · 자유 칸 · 칸 꾸밈 · 칸 메모 · 열 폭·열 순서·추가 행·숨긴 행 · 조건부 서식.
-- 같은 팀 사람은 모두 같은 내용을 보고 고친다(팀 하나에 문서 하나). 칸 값이 바뀌면 누가 언제 바꿨는지 imc_dash_history 에 남는다.
--
--   imc_dash_sheet.data = IMC 시트 서식(db/034 imc_sheet_format.data)과 같은 모양
--     { "cells": { "<행 열쇠>:<열>": { "s": {…서식…}, "n": "칸 메모", "v": "적은 값" } }, "cols": {…}, "colOrder": […],
--       "extraRows": […], "hiddenRows": […], "cf": {…} }
--   행 열쇠: 프로젝트 줄 = 'p:<프로젝트 id>' / 'w:<프로젝트 id>'(과업별 참여인력) — 프로젝트를 따라간다.
--            메모 = 'memo', 휴가 = 'v:<staff id>' — 사람을 따라간다.
--
-- 팀은 이름(글자)으로 묶는다 — 팀 이름을 바꾸면 새 팀으로 보인다(옛 문서는 남는다).
-- 다시 실행해도 안전하다.

CREATE TABLE imc_dash_sheet (
  team        text PRIMARY KEY,
  data        jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text,
  CONSTRAINT imc_dash_sheet_data_check CHECK ((pg_column_size(data) <= 524288)),
  CONSTRAINT imc_dash_sheet_team_check CHECK (((length(team) >= 1) AND (length(team) <= 100)))
);

COMMENT ON TABLE imc_dash_sheet IS
  'IMC dashboard sheet, one shared document per team (staff.mgr_team), 2026-12-09. Holds only what people type '
  '(remarks per project, memo, vacation notes, free cells) and formatting; project figures are read live. Same '
  'data shape as imc_sheet_format.data. Written by PATCH /api/v0/imc-dashboard/format, which merges keys (null '
  'removes).';

-- ---------------------------------------------------------------------
-- imc_dash_history
-- ---------------------------------------------------------------------

CREATE TABLE imc_dash_history (
  id          bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  team        text NOT NULL,
  cell_key    text NOT NULL,
  cell_addr   text,
  old_value   text,
  new_value   text,
  changed_by  text,
  changed_at  timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE imc_dash_history IS
  'Value history of IMC dashboard sheet cells (2026-12-09), like imc_cell_history (db/036) but per team. '
  'changed_by = staff.mgr_id. Read per cell (right-click > 수정 기록 보기) and as the recent-changes list.';


-- =====================================================================
-- SECTION 11 -- 나의 업무 v1: the per-PO workspace grid
-- =====================================================================

-- ---------------------------------------------------------------------
-- workspace_column
-- ---------------------------------------------------------------------
-- workspace_column, workspace_cell  (NEOTMS only)
-- The columns one person has added to their own 나의 업무 sheet, and the
-- values they have typed into them. The second personal pair in this
-- schema after staff_recent_search, and personal in the same strict
-- sense: every row is read and written through /api/v0/workspace scoped
-- to the caller's own staff id, and nothing else in the application
-- joins to either table.
--
-- WHY THIS IS RELATIONAL AND NOT A JSON DOCUMENT
--
-- A per-user JSON blob was the alternative considered, and the deciding
-- requirement was "a value disappears when its PO does". Here that is
-- one foreign key. In a document store it is an orphan-reaping job that
-- has to be written, scheduled and watched, and until it runs the values
-- of deleted POs are still being paid for in every user's document.
--
-- Three more followed from the same place: the sheet's rows are already
-- scoped by SQL, so the values can come back attached to their row in
-- the same statement; a spreadsheet writes ONE cell at a time, which is
-- one row here against a read-modify-write of the whole document (two
-- open tabs silently overwriting each other); and a document has a size
-- ceiling that a sheet grows into, failing at save time, when the person
-- has just typed something.

CREATE TABLE workspace_column (
  id          bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  staff_id    bigint NOT NULL REFERENCES staff (id) ON DELETE CASCADE,
  col_label   text,
  ord_no      integer,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz,
  created_by  text,
  created_ip  inet,
  col_key     text,
  col_width   integer,
  bg_color    text,
  text_color  text,
  text_size   smallint,
  bold        boolean,
  italic      boolean,
  underline   boolean,
  strike      boolean,
  text_align  text,
  CONSTRAINT uq_workspace_column_key UNIQUE (staff_id, col_key),
  CONSTRAINT ck_workspace_column_align CHECK (((text_align IS NULL) OR (text_align IN ('left', 'center', 'right')))),
  CONSTRAINT ck_workspace_column_bg CHECK (((bg_color IS NULL) OR (bg_color ~ '^#[0-9a-fA-F]{6}$'::text))),
  CONSTRAINT ck_workspace_column_fg CHECK (((text_color IS NULL) OR (text_color ~ '^#[0-9a-fA-F]{6}$'::text))),
  CONSTRAINT ck_workspace_column_identity CHECK (((col_key IS NULL) <> (col_label IS NULL))),
  CONSTRAINT ck_workspace_column_label CHECK (((col_label IS NULL) OR ((char_length(col_label) >= 1) AND (char_length(col_label) <= 40)))),
  CONSTRAINT ck_workspace_column_size CHECK (((text_size IS NULL) OR (text_size BETWEEN 8 AND 24))),
  CONSTRAINT ck_workspace_column_width CHECK (((col_width IS NULL) OR (col_width BETWEEN 40 AND 800)))
);

COMMENT ON TABLE workspace_column IS
  'One custom column on one person''s 나의 업무 sheet. NEOTMS only -- no legacy table. Private to its staff_id: '
  'every read and write goes through /api/v0/workspace scoped to the caller, and no other screen reads this '
  'table.';
COMMENT ON COLUMN workspace_column.col_label IS
  'The column heading the person typed. Free text on purpose -- the requirement was "freely editable", and a '
  'typed column would mean a spreadsheet that refuses what was typed into it.';
COMMENT ON COLUMN workspace_column.ord_no IS
  'Position across ALL columns, default and custom interleaved. NULL sorts after every placed column, in the '
  'order the code lists it. A reorder sends the complete list, so in practice a person has either no rows or a '
  'full set.';
COMMENT ON COLUMN workspace_column.col_key IS
  'Which fixed column this row is about (''poEday'', ''jobCode'', ...), or NULL for a column this person invented. '
  'The fixed columns'' LABELS are not copied here: they live in the frontend, change with the UI''s wording, and '
  'a copy would drift. Rows are written lazily -- no row means ship order, ship width, no style.';
COMMENT ON COLUMN workspace_column.col_width IS
  'Pixels, as dragged. NULL means the width the code ships for that column.';

-- ---------------------------------------------------------------------
-- workspace_cell
-- ---------------------------------------------------------------------

CREATE TABLE workspace_cell (
  column_id   bigint NOT NULL REFERENCES workspace_column (id) ON DELETE CASCADE,
  po_id       bigint NOT NULL REFERENCES purchase_order (id) ON DELETE CASCADE,
  cell_text   text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  bg_color    text,
  text_color  text,
  text_size   smallint,
  bold        boolean,
  italic      boolean,
  underline   boolean,
  strike      boolean,
  text_align  text,
  CONSTRAINT workspace_cell_pkey PRIMARY KEY (column_id, po_id),
  CONSTRAINT ck_workspace_cell_align CHECK (((text_align IS NULL) OR (text_align IN ('left', 'center', 'right')))),
  CONSTRAINT ck_workspace_cell_bg CHECK (((bg_color IS NULL) OR (bg_color ~ '^#[0-9a-fA-F]{6}$'::text))),
  CONSTRAINT ck_workspace_cell_fg CHECK (((text_color IS NULL) OR (text_color ~ '^#[0-9a-fA-F]{6}$'::text))),
  CONSTRAINT ck_workspace_cell_size CHECK (((text_size IS NULL) OR (text_size BETWEEN 8 AND 24))),
  CONSTRAINT ck_workspace_cell_text CHECK ((char_length(cell_text) <= 2000))
);

COMMENT ON TABLE workspace_cell IS
  'One value in one custom column, against one purchase order. NEOTMS only. The composite primary key IS the '
  '"one value per column per row" rule, so a save is an upsert rather than a read-then-insert.';
COMMENT ON COLUMN workspace_cell.po_id IS
  'The purchase order this value is attached to. NOTE -- NEOTMS soft-deletes, so a deleted PO''s values stop '
  'being VISIBLE because the sheet no longer has that row, not because this cascade fired; the cascade covers a '
  'hard delete or an ETL purge. An undeleted PO brings its values back, which is intended rather than '
  'accidental.';
COMMENT ON COLUMN workspace_cell.cell_text IS
  'The typed value, for a CUSTOM column only -- a fixed column''s value lives in the project, job or PO row '
  'underneath. A row here for a fixed column therefore carries style and nothing else, which is why this is '
  'nullable.';
COMMENT ON COLUMN workspace_cell.text_align IS
  'left, center or right -- NULL means inherit, like every other style property. Applied as justify-content '
  'rather than text-align, because a ReactGrid cell is a flex row.';

-- ---------------------------------------------------------------------
-- workspace_row_style
-- ---------------------------------------------------------------------
-- workspace_row_style  (NEOTMS only)
-- One person's colour on one PO, across every column of that row.
--
-- A third table rather than a special column_id, because a row style
-- belongs to no column: keying it as (NULL, po_id) in workspace_cell
-- would put a NULL in half a primary key, which PostgreSQL will not have.
--
-- It exists because marking the two POs you are worried about is the
-- commonest thing anybody does to a sheet like this, and doing it by
-- colouring fourteen cells does not survive the next sort.

CREATE TABLE workspace_row_style (
  staff_id    bigint NOT NULL REFERENCES staff (id) ON DELETE CASCADE,
  po_id       bigint NOT NULL REFERENCES purchase_order (id) ON DELETE CASCADE,
  bg_color    text,
  text_color  text,
  text_size   smallint,
  bold        boolean,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  italic      boolean,
  underline   boolean,
  strike      boolean,
  text_align  text,
  CONSTRAINT workspace_row_style_pkey PRIMARY KEY (staff_id, po_id),
  CONSTRAINT ck_workspace_row_style_align CHECK (((text_align IS NULL) OR (text_align IN ('left', 'center', 'right')))),
  CONSTRAINT ck_workspace_row_style_bg CHECK (((bg_color IS NULL) OR (bg_color ~ '^#[0-9a-fA-F]{6}$'::text))),
  CONSTRAINT ck_workspace_row_style_fg CHECK (((text_color IS NULL) OR (text_color ~ '^#[0-9a-fA-F]{6}$'::text))),
  CONSTRAINT ck_workspace_row_style_size CHECK (((text_size IS NULL) OR (text_size BETWEEN 8 AND 24)))
);

COMMENT ON TABLE workspace_row_style IS
  'One person''s colour on one purchase order, across every column of that row. NEOTMS only. Separate from '
  'workspace_cell because a row style belongs to no column, and (NULL, po_id) cannot be half a primary key. '
  'Resolution order is cell, then row, then column: the row and the cell are about this particular work, while '
  'the column is a property of the sheet''s shape.';


-- =====================================================================
-- SECTION 12 -- audit logs and operational records
-- =====================================================================

-- ---------------------------------------------------------------------
-- job_move_log
-- ---------------------------------------------------------------------
--
-- None of these tables declare foreign keys, deliberately. An audit trail
-- must remain readable after the rows it describes have been deleted, so
-- every reference here is a SNAPSHOT of the legacy code string at the time
-- of the event, not a live relationship. All of them are queried
-- "most recent first", which was silently broken in legacy because REG_DT
-- was an unsortable Korean 12-hour string -- see the header of this file.

CREATE TABLE job_move_log (
  id            bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  log_job_seq   text,
  job_code      text,
  log_job_work  text,
  log_job_pm    text,
  pre_prj_code  text,
  aft_prj_code  text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    text,
  created_ip    inet
);

COMMENT ON TABLE job_move_log IS
  'Journal of jobs being MOVED between projects. Legacy LOG_JOB, PK LOG_JOB_SEQ. This is the evidence that '
  'job_code is stable across a project change (the code survives, only the parent project differs), which is '
  'what justifies the global UNIQUE on job.job_code. No FKs -- snapshot values only.';
COMMENT ON COLUMN job_move_log.log_job_seq IS
  'Legacy LOG_JOB_SEQ, the legacy primary key, nvarchar(20). Retained for traceability back to the source row; '
  'the surrogate id is the real key here.';
COMMENT ON COLUMN job_move_log.job_code IS
  'Legacy LOG_JOB_CODE. Snapshot of the job code that was moved.';
COMMENT ON COLUMN job_move_log.log_job_work IS
  'Legacy LOG_JOB_WORK. Snapshot of the job''s service type (WORK_CODE) at move time.';
COMMENT ON COLUMN job_move_log.log_job_pm IS
  'Legacy LOG_JOB_PM. Snapshot of the job''s PM (a SY_MGR.MGR_ID) at move time -- note this is the job''s PM, not '
  'necessarily the person who performed the move; that is created_by.';
COMMENT ON COLUMN job_move_log.pre_prj_code IS
  'Legacy LOG_PRE_PRJ. The project the job was moved FROM ("pre").';
COMMENT ON COLUMN job_move_log.aft_prj_code IS
  'Legacy LOG_AFT_PRJ. The project the job was moved TO ("aft" = after).';

-- ---------------------------------------------------------------------
-- purchase_order_log
-- ---------------------------------------------------------------------

CREATE TABLE purchase_order_log (
  id            bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  prj_code      text,
  job_code      text,
  po_code       text,
  po_name       text,
  po_coin_code  text,
  po_volume     numeric(14,2),
  po_unit_code  text,
  po_price_sum  numeric(18,2),
  created_at    timestamptz NOT NULL DEFAULT now(),
  created_by    text,
  created_ip    inet
);

COMMENT ON TABLE purchase_order_log IS
  'Journal of purchase-order changes, capturing the cost figures as they stood. Legacy LOG_PO (SEQ int IDENTITY '
  'PK). This is the audit trail for the cost side of margin, so it is the table auditors read; no FKs, snapshot '
  'values only. Always queried by created_at DESC, optionally narrowed by created_by.';
COMMENT ON COLUMN purchase_order_log.po_volume IS
  'Snapshot volume. Legacy nvarchar(100) -> numeric(14,2).';
COMMENT ON COLUMN purchase_order_log.po_price_sum IS
  'Snapshot of the PO total in the original currency. Legacy nvarchar(100) -> numeric(18,2). Note the legacy '
  'log did NOT capture PO_PRICE_KSUM or the FX rate, so KRW figures cannot be reconstructed from this log alone '
  '-- only from purchase_order.po_coin_rate on the live row.';

-- ---------------------------------------------------------------------
-- modify_log
-- ---------------------------------------------------------------------

CREATE TABLE modify_log (
  id          bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  item        text,
  contents    text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  text,
  created_ip  inet
);

COMMENT ON TABLE modify_log IS
  'Generic modify/delete audit trail. Legacy LOG_MoDel (note the legacy mixed-case name; "MoDel" = '
  'modify/delete, not "model"). SEQ int IDENTITY PK. Catch-all table written by assorted screens, with no typed '
  'reference to the row that changed -- which is why it is of limited forensic value.';
COMMENT ON COLUMN modify_log.item IS
  'Legacy Item, nvarchar(20). What was changed. The 20-character legacy width means this is a terse label, not '
  'a qualified record reference.';
COMMENT ON COLUMN modify_log.contents IS
  'Legacy Contents, nvarchar(20). The change detail. NOTE: at nvarchar(20) the legacy column TRUNCATED almost '
  'everything written to it, so migrated values are frequently cut off mid-word and cannot be recovered. '
  'Widened to text here so new entries are complete.';

-- ---------------------------------------------------------------------
-- error_report
-- ---------------------------------------------------------------------

CREATE TABLE error_report (
  id              bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  created_at      timestamptz NOT NULL DEFAULT now(),
  staff_id        bigint REFERENCES staff (id),
  staff_name      text,
  location_path   text,
  location_label  text,
  message         text NOT NULL,
  actions         jsonb NOT NULL DEFAULT '[]'::jsonb,
  errors          jsonb NOT NULL DEFAULT '[]'::jsonb,
  env             jsonb NOT NULL DEFAULT '{}'::jsonb,
  shot_key        text,
  done            boolean NOT NULL DEFAULT false,
  done_at         timestamptz,
  done_by         text,
  done_note       text,
  deleted         boolean NOT NULL DEFAULT false,
  CONSTRAINT error_report_done_note_check CHECK (((done_note IS NULL) OR (length(done_note) <= 2000))),
  CONSTRAINT error_report_location_label_check CHECK (((location_label IS NULL) OR (length(location_label) <= 300))),
  CONSTRAINT error_report_location_path_check CHECK (((location_path IS NULL) OR (length(location_path) <= 1000))),
  CONSTRAINT error_report_message_check CHECK ((length(message) <= 4000))
);

COMMENT ON TABLE error_report IS
  'Error reports sent from the header [오류 보고] button (db/047, 2026-12-15): message, location, the last ~10 user '
  'actions and client errors, browser info, and an optional screenshot in the attachment bucket under '
  'error-report/. Read and marked done by system admins (NEOTMS_PERMISSION_ERROR_REPORT_READ).';


-- =====================================================================
-- SECTION 13 -- the four detail tables
-- =====================================================================

-- ---------------------------------------------------------------------
-- job_detail_linguistic
-- ---------------------------------------------------------------------
-- END 002_tables.sql
--
-- Table count: 32 (29 migrated from legacy + fx_rate, translator_cat_tool,
-- translator_file; cat_tool is both a legacy port and a de-normalisation).
-- Two legacy tables (TRANTB_MAIN_TEMP, COINTB_LOG) and one legacy column
-- (SY_MGR.MGR_PASS) are intentionally absent -- see the decision record at
-- the top of this file.
--
-- Next: 003_indexes.sql, then 004_rollup.sql (which no longer creates
-- anything -- it tears the old reporting rollup down and records why).

-- 3b. The four type-detail tables
-- 3. the four detail tables
-- No audit columns. `created_at`, `created_by`, `created_ip` and
-- `deleted` are on the parent and the detail row's lifetime, authorship
-- and deleted-ness ARE the parent's by definition; a second copy would
-- be a second answer to the same question, free to disagree.
--
-- ON DELETE CASCADE, not the RESTRICT this schema uses everywhere else.
-- The rest of the schema restricts because the child has independent
-- meaning (a PO is a record of what was agreed with a translator). A
-- detail row has none -- it is part of the parent row, split out only so
-- the two types can carry different fields. The application soft-deletes
-- the parent, so the cascade fires only on a genuine hard delete.
--
-- `job_type` is repeated in each detail table on purpose. Section 4 uses
-- it to pin the discriminator; see the comment there.

CREATE TABLE job_detail_linguistic (
  job_id          bigint PRIMARY KEY REFERENCES job (id) ON DELETE CASCADE,
  job_type        text NOT NULL DEFAULT 'LINGUISTICS'::text,
  job_slang       text REFERENCES sys_code (code) ON DELETE RESTRICT,
  job_elang       text REFERENCES sys_code (code) ON DELETE RESTRICT,
  job_volume      numeric(14,2),
  unit_code       text REFERENCES sys_code (code) ON DELETE RESTRICT,
  job_price_sel   text,
  job_price       numeric(18,2),
  job_price_dis   numeric(18,2),
  job_raw_volume  numeric(14,2),
  job_basis       numeric(10,2),
  job_price_mode  text,
  CONSTRAINT jdl_is_linguistic CHECK ((job_type = 'LINGUISTICS'::text)),
  CONSTRAINT job_detail_linguistic_job_basis_check CHECK (((job_basis IS NULL) OR (job_basis > (0)::numeric))),
  CONSTRAINT job_detail_linguistic_job_price_mode_check CHECK (((job_price_mode IS NULL) OR (job_price_mode IN ('unit', 'fixed', 'free')))),
  CONSTRAINT jdl_job_type_fkey FOREIGN KEY (job_id, job_type) REFERENCES job(id, job_type) ON DELETE CASCADE
);

COMMENT ON TABLE job_detail_linguistic IS
  'The language pair AND the per-word pricing of a LINGUISTICS job. One row per job at most, and ABSENT when '
  'the job has neither a language nor a volume set -- thousands of legacy jobs have no language, so a missing '
  'row here means "not filled in" and is not an error. Formerly job.job_slang / job_elang and job.job_volume / '
  'unit_code / job_price_sel / job_price / job_price_dis, all of which were columns of job before the detail '
  'tables existed. THE AMOUNT ITSELF IS NOT HERE -- coin_code, coin_rate, job_price_sum and job_price_ksum stay '
  'on job, because a KRW total means the same thing on every 업무 구분 and the reports sum it from there.';
COMMENT ON COLUMN job_detail_linguistic.job_type IS
  'A copy of job.job_type, held here only so the composite foreign key on job (id, job_type) can pin it. It '
  'cannot drift: the FK onto job (id, job_type) and the CHECK that it equals ''LINGUISTICS'' make any other value '
  'unstorable. Read job.job_type, not this.';
COMMENT ON COLUMN job_detail_linguistic.job_volume IS
  'Billable volume in unit_code units (word count, page count, hours). Legacy nvarchar(20) -> numeric(14,2); '
  'fractional pages and hours occur. Was job.job_volume before the detail tables existed. A MICE or IMC job has '
  'no volume at all -- it cannot have a row in this table, so the absence is a key constraint rather than a '
  'convention.';
COMMENT ON COLUMN job_detail_linguistic.unit_code IS
  'Billing unit: per source word, per page, per hour, flat fee, ... A sys_code child of the UNIT domain. Keeps '
  'its unprefixed name from job.unit_code so the ops layer reads the same alias.';
COMMENT ON COLUMN job_detail_linguistic.job_price_sel IS
  'Legacy JOB_PRICE_SEL, nvarchar(10). A selector controlling how the price was arrived at -- most plausibly '
  '"use the customer rate card" vs "manually overridden". INTENT NOT CONFIRMED; left as unconstrained text '
  'rather than converted to a boolean or an enum, since guessing wrong would misprice jobs.';
COMMENT ON COLUMN job_detail_linguistic.job_price IS
  'Unit price charged, in job.coin_code. Legacy nvarchar(50) -> numeric(18,2). The TOTAL it feeds is '
  'job.job_price_sum, which the console computes and stores -- the server never recomputes it from this column, '
  'because legacy data holds hand-adjusted totals that have already been invoiced.';
COMMENT ON COLUMN job_detail_linguistic.job_price_dis IS
  'Legacy JOB_PRICE_DIS. Discount applied. AMBIGUOUS whether this is a discount AMOUNT or a discount '
  'PERCENTAGE; typed as numeric(18,2) (amount) because it sat beside JOB_PRICE in the same nvarchar(50) form, '
  'but VERIFY before relying on it in any calculation. If it turns out to be a percentage, retype to '
  'numeric(6,3).';
COMMENT ON COLUMN job_detail_linguistic.job_raw_volume IS
  'The volume as counted (e.g. 12,000 words), before dividing by job_basis. job_volume holds the billable '
  '(face) volume that the price multiplies. NULL on jobs entered before db/011.';
COMMENT ON COLUMN job_detail_linguistic.job_basis IS
  'Units per billable unit: 250 or 200 words, 800/700/600/400 characters, otherwise 1. job_volume = '
  'round(job_raw_volume / job_basis, 1) unless the PM typed the face volume by hand.';
COMMENT ON COLUMN job_detail_linguistic.job_price_mode IS
  'How job_price_sum was derived: unit = job_volume x job_price, fixed = job_price is the amount, free = 0. '
  'Before the discount (job_price_dis). NULL = unit (legacy jobs).';

-- ---------------------------------------------------------------------
-- job_detail_non_linguistic
-- ---------------------------------------------------------------------

CREATE TABLE job_detail_non_linguistic (
  job_id        bigint PRIMARY KEY REFERENCES job (id) ON DELETE CASCADE,
  job_type      text NOT NULL,
  job_category  text REFERENCES sys_code (code) ON DELETE RESTRICT,
  CONSTRAINT jdn_is_not_linguistic CHECK ((job_type <> 'LINGUISTICS'::text)),
  CONSTRAINT jdn_job_type_fkey FOREIGN KEY (job_id, job_type) REFERENCES job(id, job_type) ON DELETE CASCADE
);

COMMENT ON TABLE job_detail_non_linguistic IS
  'The 업무 분류 of a MICE or IMC job. One row per job at most, and absent when no category has been chosen. There '
  'is no legacy equivalent -- all work before NEOTMS was linguistics.';
COMMENT ON COLUMN job_detail_non_linguistic.job_type IS
  'A copy of job.job_type -- see job_detail_linguistic.job_type. CHECKed to be anything OTHER than '
  '''LINGUISTICS'', so a fourth 업무 구분 added later can use this table without a schema change.';

-- ---------------------------------------------------------------------
-- po_detail_linguistic
-- ---------------------------------------------------------------------

CREATE TABLE po_detail_linguistic (
  po_id         bigint PRIMARY KEY REFERENCES purchase_order (id) ON DELETE CASCADE,
  po_type       text NOT NULL DEFAULT 'LINGUISTICS'::text,
  po_slang      text REFERENCES sys_code (code) ON DELETE RESTRICT,
  po_elang      text REFERENCES sys_code (code) ON DELETE RESTRICT,
  po_volume     numeric(14,2),
  po_unit_code  text REFERENCES sys_code (code) ON DELETE RESTRICT,
  po_price_sel  text,
  po_price      numeric(18,2),
  CONSTRAINT pdl_is_linguistic CHECK ((po_type = 'LINGUISTICS'::text)),
  CONSTRAINT pdl_po_type_fkey FOREIGN KEY (po_id, po_type) REFERENCES purchase_order(id, po_type) ON DELETE CASCADE
);

COMMENT ON TABLE po_detail_linguistic IS
  'The language pair AND the per-word pricing of a LINGUISTICS purchase order. See job_detail_linguistic -- '
  'same rules, same split. Note that purchase_order keeps po_coin_code, po_coin_rate, po_price_sum and '
  'po_price_ksum, and also keeps the four po_cat_* CAT-tool analysis columns, which are not part of this '
  'derivation.';
COMMENT ON COLUMN po_detail_linguistic.po_volume IS
  'Volume purchased, in po_unit_code units. Legacy nvarchar(50) -> numeric(14,2). Was purchase_order.po_volume '
  'before the detail tables existed.';
COMMENT ON COLUMN po_detail_linguistic.po_unit_code IS
  'Billing unit for po_volume. A sys_code child of the UNIT domain.';
COMMENT ON COLUMN po_detail_linguistic.po_price_sel IS
  'Legacy PO_PRICE_SEL, nvarchar(10). Selector for how the unit price was derived (translator rate card vs '
  'manual override). INTENT NOT CONFIRMED -- left as text; see job_detail_linguistic.job_price_sel.';
COMMENT ON COLUMN po_detail_linguistic.po_price IS
  'Unit price paid, in purchase_order.po_coin_code. Legacy nvarchar(100) -> numeric(18,2).';

-- ---------------------------------------------------------------------
-- po_detail_non_linguistic
-- ---------------------------------------------------------------------

CREATE TABLE po_detail_non_linguistic (
  po_id        bigint PRIMARY KEY REFERENCES purchase_order (id) ON DELETE CASCADE,
  po_type      text NOT NULL,
  po_category  text REFERENCES sys_code (code) ON DELETE RESTRICT,
  CONSTRAINT pdn_is_not_linguistic CHECK ((po_type <> 'LINGUISTICS'::text)),
  CONSTRAINT pdn_po_type_fkey FOREIGN KEY (po_id, po_type) REFERENCES purchase_order(id, po_type) ON DELETE CASCADE
);

COMMENT ON TABLE po_detail_non_linguistic IS
  'The 업무 분류 of a MICE or IMC purchase order. See job_detail_non_linguistic.';


-- =====================================================================
-- SECTION 14 -- the foreign keys that could not be inline
-- =====================================================================

-- A foreign key can only be written inside CREATE TABLE when its target already
-- exists. These point the other way down the file -- or in a circle, which no
-- ordering of the sections could fix -- so they are added once both ends are there.

ALTER TABLE job
  ADD CONSTRAINT job_prepay_id_fkey FOREIGN KEY (prepay_id) REFERENCES prepayment(id) ON DELETE RESTRICT;

ALTER TABLE purchase_order
  ADD CONSTRAINT purchase_order_invoice_translator_id_fkey FOREIGN KEY (invoice_translator_id) REFERENCES invoice_translator(id) ON DELETE SET NULL;

ALTER TABLE project_billing
  ADD CONSTRAINT project_billing_request_id_fkey FOREIGN KEY (request_id) REFERENCES billing_request(id) ON DELETE SET NULL;


-- =====================================================================
-- 5. VIEWS
-- =====================================================================
--
-- Both are read by the application and by the functions in section 6, so
-- they come before those: a LANGUAGE sql function is parsed as it is
-- created, and one of them selects from prepay_allocation.
--

-- ---------------------------------------------------------------------
-- fx_rate_latest
-- ---------------------------------------------------------------------
--
-- One row per currency, newest effective_date wins. DISTINCT ON rather
-- than a window function or a correlated MAX because it is the form that
-- walks ix_fx_rate_lookup -- (currency_code, effective_date DESC) -- and
-- stops at the first row of each group.
--
-- A VIEW rather than a SQL fragment repeated in three dbops modules. The
-- three callers (report, dashboard, project rollup) have to agree on what
-- "the current rate" means or they report different revenue for the same
-- job, and the way to make them agree is to give them one name to join
-- rather than one expression to copy.
--
-- DELIBERATELY NOT CAPPED BY AGE. A quote from last Friday is the correct
-- answer on a Monday morning -- the upstream publishes once per business
-- day -- and a quote from a month ago, left behind by a fetcher that has
-- been failing unnoticed, is still a better answer than NULL. Staleness is
-- handled by SHOWING it instead: effective_date is in the view, the API
-- hands it to the console, and the console prints it next to the converted
-- amount. See the staleness query at the foot of this file.
--
-- KRW is not expected here and is not needed. Nothing quotes KRW against
-- itself, and every consumer special-cases coin_code = 'KRW' before it
-- looks at a rate at all.

CREATE OR REPLACE VIEW fx_rate_latest AS
SELECT DISTINCT ON (currency_code)
       currency_code,
       rate,
       effective_date,
       source,
       created_at
  FROM fx_rate
 ORDER BY currency_code, effective_date DESC;


COMMENT ON VIEW fx_rate_latest IS
  'The most recent fx_rate row per currency -- "today''s rate", as the reports mean it. Joined by NeotmsReport/NeotmsDashboard/NeotmsProject dbops to convert OPEN (unexchanged) foreign-currency amounts to KRW at read time. Not capped by age on purpose: the upstream quotes once per business day, so the newest row is the right answer even when it is a few days old, and a stale rate beats no rate. Staleness is surfaced through effective_date rather than hidden by filtering.';


-- ---------------------------------------------------------------------
-- prepay_allocation
-- ---------------------------------------------------------------------

CREATE OR REPLACE VIEW prepay_allocation AS
WITH linked AS (
  SELECT j.id AS job_id,
         j.project_id,
         j.prepay_id,
         j.prepay_linked_at,
         CASE WHEN j.job_state IS DISTINCT FROM '취소'
              THEN COALESCE(j.job_price_ksum, 0) + COALESCE(j.job_price_vat, 0)
              ELSE 0 END AS job_total,
         pp.supply_amount + pp.vat_amount AS prepay_total
    FROM job j
    JOIN prepayment pp ON pp.id = j.prepay_id
   WHERE j.deleted = false AND j.prepay_id IS NOT NULL
),
ordered AS (
  SELECT l.*,
         COALESCE(SUM(l.job_total) OVER (PARTITION BY l.prepay_id ORDER BY l.prepay_linked_at NULLS FIRST, l.job_id
                                         ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS used_before
    FROM linked l
)
SELECT o.job_id,
       o.project_id,
       o.prepay_id,
       o.prepay_linked_at,
       o.job_total,
       GREATEST(0, LEAST(o.job_total, o.prepay_total - o.used_before)) AS allocated,
       o.job_total - GREATEST(0, LEAST(o.job_total, o.prepay_total - o.used_before)) AS shortfall,
       GREATEST(0, o.prepay_total - o.used_before - o.job_total) AS balance_after
  FROM ordered o;


COMMENT ON VIEW prepay_allocation IS
  'Per linked job: how much of its total (job_price_ksum + job_price_vat, 0 when 취소) the prepayment covers (allocated), what it does not (shortfall, needs extra settlement) and the prepayment balance after it. Jobs draw in prepay_linked_at, id order; the balance never goes below zero.';


-- =====================================================================
-- 6. FUNCTIONS
-- =====================================================================
--
-- Every function here is called BY NAME, from the application or from
-- another function in this file, so renaming one is an API change. They
-- are grouped by what they serve: permissions, sign-in, the code
-- generators, then the prepayment and billing roll-ups -- the only place
-- in the schema where a reported figure is computed in SQL rather than
-- read out of a column.
--
-- The roll-ups are functions rather than stored columns on purpose: a
-- project's 청구상태 and 정산상태 have to stay right when a job amount or a
-- prepayment changes, and a stored copy would only be right until the next
-- edit somebody forgot to propagate.
--
-- ---------------------------------------------------------------------
-- neotms_known_permissions()
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION neotms_known_permissions()
RETURNS SETOF text
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $fn$
  SELECT m[1]
    FROM pg_constraint c,
         LATERAL regexp_matches(pg_get_constraintdef(c.oid), '''([A-Z_]+)''', 'g') AS m
   WHERE c.conrelid = 'sys_role_permission'::regclass
     AND c.conname  = 'ck_sys_role_permission';
$fn$;

-- ---------------------------------------------------------------------
-- sys_role_grant_all_permissions()
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION sys_role_grant_all_permissions(p_role_code text)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_role_id bigint;
  v_count   integer;
BEGIN
  SELECT id INTO v_role_id FROM sys_role WHERE role_code = p_role_code;
  IF v_role_id IS NULL THEN
    RAISE EXCEPTION
      'sys_role_grant_all_permissions: no sys_role row has role_code = %. '
      'Apply db/002_initial_seeding.sql, or check the spelling.', p_role_code;
  END IF;

  INSERT INTO sys_role_permission (role_id, permission, created_by)
  SELECT v_role_id, p.permission, 'neotms-bootstrap'
    FROM neotms_known_permissions() AS p(permission)
  ON CONFLICT (role_id, permission) DO NOTHING;

  SELECT count(*) INTO v_count
    FROM sys_role_permission
   WHERE role_id = v_role_id;

  RETURN v_count;
END;
$fn$;

-- ---------------------------------------------------------------------
-- staff_bootstrap_superuser()
-- ---------------------------------------------------------------------
-- 4. staff_bootstrap_superuser() -- the way back in
-- Called by NeotmsAuthGuard when, and only when, an authenticated LPX
-- identity holds the bootstrap authority (`lpx.admin.access`, configured
-- as NEOTMS_BOOTSTRAP_AUTHORITY_ID) and has no usable staff row. It
-- returns `staff.id`; the guard then re-reads the row through the same
-- query every other sign-in uses, so there is exactly one mapping from
-- staff row to caller.
--
-- WHY A FUNCTION, AND NOT THREE STATEMENTS IN TYPESCRIPT
--   The pooler is in transaction mode. A function call is one statement
--   and therefore one transaction, atomic without the application having
--   to open one -- and `BEGIN`/`COMMIT` issued from the application is
--   precisely what transaction-mode pooling does not reliably give you.
--   The decision below reads an existing row, may adopt a legacy row, and
--   may insert and retry; as three application statements, two concurrent
--   first sign-ins could interleave into two staff rows for one person.
--
-- WHY IT RETURNS bigint AND NOT THE ROW
--   Tempting to wrap the call in a CTE and join `staff` in the same
--   statement. Don't: every part of a single statement reads from the
--   snapshot taken when the statement began, so the join would be looking
--   for a row this statement has not yet made visible to it. The guard
--   does a second, ordinary SELECT instead.
--
-- THE CONSEQUENCE, STATED PLAINLY
--   A holder of lpx.admin.access cannot be locked out of NEOTMS FROM
--   INSIDE NEOTMS. Deactivating their staff row does not stop them: the
--   next sign-in reactivates it. That is deliberate -- it is what makes
--   this a reliable way back in -- but it means the real revocation is
--   removing the authority on LPX, not editing a row here. Section 5
--   below is how you check who has been let in this way.
--
-- WHICH BRANCHES THE APPLICATION STILL REACHES
--   Only (a). The guard calls this for a row that EXISTS and cannot be
--   used -- inactive, or no role -- because an identity with NO row is now
--   offered the sign-up form instead and approved there, through
--   staff_self_register_bootstrap() in section 2 of the next block. So (b)
--   adopt-by-email and (c) mint are reachable only BY HAND, from psql,
--   which is also what makes this function the documented manual way in
--   when the console cannot be loaded at all. Do not delete them on the
--   grounds that nothing calls them.

CREATE OR REPLACE FUNCTION staff_bootstrap_superuser(
  p_lpx_sub text,
  p_email   text,
  p_name    text
)
RETURNS bigint
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
  /*
   * Every local is `v_`-prefixed and every parameter `p_`-prefixed, and
   * that is not decoration. In PL/pgSQL a variable whose name matches a
   * column of a table the statement touches raises `column reference
   * "..." is ambiguous` -- at CALL time, not at CREATE time, so a plain
   * `lpx_sub` here would compile cleanly and then fail on the first real
   * sign-in. The prefixes make the collision impossible by construction.
   */
  v_role_id    bigint;
  v_staff_id   bigint;
  v_base       text;
  v_mgr_id     text;
  v_attempt    integer;
  v_constraint text;
BEGIN
  IF p_lpx_sub IS NULL OR btrim(p_lpx_sub) = '' THEN
    RAISE EXCEPTION 'staff_bootstrap_superuser: p_lpx_sub must not be blank';
  END IF;

  SELECT id INTO v_role_id FROM sys_role WHERE role_code = 'NEOTMS_SYSADMIN';
  IF v_role_id IS NULL THEN
    RAISE EXCEPTION
      'staff_bootstrap_superuser: the NEOTMS_SYSADMIN role is missing. '
      'Apply db/002_initial_seeding.sql in full -- this function is useless without it.';
  END IF;

  /* ------------------------------------------------------------------ *
   * (a) This identity already has a row. Repair it; never downgrade it.
   *
   *     Reached when the row exists but the guard could not use it --
   *     `active = false`, `deleted = true`, or `role_id IS NULL`. Each is
   *     a hard lockout with no screen to fix it from.
   *
   *     COALESCE everywhere, so this REPAIRS and never OVERRIDES. A
   *     deliberately narrow role, or a view_scope of 'N', is a
   *     configuration decision and is left exactly as it was found;
   *     only a blank is filled in. An admin who assigned themselves the
   *     PM role keeps it -- what they get back is the ability to sign
   *     in, which is all that was missing.
   * ------------------------------------------------------------------ */
  SELECT id INTO v_staff_id FROM staff WHERE lpx_sub = p_lpx_sub;
  IF v_staff_id IS NOT NULL THEN
    UPDATE staff
       SET active     = true,
           deleted    = false,
           role_id    = COALESCE(role_id, v_role_id),
           view_scope = COALESCE(NULLIF(btrim(view_scope), ''), 'Y'),
           mgr_name   = COALESCE(NULLIF(btrim(mgr_name), ''),  NULLIF(btrim(p_name), '')),
           mgr_email  = COALESCE(NULLIF(btrim(mgr_email), ''), NULLIF(btrim(p_email), '')),
           updated_at = now()
     WHERE id = v_staff_id;
    RETURN v_staff_id;
  END IF;

  /* ------------------------------------------------------------------ *
   * (b) An unclaimed legacy row with the same email. Adopt it.
   *
   *     The guard's own just-in-time linking (StaffUnclaimedByEmailOps)
   *     already handles the normal case, but it requires `active = true`.
   *     This covers the leftover: an unclaimed row that the ETL loaded
   *     inactive. Adopting it rather than minting a second row matters
   *     because `mgr_id` is what every legacy REG_ID column references --
   *     a duplicate row means one person with two identities and a
   *     project history split between them.
   *
   *     `deleted = false` is required here even though branch (a)
   *     un-deletes. The difference: in (a) the row is provably this
   *     identity's, because it carries their `sub`. Here the only
   *     evidence is a matching email, and reviving a soft-deleted staff
   *     record on that evidence is a step too far -- those rows fall
   *     through to (c) and get a fresh identity instead.
   *
   *     `ORDER BY id` because legacy mgr_email is not unique; oldest
   *     wins, deterministically. FOR UPDATE, and the UPDATE repeats the
   *     `lpx_sub IS NULL` test, so two concurrent sign-ins cannot both
   *     adopt the same row.
   * ------------------------------------------------------------------ */
  IF NULLIF(btrim(COALESCE(p_email, '')), '') IS NOT NULL THEN
    SELECT id INTO v_staff_id
      FROM staff
     WHERE lpx_sub IS NULL
       AND deleted = false
       AND lower(btrim(mgr_email)) = lower(btrim(p_email))
     ORDER BY id
     LIMIT 1
       FOR UPDATE;

    IF v_staff_id IS NOT NULL THEN
      UPDATE staff
         SET lpx_sub    = p_lpx_sub,
             active     = true,
             role_id    = COALESCE(role_id, v_role_id),
             view_scope = COALESCE(NULLIF(btrim(view_scope), ''), 'Y'),
             mgr_name   = COALESCE(NULLIF(btrim(mgr_name), ''), NULLIF(btrim(p_name), '')),
             updated_at = now()
       WHERE id = v_staff_id
         AND lpx_sub IS NULL;
      IF FOUND THEN
        RETURN v_staff_id;
      END IF;
      v_staff_id := NULL;
    END IF;
  END IF;

  /* ------------------------------------------------------------------ *
   * (c) Mint a new staff row.
   *
   *     `mgr_id` is `text NOT NULL UNIQUE` and is the human-readable key
   *     that ends up in `created_by` on every record this person touches,
   *     so it wants to be recognisable rather than a UUID. The email
   *     local part, stripped to the characters a legacy id can hold, is
   *     the best available answer; a Korean-only or missing email leaves
   *     nothing after the strip, hence the 'admin' floor.
   * ------------------------------------------------------------------ */
  v_base := lower(
    regexp_replace(split_part(COALESCE(NULLIF(btrim(p_email), ''), 'admin'), '@', 1),
                   '[^A-Za-z0-9._-]', '', 'g')
  );
  v_base := left(COALESCE(NULLIF(v_base, ''), 'admin'), 40);

  /*
   * Collision handling. The EXISTS-then-INSERT shape would race; this
   * one lets the UNIQUE constraint decide and reacts to which constraint
   * fired, inside a BEGIN..EXCEPTION block (a subtransaction, so a
   * failed attempt rolls back without losing the whole call).
   */
  FOR v_attempt IN 1..10 LOOP
    v_mgr_id := CASE WHEN v_attempt = 1 THEN v_base ELSE v_base || v_attempt::text END;
    BEGIN
      INSERT INTO staff (mgr_id, lpx_sub, mgr_name, mgr_email,
                         role_id, view_scope, active, deleted, created_by)
      VALUES (v_mgr_id,
              p_lpx_sub,
              NULLIF(btrim(COALESCE(p_name, '')), ''),
              NULLIF(btrim(COALESCE(p_email, '')), ''),
              v_role_id,
              -- 'Y' is the value VIEW_SCOPE_ALL recognises as "sees every
              -- row". Anything unrecognised means "own rows only", so a
              -- superuser with a blank view_scope would be able to open
              -- every screen and see nothing on any of them.
              'Y',
              true,
              false,
              -- The audit marker. `created_by` is plain text (historical
              -- rows reference mgr_ids that no longer exist), which makes
              -- it a usable tag: see the review query in section 5.
              'lpx-bootstrap')
      RETURNING id INTO v_staff_id;

      RETURN v_staff_id;
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;

      /*
       * `staff_lpx_sub_key` is PostgreSQL's generated name for the UNIQUE
       * on staff.lpx_sub (<table>_<column>_key). Hitting it means a
       * concurrent sign-in by this same person -- a double-clicked login,
       * or two tabs -- got there first, so their row is the answer.
       */
      IF v_constraint = 'staff_lpx_sub_key' THEN
        SELECT id INTO v_staff_id FROM staff WHERE lpx_sub = p_lpx_sub;
        IF v_staff_id IS NOT NULL THEN
          RETURN v_staff_id;
        END IF;
        -- The winner has not committed yet, so its row is not visible to
        -- this transaction and there is nothing honest to return. Re-raise
        -- and let the caller retry; the guard reports it as a 503.
        RAISE;
      END IF;

      -- Otherwise it was `staff_mgr_id_key`: the readable id is taken by
      -- a different person. Next suffix.
    END;
  END LOOP;

  RAISE EXCEPTION
    'staff_bootstrap_superuser: could not allocate a free mgr_id from the base "%" '
    'in 10 attempts. Create the staff row by hand and set its lpx_sub to %.',
    v_base, p_lpx_sub;
END;
$fn$;

-- ---------------------------------------------------------------------
-- staff_self_register()
-- ---------------------------------------------------------------------
-- 1. staff_self_register() -- a new employee puts themselves in the queue
-- Called by POST /api/v0/registration for a verified LPX account that
-- holds the NEOTMS app authority and has NO staff row. Returns staff.id;
-- the application then re-reads the row through the same query every
-- sign-in uses, so there is one mapping from staff row to caller.
--
-- WHY A FUNCTION, AND NOT AN INSERT IN TYPESCRIPT
--   The same three reasons as staff_bootstrap_superuser (006 section 4),
--   and the first is the one that bites:
--
--     1. The pooler is in transaction mode, so one statement is the only
--        unit that is reliably atomic. The mgr_id collision loop below is
--        a write-then-react sequence; as application statements it would
--        be spread across backends, and a double-clicked sign-up button
--        could produce two staff rows for one person -- which splits their
--        project history, because `mgr_id` is what every legacy REG_ID
--        points at.
--     2. The `unique_violation` handler needs a subtransaction. There is
--        no equivalent in the application.
--     3. `role_id`, `view_scope` and `active` are the three values this
--        codebase refuses to let a caller influence. This is the ONE write
--        path in the system that an unapproved account can reach, so the
--        decision belongs in the same place as the constraints that bound
--        it -- not in a parameter list where a future refactor could widen
--        it by adding an argument.
--
-- WHAT THE CALLER MAY SAY ABOUT THEMSELVES
--   The five `p_name..p_position` parameters, and nothing else. They are
--   prefilled in the form from LPX's /userInfo and all five are editable,
--   including the name: `mgr_name` is what gets printed on a purchase
--   order, and the name on an SSO account is not always the name a person
--   works under. See SelfProfileSchema in neotms.schemas.ts.
--
--   What the caller CANNOT say: role_id, view_scope, active, mgr_id,
--   corp_code, lpx_sub. The first three are the permission system and are
--   literals below; the last three are identity -- `lpx_sub` comes from a
--   verified token, `mgr_id` is minted here, and `corp_code` is left NULL
--   for an administrator to set, because which group entity employs
--   somebody is not a self-reported fact.

CREATE OR REPLACE FUNCTION staff_self_register(
  p_lpx_sub  text,
  p_name     text,
  p_name_eng text,
  p_email    text,
  p_phone    text,
  p_position text,
  p_ip       text
)
RETURNS bigint
LANGUAGE plpgsql
-- Pinned, like every function in db/: the pooler gives out whatever
-- session it has, and a function whose table references depend on the
-- caller's search_path is a function that resolves differently depending
-- on who called it.
SET search_path = public, pg_temp
AS $fn$
DECLARE
  /*
   * `p_`/`v_` prefixes throughout, and not for tidiness. In PL/pgSQL a
   * variable whose name matches a column of a table the statement touches
   * raises `column reference "..." is ambiguous` -- at CALL time, not at
   * CREATE time. A plain `lpx_sub` here would compile cleanly and then
   * fail on the first real sign-up.
   */
  v_staff_id   bigint;
  v_base       text;
  v_mgr_id     text;
  v_ip         inet;
  v_attempt    integer;
  v_constraint text;
BEGIN
  IF p_lpx_sub IS NULL OR btrim(p_lpx_sub) = '' THEN
    RAISE EXCEPTION 'staff_self_register: p_lpx_sub must not be blank';
  END IF;

  IF NULLIF(btrim(COALESCE(p_name, '')), '') IS NULL THEN
    -- The schema allows a NULL mgr_name (the ETL loads some), but a row
    -- created here must have one: it is the 담당자 printed on every
    -- document this person will issue, and nobody will ever go back and
    -- fill it in. SelfProfileSchema requires it too; this is the backstop.
    RAISE EXCEPTION 'staff_self_register: p_name must not be blank';
  END IF;

  /* ------------------------------------------------------------------ *
   * (a) This identity already has a row. Return it, change nothing.
   *
   *     The application checks for this first and answers 409, so
   *     reaching here means a RACE -- a double-clicked button, or two
   *     tabs submitting the form at once. Returning the existing id makes
   *     the loser of that race indistinguishable from the winner, which
   *     is the right outcome for a button somebody pressed twice.
   *
   *     Deliberately not an UPDATE. A second sign-up must not be able to
   *     rewrite the name on a row an administrator may already have
   *     approved -- that would be a self-service edit of an approved
   *     record arriving through the one endpoint unapproved accounts can
   *     reach. Correcting your own details later is a different feature
   *     with a different route.
   * ------------------------------------------------------------------ */
  SELECT id INTO v_staff_id FROM staff WHERE lpx_sub = p_lpx_sub;
  IF v_staff_id IS NOT NULL THEN
    RETURN v_staff_id;
  END IF;

  /* ------------------------------------------------------------------ *
   * (b) THERE IS NO ADOPT-BY-EMAIL BRANCH, and that is the single most
   *     important difference between this function and
   *     staff_bootstrap_superuser.
   *
   *     The bootstrap has one (006 section 4b): it finds an unclaimed
   *     legacy row with a matching email and takes it over. Doing the same
   *     here would be a privilege escalation anybody could perform, and
   *     the reason is that by the time this function runs, THE EMAIL MATCH
   *     HAS ALREADY BEEN TRIED AND LOST.
   *
   *     NeotmsAuthGuard's just-in-time linking (StaffUnclaimedByEmailOps)
   *     runs on every sign-in and adopts an unclaimed row whose email
   *     matches, provided it is `active` and not `deleted`. The
   *     application only calls this function when that lookup came back
   *     empty. So the unclaimed rows still matching this email are exactly
   *     the ones the guard refused to link:
   *
   *       * `active = false` -- a departed or suspended employee. Adopting
   *         it would hand back access an administrator removed, and the
   *         new person would inherit that row's `role_id`, which may be a
   *         director's. Sign up with an address matching a former
   *         manager's record and you are that manager.
   *       * `deleted = true`  -- same, with less evidence.
   *
   *     An email is also not proof of identity here. LPX accounts and
   *     legacy SY_MGR rows were populated independently, addresses get
   *     reused when people leave, and nobody reviews this: the whole point
   *     of the endpoint is that it runs with no administrator present.
   *
   *     The cost of not adopting is a duplicate row for a returning
   *     employee whose old record was deactivated, which an administrator
   *     resolves by hand with the history in front of them. That is the
   *     cheaper mistake by a wide margin.
   * ------------------------------------------------------------------ */

  /* ------------------------------------------------------------------ *
   * (c) The client address, defensively.
   *
   *     `created_ip` is inet and the value arrives from
   *     `x-forwarded-for`, which is client-controlled. clientInet() in
   *     NeotmsWrite.ts already shape-checks it, but the check is a
   *     character-class test: "1.2.3.4.5" passes it and inet rejects it.
   *     Everywhere else in the application a bad cast loses one save.
   *     Here it would lose the registration -- permanently, for anybody
   *     behind whatever proxy produced the value, with the screen saying
   *     only that it could not be saved. So the cast gets its own
   *     subtransaction and a bad address becomes NULL.
   * ------------------------------------------------------------------ */
  BEGIN
    v_ip := NULLIF(btrim(COALESCE(p_ip, '')), '')::inet;
  EXCEPTION WHEN invalid_text_representation THEN
    v_ip := NULL;
  END;

  /* ------------------------------------------------------------------ *
   * (d) Mint the row.
   *
   *     `mgr_id` is `text NOT NULL UNIQUE` and is the human-readable key
   *     that ends up in `created_by` on every record this person touches,
   *     so it wants to be recognisable rather than a UUID. The email local
   *     part, stripped to the characters a legacy id can hold, is the best
   *     available answer; a Korean-only or missing email leaves nothing
   *     after the strip, hence the 'user' floor.
   * ------------------------------------------------------------------ */
  v_base := lower(
    regexp_replace(split_part(COALESCE(NULLIF(btrim(p_email), ''), 'user'), '@', 1),
                   '[^A-Za-z0-9._-]', '', 'g')
  );
  v_base := left(COALESCE(NULLIF(v_base, ''), 'user'), 40);

  /*
   * Collision handling. The EXISTS-then-INSERT shape would race; this one
   * lets the UNIQUE constraint decide and reacts to which constraint
   * fired, inside a BEGIN..EXCEPTION block (a subtransaction, so a failed
   * attempt rolls back without losing the whole call).
   */
  FOR v_attempt IN 1..10 LOOP
    v_mgr_id := CASE WHEN v_attempt = 1 THEN v_base ELSE v_base || v_attempt::text END;
    BEGIN
      INSERT INTO staff (mgr_id, lpx_sub,
                         mgr_name, mgr_name_eng, mgr_email, mgr_phone, mgr_position,
                         role_id, view_scope, active, deleted, created_by, created_ip)
      VALUES (v_mgr_id,
              p_lpx_sub,
              btrim(p_name),
              NULLIF(btrim(COALESCE(p_name_eng, '')), ''),
              NULLIF(btrim(COALESCE(p_email, '')),    ''),
              NULLIF(btrim(COALESCE(p_phone, '')),    ''),
              NULLIF(btrim(COALESCE(p_position, '')), ''),
              -- THE THREE SECURITY COLUMNS, as literals.
              --
              -- NULL role_id is what makes this a request rather than an
              -- account: RoleMenuPermissionsOps is not even called for a
              -- NULL role, the permission matrix is empty, and every
              -- menu-gated route refuses. GET /api/v0/me reports it as
              -- `registration: "pending"` and the SPA shows the waiting
              -- notice.
              NULL,
              -- 'N' and not NULL. Both mean "own rows only" to the server
              -- (anything outside VIEW_SCOPE_ALL does), so this is not a
              -- security difference -- it is so the 사용자 관리 radio shows
              -- a DECIDED value. A NULL there renders as "본인 담당분만"
              -- indistinguishably from a deliberate 'N', and the admin
              -- cannot tell whether anyone has thought about it.
              'N',
              -- Active, and this one is easy to get wrong in the safe-
              -- looking direction. `false` would make whyUnusable() return
              -- "inactive", which is a 403 -- so the person who just
              -- submitted the form would be told their account has been
              -- DEACTIVATED, having never had one. Approval is withheld by
              -- the NULL role above; `active` is not the gate.
              true,
              false,
              -- The audit marker, matching 'lpx-bootstrap' in 006. This
              -- one means "nobody in NEOTMS approved this row's creation",
              -- which is true of every row it marks and is the thing worth
              -- being able to query. `created_by` is plain text, not an FK
              -- (historical rows reference mgr_ids that no longer exist),
              -- which is what makes it usable as a tag.
              'self-registration',
              v_ip)
      RETURNING id INTO v_staff_id;

      RETURN v_staff_id;
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;

      /*
       * `staff_lpx_sub_key` is PostgreSQL's generated name for the UNIQUE
       * on staff.lpx_sub (<table>_<column>_key). Hitting it means a
       * concurrent sign-up by this same person got there first, so their
       * row is the answer -- the same race branch (a) covers when the
       * winner has already committed.
       */
      IF v_constraint = 'staff_lpx_sub_key' THEN
        SELECT id INTO v_staff_id FROM staff WHERE lpx_sub = p_lpx_sub;
        IF v_staff_id IS NOT NULL THEN
          RETURN v_staff_id;
        END IF;
        -- The winner has not committed yet, so its row is not visible to
        -- this transaction and there is nothing honest to return. Re-raise
        -- and let the caller retry.
        RAISE;
      END IF;

      -- Otherwise it was `staff_mgr_id_key`: the readable id is taken by a
      -- different person. Next suffix.
    END;
  END LOOP;

  RAISE EXCEPTION
    'staff_self_register: could not allocate a free mgr_id from the base "%" in 10 attempts. '
    'Create the staff row by hand and set its lpx_sub to %.',
    v_base, p_lpx_sub;
END;
$fn$;

-- ---------------------------------------------------------------------
-- staff_self_register_bootstrap()
-- ---------------------------------------------------------------------
-- 2. staff_self_register_bootstrap() -- an LPX admin signs up, and is
--    approved on the spot
-- Called by POST /api/v0/registration INSTEAD of staff_self_register()
-- when, and only when, the verified LPX account holds the bootstrap
-- authority (`lpx.admin.access`, NEOTMS_BOOTSTRAP_AUTHORITY_ID). Returns
-- staff.id, like its sibling.
--
-- WHY A SECOND FUNCTION AND NOT A FLAG ON THE FIRST
--   The obvious shape is `staff_self_register(..., p_bootstrap boolean)`.
--   It is refused here, and the reason is written down in section 1 and
--   pinned by a test: staff_self_register() is THE ONE WRITE PATH AN
--   UNAPPROVED ACCOUNT CAN REACH, and the three columns that decide what
--   a row may do -- role_id, view_scope, active -- are literals in its
--   body precisely so that no argument can influence them. A boolean that
--   selects between two sets of literals is still an argument that
--   selects a permission level, and the next person to widen it would
--   have a precedent rather than a prohibition to argue with.
--
--   So the two paths are two functions, each with its own literals, and
--   the choice between them is made in TypeScript from a verified
--   authority list that SQL cannot see.
--
-- WHY IT WRAPS RATHER THAN COPIES
--   Everything hard about minting a staff row -- the mgr_id collision
--   loop, the unique_violation handler, the double-submit race -- lives
--   in staff_self_register(). Copying it would make a third copy (the
--   second is in staff_bootstrap_superuser) of logic whose bugs are
--   invisible until two people sign up in the same second. This calls it
--   and then finishes the row, all inside one function, therefore one
--   statement, therefore one transaction under the pooler.
--
-- WHAT "APPROVED ON THE SPOT" MEANS, EXACTLY
--   role_id = the NEOTMS_SYSADMIN role, view_scope = 'Y'. The same two
--   values staff_bootstrap_superuser() hands out, for the same reason: a
--   superuser whose view_scope is not 'Y' can open every screen and see
--   nothing on any of them.
--
--   It does NOT write staff_attribute. The superuser OVERRIDE already
--   follows the authority at request time -- see `isSuperuser` in
--   NeotmsAuthGuard -- so storing it here would outlive the authority and
--   turn "revoke it on LPX" into a revocation that no longer revokes.
--
-- THE CONSEQUENCE, STATED PLAINLY
--   An account that holds lpx.admin.access can give itself a NEOTMS
--   administrator account by filling in a form. That is not new -- such a
--   holder can already grant themselves the NEOTMS app authority on LPX,
--   and staff_bootstrap_superuser() has let them in silently since day
--   one. What changes is that it now leaves a form submission and the row
--   below, instead of happening invisibly at sign-in.

CREATE OR REPLACE FUNCTION staff_self_register_bootstrap(
  p_lpx_sub  text,
  p_name     text,
  p_name_eng text,
  p_email    text,
  p_phone    text,
  p_position text,
  p_ip       text
)
RETURNS bigint
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
  /* `p_`/`v_` prefixes, for the reason section 1 gives -- a local named
   * like a column raises "column reference is ambiguous" at CALL time,
   * not at CREATE time. */
  v_role_id  bigint;
  v_existing bigint;
  v_staff_id bigint;
BEGIN
  SELECT id INTO v_role_id FROM sys_role WHERE role_code = 'NEOTMS_SYSADMIN';
  IF v_role_id IS NULL THEN
    RAISE EXCEPTION
      'staff_self_register_bootstrap: the NEOTMS_SYSADMIN role is missing. '
      'Apply db/002_initial_seeding.sql -- an administrator cannot be '
      'approved into a role that does not exist.';
  END IF;

  /* ------------------------------------------------------------------ *
   * Was there a row before this call? The question has to be asked HERE,
   * because the next line creates one.
   *
   * It decides between finishing a row this call made -- which is ours to
   * set, nobody has configured it -- and repairing one that already
   * existed, where an explicit role or view_scope is somebody's decision
   * and must not be overwritten by a sign-up form.
   * ------------------------------------------------------------------ */
  SELECT id INTO v_existing FROM staff WHERE lpx_sub = p_lpx_sub;

  v_staff_id := staff_self_register(
                  p_lpx_sub, p_name, p_name_eng, p_email, p_phone, p_position, p_ip);

  IF v_existing IS NULL THEN
    /* The row was minted a line ago with role_id NULL and view_scope 'N'
     * -- an approval request. Finish it as an administrator's account.
     *
     * created_by gets its own marker rather than reusing 'lpx-bootstrap'.
     * Both mean "this account let itself in", but they are different
     * events: 'lpx-bootstrap' is a row minted SILENTLY at sign-in, this
     * one is a form somebody filled in. An auditor reading the column
     * should be able to tell which, because only one of them has a name,
     * a phone number and a position that a person typed. */
    UPDATE staff
       SET role_id    = v_role_id,
           view_scope = 'Y',
           created_by = 'lpx-bootstrap-signup',
           updated_at = now()
     WHERE id = v_staff_id;
  ELSE
    /* A row already existed, so this is a RACE or a stale tab -- the
     * application answers 409 before calling anything when it can see the
     * row, and the console never shows the form to an identity that has
     * one. Repair it the way the sign-in path would, which COALESCEs and
     * therefore never overrides a deliberate role or scope. */
    PERFORM staff_bootstrap_superuser(p_lpx_sub, p_email, p_name);
  END IF;

  RETURN v_staff_id;
END;
$fn$;

-- ---------------------------------------------------------------------
-- neotms_staff_group_letter()
-- ---------------------------------------------------------------------
-- 이 직원의 글자 (영업담당이면 없을 때 배정). 영업담당이 아니면 null.

CREATE OR REPLACE FUNCTION neotms_staff_group_letter(p_staff bigint) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_letter text;
  v_name   text;
  v_res    text[] := ARRAY['J','N','H','L'];
  v_pick   text;
BEGIN
  IF p_staff IS NULL THEN RETURN NULL; END IF;
  SELECT s.job_group_letter, s.mgr_name INTO v_letter, v_name FROM staff s WHERE s.id = p_staff;
  IF v_letter IS NOT NULL THEN RETURN v_letter; END IF;
  IF NOT EXISTS (SELECT 1 FROM staff_attribute a WHERE a.staff_id = p_staff AND a.attribute = 'NEOTMS_USER_ATTRIBUTE_SALES_MANAGER') THEN
    RETURN NULL;
  END IF;
  v_pick := CASE trim(v_name) WHEN '조선미' THEN 'J' WHEN '유나경' THEN 'N' WHEN '조수현' THEN 'H' WHEN '이하경' THEN 'L' END;
  IF v_pick IS NULL OR EXISTS (SELECT 1 FROM staff WHERE job_group_letter = v_pick) THEN
    SELECT l INTO v_pick
      FROM unnest(string_to_array('A,B,C,D,E,F,G,I,K,M,O,P,Q,R,S,T,U,V,W,Y,Z', ',')) AS l
     WHERE NOT EXISTS (SELECT 1 FROM staff WHERE job_group_letter = l)
     ORDER BY l LIMIT 1;
  END IF;
  IF v_pick IS NULL THEN RETURN NULL; END IF;  -- 글자가 다 찼다 → 'X' 로 떨어진다
  UPDATE staff SET job_group_letter = v_pick WHERE id = p_staff AND job_group_letter IS NULL;
  RETURN v_pick;
END $$;

-- ---------------------------------------------------------------------
-- neotms_job_group_suffix()
-- ---------------------------------------------------------------------
-- 소문자·숫자 무작위 두 자리.

CREATE OR REPLACE FUNCTION neotms_job_group_suffix() RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT substr('abcdefghijklmnopqrstuvwxyz0123456789', 1 + floor(random() * 36)::int, 1)
      || substr('abcdefghijklmnopqrstuvwxyz0123456789', 1 + floor(random() * 36)::int, 1)
$$;

-- ---------------------------------------------------------------------
-- neotms_next_job_group()
-- ---------------------------------------------------------------------
-- 새 그룹 코드 하나 (번호를 하나 쓴다) — 014 의 함수에 두 자리만 더했다.

CREATE OR REPLACE FUNCTION neotms_next_job_group(p_staff bigint, p_project bigint) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v_letter text;
BEGIN
  v_letter := neotms_staff_group_letter(p_staff);
  IF v_letter IS NULL THEN
    v_letter := neotms_staff_group_letter((SELECT prj_mgr_id FROM project WHERE id = p_project));
  END IF;
  RETURN coalesce(v_letter, 'X') || nextval('job_group_seq')::text || neotms_job_group_suffix();
END $$;

-- ---------------------------------------------------------------------
-- next_project_code()
-- ---------------------------------------------------------------------
-- 앞 글자 → 다음 코드. 알 수 없는 앞 글자(NULL 포함)는 오류 — 코드 없는 프로젝트가 생기지 않게.

CREATE OR REPLACE FUNCTION next_project_code(p_prefix text) RETURNS text
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  v_seq text;
BEGIN
  v_seq := CASE p_prefix
    WHEN 'PRJ' THEN 'seq_project_code'
    WHEN 'LPJ' THEN 'seq_project_code_lpj'
    WHEN 'BPJ' THEN 'seq_project_code_bpj'
    WHEN 'WPJ' THEN 'seq_project_code_wpj'
    WHEN 'JPJ' THEN 'seq_project_code_jpj'
    WHEN 'TRJ' THEN 'seq_project_code_trj'
  END;
  IF v_seq IS NULL THEN
    RAISE EXCEPTION 'next_project_code: unknown project code prefix %', coalesce(p_prefix, 'NULL');
  END IF;
  RETURN p_prefix || '_' || lpad(nextval(v_seq)::text, 6, '0');
END $$;

-- ---------------------------------------------------------------------
-- neotms_job_prepay_linked_at()
-- ---------------------------------------------------------------------
-- 연결 시각: prepay_id 가 바뀔 때만 다시 찍는다 (같은 선결제로 다시 저장해도 순서가 밀리지 않게).

CREATE OR REPLACE FUNCTION neotms_job_prepay_linked_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.prepay_id IS DISTINCT FROM OLD.prepay_id THEN
    NEW.prepay_linked_at := CASE WHEN NEW.prepay_id IS NULL THEN NULL ELSE clock_timestamp() END;
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------
-- neotms_project_prepay_short()
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION neotms_project_prepay_short(pid bigint) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN COUNT(*) FILTER (WHERE j.prepay_id IS NOT NULL) = 0 THEN NULL
              ELSE COALESCE(SUM(CASE WHEN j.prepay_id IS NOT NULL THEN pa.shortfall
                                     ELSE COALESCE(j.job_price_ksum, 0) + COALESCE(j.job_price_vat, 0) END), 0) END
    FROM job j
    LEFT JOIN prepay_allocation pa ON pa.job_id = j.id
   WHERE j.project_id = pid AND j.deleted = false AND j.job_state IS DISTINCT FROM '취소'
$$;

-- ---------------------------------------------------------------------
-- neotms_job_vat_effective()
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION neotms_job_vat_effective(p_vat numeric, p_krw_sum numeric, p_coin text) RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
           WHEN p_vat IS NOT NULL THEN p_vat
           WHEN upper(coalesce(p_coin, 'KRW')) = 'KRW' THEN round(coalesce(p_krw_sum, 0) * 0.1)
           ELSE 0
         END
$$;

-- ---------------------------------------------------------------------
-- neotms_project_sales_total()
-- ---------------------------------------------------------------------
-- 매출액(공급가, 원화) — 취소·지운 작업 제외.

CREATE OR REPLACE FUNCTION neotms_project_sales_total(pid bigint) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT COALESCE(SUM(COALESCE(j.job_price_ksum, 0)), 0)
    FROM job j
   WHERE j.project_id = pid AND j.deleted = false AND j.job_state IS DISTINCT FROM '취소'
$$;

-- ---------------------------------------------------------------------
-- neotms_project_sales_vat()
-- ---------------------------------------------------------------------
-- 작업 세액 합 (취소·지운 작업 제외) — 청구 요청의 부가세 어림 (청구액 × 세액/공급가).

CREATE OR REPLACE FUNCTION neotms_project_sales_vat(pid bigint) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT COALESCE(SUM(neotms_job_vat_effective(j.job_price_vat, j.job_price_ksum, j.coin_code)), 0)
    FROM job j
   WHERE j.project_id = pid AND j.deleted = false AND j.job_state IS DISTINCT FROM '취소'
$$;

-- ---------------------------------------------------------------------
-- neotms_project_prepay_covered()
-- ---------------------------------------------------------------------
-- 선결제로 소진된 금액(공급가 기준) — 선결제 작업마다 (공급가+부가세 − 부족액) 을 공급가 비율로.

CREATE OR REPLACE FUNCTION neotms_project_prepay_covered(pid bigint) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT ROUND(COALESCE(SUM(
           CASE WHEN COALESCE(j.job_price_ksum, 0) + COALESCE(j.job_price_vat, 0) <= 0 THEN 0
                ELSE GREATEST(0, COALESCE(j.job_price_ksum, 0)
                       * (1 - COALESCE(pa.shortfall, 0) / (COALESCE(j.job_price_ksum, 0) + COALESCE(j.job_price_vat, 0))))
           END), 0), 2)
    FROM job j
    LEFT JOIN prepay_allocation pa ON pa.job_id = j.id
   WHERE j.project_id = pid AND j.deleted = false AND j.job_state IS DISTINCT FROM '취소'
     AND j.prepay_id IS NOT NULL
$$;

-- ---------------------------------------------------------------------
-- neotms_project_billing_balance()
-- ---------------------------------------------------------------------
-- 청구 잔액·정산 잔액. 금액이 NULL(전액)인 줄은 그 시점의 남은 금액 전부.

CREATE OR REPLACE FUNCTION neotms_project_billing_balance(pid bigint, which text) RETURNS numeric LANGUAGE sql STABLE AS $$
  WITH base AS (
    SELECT neotms_project_sales_total(pid) - neotms_project_prepay_covered(pid) AS due
  ), lines AS (
    SELECT bool_or(b.amount IS NULL) AS has_whole, COALESCE(SUM(b.amount), 0) AS part
      FROM project_billing b WHERE b.project_id = pid AND b.kind = which
  )
  SELECT CASE WHEN l.has_whole THEN 0 ELSE GREATEST(b.due, 0) - l.part END
    FROM base b, lines l
$$;

-- ---------------------------------------------------------------------
-- neotms_project_requested()
-- ---------------------------------------------------------------------
-- 청구 요청 합 (반려·지운 것 제외).

CREATE OR REPLACE FUNCTION neotms_project_requested(pid bigint) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT COALESCE(SUM(amount), 0) FROM billing_request WHERE project_id = pid AND deleted = false AND state <> '반려'
$$;

-- ---------------------------------------------------------------------
-- neotms_project_billing_due()
-- ---------------------------------------------------------------------
-- 청구·정산할 금액 = 매출액 − 선결제 소진액 (0 아래로 내려가지 않음).

CREATE OR REPLACE FUNCTION neotms_project_billing_due(pid bigint) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT GREATEST(neotms_project_sales_total(pid) - neotms_project_prepay_covered(pid), 0)
$$;

-- ---------------------------------------------------------------------
-- neotms_project_settle_day()
-- ---------------------------------------------------------------------
-- 마지막 정산일 (영업 시트 정산 칸: '12/10 전체 정산').

CREATE OR REPLACE FUNCTION neotms_project_settle_day(pid bigint) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT MAX(day) FROM project_billing WHERE project_id = pid AND kind = 'settle'
$$;

-- ---------------------------------------------------------------------
-- neotms_project_settle_state()
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION neotms_project_settle_state(pid bigint) RETURNS text LANGUAGE sql STABLE AS $$
  WITH d AS (SELECT neotms_project_billing_due(pid) AS due, neotms_project_prepay_covered(pid) AS covered),
       s AS (SELECT COUNT(*) AS n, bool_or(amount IS NULL) AS whole, COALESCE(SUM(amount), 0) AS amt
               FROM project_billing WHERE project_id = pid AND kind = 'settle')
  SELECT CASE WHEN s.n > 0 THEN CASE WHEN s.whole OR s.amt >= d.due THEN '전체 정산' ELSE '일부 정산' END
              WHEN d.covered > 0 THEN CASE WHEN d.due <= 0 THEN '전체 정산' ELSE '일부 정산' END
         END
    FROM d, s
$$;

-- ---------------------------------------------------------------------
-- neotms_billing_sync_project()
-- ---------------------------------------------------------------------
-- 046: 작업 진행상태에서 '일부청구'·'전체청구' 를 뺀다 (팀장님 2026-12-15).
--
-- 1. neotms_billing_sync_project(pid, actor) — 청구·정산 탭 저장, 청구 요청 발행·입금 처리 뒤 서버가 부르던 함수.
--    지금까지는 발행이 있으면 프로젝트의 작업을 모두 '일부청구'/'전체청구' 로 바꿨다. 이제 아무것도 바꾸지 않는다
--    (청구는 프로젝트의 청구상태 neotms_project_bill_state 가 말한다). 부르는 쪽 코드가 그대로여도 되게 함수는 남긴다.
-- 2. 지금 '일부청구'·'전체청구' 인 작업 → '완료' (팀장님 결정).
--
-- 다시 실행해도 된다.

CREATE OR REPLACE FUNCTION neotms_billing_sync_project(pid bigint, actor text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  -- 2026-12-15 (db/046): 작업 진행상태를 바꾸지 않는다.
  RETURN;
END $$;

-- ---------------------------------------------------------------------
-- neotms_prepay_sync_project()
-- ---------------------------------------------------------------------
--   상태 규칙:
--     선결제 작업 없음            → '선결제 정산'/'추가 정산 필요' 였으면 '미정산' 으로, 아니면 그대로.
--     '정산완료'·'부분정산'(손으로) → 부족액이 늘지 않으면 그대로, 늘면 '추가 정산 필요'.
--     부족액 0                    → '선결제 정산', 아니면 '추가 정산 필요'.

CREATE OR REPLACE FUNCTION neotms_prepay_sync_project(pid bigint) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  after_short numeric := neotms_project_prepay_short(pid);
BEGIN
  IF pid IS NULL THEN RETURN; END IF;
  UPDATE project p
     SET prj_money_state = CASE
           WHEN after_short IS NULL THEN
             CASE WHEN p.prj_money_state IN ('선결제 정산', '추가 정산 필요') THEN '미정산' ELSE p.prj_money_state END
           WHEN p.prj_money_state IN ('정산완료', '부분정산') AND after_short <= COALESCE(p.prj_prepay_short, 0) THEN p.prj_money_state
           WHEN after_short = 0 THEN '선결제 정산'
           ELSE '추가 정산 필요' END,
         prj_prepay_short = after_short
   WHERE p.id = pid
     AND (p.prj_prepay_short IS DISTINCT FROM after_short
          OR (after_short IS NULL AND p.prj_money_state IN ('선결제 정산', '추가 정산 필요'))
          OR (after_short IS NOT NULL AND p.prj_money_state IS DISTINCT FROM '정산완료'
              AND p.prj_money_state IS DISTINCT FROM '부분정산'
              AND p.prj_money_state IS DISTINCT FROM CASE WHEN after_short = 0 THEN '선결제 정산' ELSE '추가 정산 필요' END));
END $$;

-- ---------------------------------------------------------------------
-- neotms_project_issued()
-- ---------------------------------------------------------------------
-- 발행된 금액 (청구 줄 + 카드결제 정산 줄). 금액 없는 옛 '전액' 줄이 있으면 전부.

CREATE OR REPLACE FUNCTION neotms_project_issued(pid bigint) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN bool_or(b.amount IS NULL) THEN neotms_project_billing_due(pid) ELSE COALESCE(SUM(b.amount), 0) END
    FROM project_billing b
   WHERE b.project_id = pid AND (b.kind = 'bill' OR (b.kind = 'settle' AND b.method = '카드결제'))
$$;

-- ---------------------------------------------------------------------
-- neotms_project_bill_state()
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION neotms_project_bill_state(pid bigint) RETURNS text LANGUAGE sql STABLE AS $$
  WITH d AS (SELECT neotms_project_billing_due(pid) AS due),
       i AS (SELECT COUNT(*) AS n FROM project_billing b
              WHERE b.project_id = pid AND (b.kind = 'bill' OR (b.kind = 'settle' AND b.method = '카드결제'))),
       r AS (SELECT COUNT(*) AS n FROM billing_request WHERE project_id = pid AND deleted = false AND state <> '반려')
  SELECT CASE WHEN i.n > 0 THEN CASE WHEN neotms_project_issued(pid) >= d.due THEN '전체 발행' ELSE '일부 발행' END
              WHEN r.n > 0 THEN CASE WHEN neotms_project_requested(pid) >= d.due THEN '전체 청구 요청' ELSE '일부 청구 요청' END
         END
    FROM d, i, r
$$;

-- ---------------------------------------------------------------------
-- neotms_prepay_sync_for()
-- ---------------------------------------------------------------------
-- 한 선결제를 나눠 쓰는 작업들은 순서대로 잔액을 나누므로, 한 작업이 바뀌면 같은 선결제의 다른 프로젝트도 다시 계산한다.

CREATE OR REPLACE FUNCTION neotms_prepay_sync_for(pids bigint[], prepays bigint[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT x AS pid FROM unnest(pids) x WHERE x IS NOT NULL
    UNION
    SELECT DISTINCT j.project_id FROM job j WHERE j.prepay_id = ANY(prepays) AND j.deleted = false
  LOOP
    PERFORM neotms_prepay_sync_project(r.pid);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- neotms_prepayment_sync()
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION neotms_prepayment_sync() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM neotms_prepay_sync_for(ARRAY[]::bigint[], ARRAY[NEW.id]);
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------
-- neotms_job_prepay_sync()
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION neotms_job_prepay_sync() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM neotms_prepay_sync_for(ARRAY[OLD.project_id], ARRAY[OLD.prepay_id]);
    RETURN OLD;
  ELSIF TG_OP = 'INSERT' THEN
    PERFORM neotms_prepay_sync_for(ARRAY[NEW.project_id], ARRAY[NEW.prepay_id]);
  ELSE
    PERFORM neotms_prepay_sync_for(ARRAY[NEW.project_id, OLD.project_id], ARRAY[NEW.prepay_id, OLD.prepay_id]);
  END IF;
  RETURN NEW;
END $$;

-- =====================================================================
-- 7. TRIGGERS
-- =====================================================================
--
-- Three, all on the prepayment chain, and all for the same reason: a
-- prepayment's remaining balance is the one figure in this schema that is
-- STORED as well as derived, because the 선결제 screen lists hundreds of rows
-- and recomputing each balance per row made that list the slowest page in
-- the console. A stored figure needs something to keep it right, and "the
-- application remembers to call the sync" is exactly the kind of rule that
-- holds until the first import, the first bulk edit, or the first screen
-- written by somebody who did not know about it.
--
-- So the database keeps it right instead. Every write that can change what
-- a prepayment has been drawn down by -- linking a job to it, repricing
-- that job, cancelling or deleting the job, moving it to another project,
-- or editing the prepayment's own amounts -- re-derives the figures from
-- the prepay_allocation view. The application never calls the sync itself.
--
-- The UPDATE OF column lists are load-bearing, not an optimisation detail:
-- adding a column that feeds the allocation without adding it here leaves
-- the stored balance stale in exactly the case nobody tests.
-- =====================================================================

-- ---------------------------------------------------------------------
-- tr_job_prepay_linked_at
-- ---------------------------------------------------------------------
-- Stamps job.prepay_linked_at, which is the order jobs draw on a
-- prepayment in. BEFORE, because it sets a column of the row being
-- written. Narrowed to prepay_id so that re-saving a job against the SAME
-- prepayment does not push it to the back of the queue -- an edit to the
-- job's price must not change which jobs get covered first.

CREATE TRIGGER tr_job_prepay_linked_at BEFORE INSERT OR UPDATE OF prepay_id ON job
  FOR EACH ROW EXECUTE FUNCTION neotms_job_prepay_linked_at();

-- ---------------------------------------------------------------------
-- tr_job_prepay_sync
-- ---------------------------------------------------------------------
-- Re-derives the prepayment totals after any write to a job that changes
-- what it consumes. DELETE is in the list as well as INSERT and UPDATE: a
-- hard-deleted job releases what it was covering, and `deleted` is in the
-- UPDATE OF list for the soft-delete path that does the same. project_id
-- is there because moving a job moves its draw with it, so two projects'
-- figures change on one write.

CREATE TRIGGER tr_job_prepay_sync
  AFTER INSERT OR DELETE OR UPDATE OF prepay_id, job_price_ksum, job_price_vat, job_state, deleted, project_id ON job
  FOR EACH ROW EXECUTE FUNCTION neotms_job_prepay_sync();

-- ---------------------------------------------------------------------
-- tr_prepayment_sync
-- ---------------------------------------------------------------------
-- The other direction: editing the prepayment's own supply_amount or
-- vat_amount changes how far it stretches over the jobs already linked to
-- it, so the allocation has to be re-derived without any job having been
-- touched.

CREATE TRIGGER tr_prepayment_sync AFTER UPDATE OF supply_amount, vat_amount, deleted ON prepayment
  FOR EACH ROW EXECUTE FUNCTION neotms_prepayment_sync();

-- 8. INDEXES
-- =====================================================================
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
--   db/verify_search.sql asserts the plan is not a Seq Scan.
--
--   COLUMN TYPE: every column below is `text` in 002_tables.sql. If any is
--   ever changed to varchar(n), PGroonga cannot use an index against it
--   and LIKE becomes a sequential search -- with no error and no plan
--   warning. This is the single sharpest edge in the file.
--
--   THE OPERATOR CLASS IS SCHEMA-QUALIFIED, and must stay that way.
--   001_extensions.sql installs PGroonga and pg_trgm `WITH SCHEMA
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
--   2. Run db/verify_search.sql. It asserts that the Korean
--      2-character LIKE really reaches the PGroonga index, and RAISEs if
--      it does not. Reading the plan by eye is not good enough here: the
--      failure mode of this whole design is a search that works and is
--      slow, which looks like nothing at all on 20 seed rows and looks
--      like the legacy system on 310,000.
-- =====================================================================
-- ANALYZE;
-- \i db/verify_search.sql
--
-- END 003_indexes.sql

-- ---------------------------------------------------------------------
-- 7b. Indexes for the type-detail tables
-- ---------------------------------------------------------------------
-- These belong here rather than in 003_indexes.sql because that file is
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
-- IF NOT EXISTS, and here rather than in 003_indexes.sql, because 003 is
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

