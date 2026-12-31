-- =====================================================================
-- etl/etl_lktms_01_staging.sql   (LKTMS -> NEOTMS, rev. 2026-12-30)
-- =====================================================================
-- Stage 1 of 3. Lands the SEVEN legacy CSV dumps in a staging schema,
-- VERBATIM, and defines the value-level converters stage 2 uses.
--
-- Run order:   01_staging -> 02_transform -> 03_finalise
-- Prerequisite: db/001..004 applied. Nothing else: as of 2026-12-30 this
--               ETL loads its own master tables.
--
-- ## What changed on 2026-12-30
--
-- It used to stage three dumps -- PRJTB_MAIN, PRJTB_JOB, PRJTB_PO -- and
-- REQUIRE that customer, customer_contact and translator had already been
-- filled by something else. ETL_MANUAL.md said they "have to be loaded
-- from their own legacy dumps first"; no such loader existed, so stage 2
-- aborted on its own preflight and the migration could not be run end to
-- end by anybody who had only this repository.
--
-- Four dumps now close that gap:
--
--   CUSTB_MAIN   ->  customer
--   CUSTB_MGR    ->  customer_contact
--   TRANTB_MAIN  ->  translator  +  translator_cat_tool
--   TRANTB_LANG  ->  translator_rate
--
-- corp still comes from db/004_initial_seeding.sql, and staff is still
-- expected to be partial -- most of these projects were created by people
-- who have since left.
--
-- ## Why everything lands as text
--
-- Every column here is `text`, including the ones that are obviously
-- dates and money. That is deliberate and it is the whole point of a
-- staging layer: the legacy columns are `nvarchar` and they really do
-- contain values no stricter type can hold --
--
--   PRJ_EDAY        '2025-1202'   '2026-08-06ㅂ'   '2024-05-39'
--   COIN_RATE       'WON'         '1,289.40'
--   PO_CAT_STOTAL   'NaN'
--   INV_DT          the four-character string 'NULL'
--
-- If the COPY had to cast, one bad cell in 397,027 rows would abort the
-- load and tell you only the line number. Landing it as text means every
-- row arrives, and the conversion happens in stage 2 where a value that
-- cannot be converted becomes NULL and gets REPORTED rather than killing
-- the run.
--
-- The staging tables are also the audit trail. After stage 2 the legacy
-- row is still here beside the loaded one, so "what did this project
-- look like in LKTMS" is a query, not a restore.
--
-- ## Re-running
--
-- Idempotent: the tables are dropped and recreated. Loading is cheap
-- (~140 MB, under a minute); there is no reason to make it incremental.
-- =====================================================================

BEGIN;

-- Drop the objects this file owns, NOT the schema.
--
-- `DROP SCHEMA lktms_stg CASCADE` was the obvious line to write here and
-- it is a trap: db/etl_lktms_00_indexes.sql records the parked search
-- index definitions in lktms_stg.dropped_index, and that table is the
-- only copy of them outside db/001_schemas.sql. Dropping the schema
-- would take it with them, stage 3 would find nothing to rebuild and
-- report nothing missing, and project/job/purchase_order would quietly
-- lose all 15 full-text indexes for good.
CREATE SCHEMA IF NOT EXISTS lktms_stg;

DROP TABLE IF EXISTS lktms_stg.custb_main;
DROP TABLE IF EXISTS lktms_stg.custb_mgr;
DROP TABLE IF EXISTS lktms_stg.trantb_main;
DROP TABLE IF EXISTS lktms_stg.trantb_lang;
DROP TABLE IF EXISTS lktms_stg.prjtb_main;
DROP TABLE IF EXISTS lktms_stg.prjtb_job;
DROP TABLE IF EXISTS lktms_stg.prjtb_po;
DROP FUNCTION IF EXISTS lktms_stg.lk_text(text);
DROP FUNCTION IF EXISTS lktms_stg.lk_ascii(text);
DROP FUNCTION IF EXISTS lktms_stg.lk_num(text);
DROP FUNCTION IF EXISTS lktms_stg.lk_date(text);
DROP FUNCTION IF EXISTS lktms_stg.lk_dnorm(text);
DROP FUNCTION IF EXISTS lktms_stg.lk_ymd_ok(text);
DROP FUNCTION IF EXISTS lktms_stg.lk_hour(text);
DROP FUNCTION IF EXISTS lktms_stg.lk_ts(text);
DROP FUNCTION IF EXISTS lktms_stg.lk_vec(text);
DROP FUNCTION IF EXISTS lktms_stg.lk_ip(text);

COMMENT ON SCHEMA lktms_stg IS
  'Verbatim landing zone for the LKTMS CSV dumps (ETL 2026-12-21). Every column is text on purpose; '
  'see db/etl_lktms_01_staging.sql. Safe to DROP once the load has been accepted -- nothing in the '
  'application reads it -- but keep it while any migrated row is still being questioned, because it '
  'is the only copy of what legacy actually held.';


-- ---------------------------------------------------------------------
-- 1. Raw tables -- column for column, in CSV order
-- ---------------------------------------------------------------------
-- The order matters: the dumps have NO header row, so \copy matches by
-- position. The names and the order below are PRJTB_MAIN / PRJTB_JOB /
-- PRJTB_PO as declared in docs/LKTMS_SCHEMA.sql.
--
-- (project_import_sample.csv DOES carry a header, and that header is
-- wrong -- it lists prj_sday_time twice, 30 names for 29 columns. Do not
-- generate these tables from it.)
-- ---------------------------------------------------------------------

CREATE TABLE lktms_stg.prjtb_main (
  stg_id             bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  prj_code           text,
  corp_code          text,
  coin_code          text,
  prj_name           text,
  prj_mgr            text,
  prj_mgr_name       text,
  prj_pm             text,
  prj_pm_name        text,
  cus_code           text,
  cus_code_name      text,
  cus_mgr            text,
  cus_mgr_name       text,
  prj_field2         text,
  prj_field          text,
  prj_state          text,
  prj_invoice_state  text,
  prj_money_state    text,
  inv_code           text,
  inv_dt             text,
  prj_sday           text,
  prj_sday_time      text,
  prj_eday           text,
  prj_eday_time      text,
  prj_content        text,
  reg_dt             text,
  upd_dt             text,
  reg_id             text,
  ip                 text,
  del_yn             text
);

CREATE TABLE lktms_stg.prjtb_job (
  stg_id          bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  prj_code        text,
  job_code        text,
  job_name        text,
  work_code       text,
  job_pm          text,
  job_pm_name     text,
  job_slang       text,
  job_elang       text,
  job_volume      text,
  unit_code       text,
  job_price_sel   text,
  job_price       text,
  job_price_dis   text,
  coin_code       text,
  coin_rate       text,
  job_price_sum   text,
  job_price_ksum  text,
  job_sday        text,
  job_sday_time   text,
  job_eday        text,
  job_eday_time   text,
  job_memo        text,
  job_state       text,
  reg_dt          text,
  upd_dt          text,
  reg_id          text,
  ip              text,
  del_yn          text
);

CREATE TABLE lktms_stg.prjtb_po (
  stg_id            bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  prj_code          text,
  job_code          text,
  po_code           text,
  po_name           text,
  po_work_code      text,
  po_cat_use        text,
  po_cat_word       text,
  po_cat_mid        text,
  po_cat_stotal     text,
  po_pm             text,
  po_pm_name        text,
  po_tran           text,
  po_tran_name      text,
  po_slang          text,
  po_elang          text,
  po_volume         text,
  po_unit_code      text,
  po_price_sel      text,
  po_price          text,
  po_coin_code      text,
  po_coin_rate      text,
  po_price_sum      text,
  po_price_ksum     text,
  po_tax            text,
  po_tax_price      text,
  po_tax_sum        text,
  po_sday           text,
  po_sday_time      text,
  po_eday           text,
  po_eday_time      text,
  po_lang           text,
  po_content        text,
  po_state          text,
  po_invoice_state  text,
  po_money_state    text,
  po_money_day      text,
  po_money_price    text,
  po_money_gubun    text,
  inv_code          text,
  inv_dt            text,
  reg_dt            text,
  upd_dt            text,
  reg_id            text,
  ip                text,
  del_yn            text,
  po_state_dt       text
);

-- ---------------------------------------------------------------------
-- The four master dumps (added 2026-12-30)
-- ---------------------------------------------------------------------
-- Until 2026-12-30 this file staged only the three project tables, and
-- ETL_MANUAL.md said the masters "have to be loaded from their own legacy
-- dumps first" -- by a loader that did not exist. These four tables are
-- that loader.
--
-- They are staged in the same shape and for the same reason as the three
-- above: every column text, every conversion in stage 2. Column ORDER is
-- load-bearing, because the \copy below matches by position.
-- ---------------------------------------------------------------------

-- Legacy CUSTB_MAIN (17 columns) -> customer
CREATE TABLE lktms_stg.custb_main (
  stg_id            bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  cus_code          text,
  cus_name          text,
  cus_email         text,
  cus_phone         text,
  cus_zip           text,
  cus_addr          text,
  cus_nation        text,
  cus_coin          text,
  cus_upro          text,
  cus_mincost       text,
  cus_field         text,
  state             text,
  reg_dt            text,
  upd_dt            text,
  reg_id            text,
  ip                text,
  del_yn            text
);

-- Legacy CUSTB_MGR (14 columns) -> customer_contact
CREATE TABLE lktms_stg.custb_mgr (
  stg_id            bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  cus_code          text,
  cus_mgr_seq       text,
  cus_mgr_name      text,
  cus_mgr_ori       text,
  cus_mgr_posi      text,
  cus_mgr_hphone    text,
  cus_mgr_phone     text,
  cus_mgr_email     text,
  cus_mgr_lang      text,
  state             text,
  reg_dt            text,
  upd_dt            text,
  reg_id            text,
  ip                text
);

-- Legacy TRANTB_MAIN (37 columns) -> translator + translator_cat_tool
--
-- TRAN_CAT_0..TRAN_CAT_6 are a repeating group in legacy and become one
-- translator_cat_tool row in stage 2; TRAN_FILE_1..TRAN_FILE_5 are staged
-- but NOT loaded (see stage 2 section 2h for why).
CREATE TABLE lktms_stg.trantb_main (
  stg_id            bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  tran_code         text,
  tran_name         text,
  tran_phone        text,
  tran_email        text,
  tran_dup          text,
  tran_msg          text,
  tran_work_con     text,
  tran_cat_use      text,
  tran_calc         text,
  tran_cat_0        text,
  tran_cat_1        text,
  tran_cat_2        text,
  tran_cat_3        text,
  tran_cat_4        text,
  tran_cat_5        text,
  tran_cat_6        text,
  tran_upro         text,
  tran_field        text,
  tran_unfield      text,
  tran_coin         text,
  tran_give         text,
  tran_ictax        text,
  tran_bank         text,
  tran_acc          text,
  tran_paypal       text,
  tran_file_1       text,
  tran_file_2       text,
  tran_file_3       text,
  tran_file_4       text,
  tran_file_5       text,
  tran_reg_dt       text,
  state             text,
  reg_dt            text,
  upd_dt            text,
  reg_id            text,
  ip                text,
  del_yn            text
);

-- Legacy TRANTB_LANG (13 columns) -> translator_rate
CREATE TABLE lktms_stg.trantb_lang (
  stg_id            bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  tran_code         text,
  tran_la_seq       text,
  work_code         text,
  tran_la_slang     text,
  tran_la_elang     text,
  tran_la_unit      text,
  tran_la_coin      text,
  tran_la_cost      text,
  state             text,
  reg_dt            text,
  upd_dt            text,
  reg_id            text,
  ip                text
);


-- ---------------------------------------------------------------------
-- 2. Converters
-- ---------------------------------------------------------------------
-- One function per legacy value shape. All of them follow the same rule:
-- a value that cannot be converted returns NULL rather than raising, so
-- a single bad cell cannot abort a 232,000-row INSERT. Stage 3 reports
-- every cell that went to NULL this way, with its staging row id.
--
-- None of them is allowed to GUESS. A date that is merely mistyped is
-- repaired (the typo is mechanical and visible); a date that is
-- genuinely impossible becomes NULL, because '2025-02-29' could be the
-- 28th or the 1st and inventing either puts a wrong deadline on a real
-- delivery record.
-- ---------------------------------------------------------------------

-- Trim, and treat the four-character string 'NULL' as what it is.
-- The dump writes an absent value as 'NULL' in some columns and as an
-- empty field in others -- INV_DT alone uses both (41,368 vs 70).
CREATE OR REPLACE FUNCTION lktms_stg.lk_text(v text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $fn$
  SELECT nullif(nullif(btrim(coalesce(v, '')), ''), 'NULL');
$fn$;

-- Full-width digits.
--
-- Seven cells in the dump contain them -- a Korean/Japanese IME left
-- U+FF10..U+FF19 where ASCII digits were meant. Six are inside names and
-- memos, where they must survive verbatim; the seventh is a date,
-- PRJ_EDAY '2026-01-1５'.
--
-- This runs inside the NUMERIC converters only, never on text. It
-- matters because PostgreSQL's \d is ASCII-only: without the translate,
-- that date fails every branch of lk_date and silently becomes NULL,
-- which is the one failure mode a regex gate cannot warn you about.
-- (Python's \d does match them, which is how the discrepancy surfaced.)
CREATE OR REPLACE FUNCTION lktms_stg.lk_ascii(v text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $fn$
  SELECT translate(btrim(coalesce(v, '')), '０１２３４５６７８９', '0123456789');
$fn$;

-- Money and quantities.
--
-- Three traps, all present in the data:
--   'WON'      -- COIN_RATE's way of saying "KRW, not converted". 90,146
--                 job rows and 219,855 PO rows. Not a number.
--   '1,289.40' -- thousands separators, in COIN_RATE and PO_COIN_RATE.
--                 '1,289.40'::numeric raises; this is the one that would
--                 have taken the load down.
--   'NaN'      -- numeric ACCEPTS this (NaN is a legal numeric value) and
--                 it survives a cast to numeric(14,2). It then poisons
--                 every sum it reaches, silently, forever. Rejected
--                 explicitly -- a regex gate alone would let it through.
--
-- The separators are removed by lk_ascii's own translate: its `to` string
-- is shorter than its `from`, and translate() DELETES the characters
-- that have no replacement.
CREATE OR REPLACE FUNCTION lktms_stg.lk_num(v text) RETURNS numeric
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $fn$
  SELECT CASE WHEN lktms_stg.lk_ascii(v) ~ '^-?\d+(\.\d+)?$'
              THEN lktms_stg.lk_ascii(v)::numeric END;
$fn$;

-- ---------------------------------------------------------------------
-- Dates
-- ---------------------------------------------------------------------
-- 1,309,900 date cells, 23 of which are not dates. lk_dnorm repairs the
-- 15 that are mechanically repairable; lk_ymd_ok rejects the 8 that name
-- a day which does not exist.
--
--   '2025-1202'      -> 2025-12-02   one missing hyphen
--   '2023-0626'      -> 2023-06-26        "
--   '2025-11-131'    -> 2025-11-13   one extra keystroke after a valid date
--   '2026-08-06ㅂ'   -> 2026-08-06   a Korean jamo typed into the field
--   '2026-01-1５'    -> 2026-01-15   a full-width digit (handled by lk_ascii)
--   '202-01-01'      -> NULL         three-digit year, unknowable
--   '2'              -> NULL
--   '2026-11-31'     -> NULL         November has 30 days
--   '2025-02-29'     -> NULL         2025 is not a leap year
--   '2026-02-0'      -> NULL         day zero
--
-- ## Why these are three functions and not one
--
-- So that all three INLINE. A SQL function is inlined into the calling
-- query only if its body is a single SELECT with no FROM and no CTE;
-- otherwise every call pays a full executor startup. The first version of
-- this file used one CTE-based function and it cost 88us per call -- and
-- lk_ts called it three times, which measured at over 575us per call and
-- put the load into the tens of minutes.
--
-- Split this way, every call folds into the caller's expression tree. The
-- cost is that lk_ascii and lk_dnorm are written out several times each;
-- the compiler, not the reader, is the one that has to expand them.
--
-- The validity test is arithmetic rather than a cast in an exception
-- block: to_date() is NOT lenient in PG 17 (it raises on 2026-11-31,
-- verified), ::date raises too, and an EXCEPTION block would open a
-- subtransaction on each of 1.3M calls to catch 8 of them.

-- Repair a mistyped date into 'YYYY-M-D' form, or NULL if it cannot be.
CREATE OR REPLACE FUNCTION lktms_stg.lk_dnorm(v text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $fn$
  SELECT CASE
           WHEN lktms_stg.lk_ascii(v) IN ('', 'NULL')          THEN NULL
           WHEN lktms_stg.lk_ascii(v) ~ '^\d{4}-\d{4}$'
             THEN left(lktms_stg.lk_ascii(v), 7) || '-' || right(lktms_stg.lk_ascii(v), 2)
           WHEN lktms_stg.lk_ascii(v) ~ '^\d{4}-\d{2}-\d{2}.+$'
             THEN left(lktms_stg.lk_ascii(v), 10)
           WHEN lktms_stg.lk_ascii(v) ~ '^\d{4}-\d{1,2}-\d{1,2}$'
             THEN lktms_stg.lk_ascii(v)
         END;
$fn$;

-- Is 'YYYY-M-D' a day that exists? NULL in, false out.
--
-- split_part() is strict, so a NULL argument gives NULL rather than '',
-- and NULL::int is NULL rather than an error -- which is what makes this
-- safe to call on lk_dnorm's NULL without a guard.
CREATE OR REPLACE FUNCTION lktms_stg.lk_ymd_ok(s text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $fn$
  SELECT coalesce(
           split_part(s, '-', 1)::int BETWEEN 1900 AND 2100
       AND split_part(s, '-', 2)::int BETWEEN 1 AND 12
       AND split_part(s, '-', 3)::int BETWEEN 1 AND
           CASE split_part(s, '-', 2)::int
             WHEN 2 THEN CASE WHEN (split_part(s, '-', 1)::int % 4 = 0
                                    AND split_part(s, '-', 1)::int % 100 <> 0)
                                 OR split_part(s, '-', 1)::int % 400 = 0
                              THEN 29 ELSE 28 END
             WHEN 4 THEN 30 WHEN 6 THEN 30 WHEN 9 THEN 30 WHEN 11 THEN 30
             ELSE 31 END,
           false);
$fn$;

CREATE OR REPLACE FUNCTION lktms_stg.lk_date(v text) RETURNS date
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $fn$
  SELECT CASE WHEN lktms_stg.lk_ymd_ok(lktms_stg.lk_dnorm(v))
              THEN make_date(split_part(lktms_stg.lk_dnorm(v), '-', 1)::int,
                             split_part(lktms_stg.lk_dnorm(v), '-', 2)::int,
                             split_part(lktms_stg.lk_dnorm(v), '-', 3)::int) END;
$fn$;

-- The hour-of-day columns (PRJ_SDAY_TIME, JOB_EDAY_TIME, ...).
--
-- Legacy split a deadline into a date column and a separate two-digit
-- hour, '00'..'23', occasionally unpadded ('8'). NEOTMS keeps the same
-- split, so this only has to become a time.
CREATE OR REPLACE FUNCTION lktms_stg.lk_hour(v text) RETURNS time
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $fn$
  SELECT CASE WHEN lktms_stg.lk_ascii(v) ~ '^\d{1,2}$'
               AND lktms_stg.lk_ascii(v)::int BETWEEN 0 AND 23
              THEN make_time(lktms_stg.lk_ascii(v)::int, 0, 0) END;
$fn$;

-- Timestamps: '2026-12-21 오후 3:26:13'.
--
-- A Korean-locale .NET ToString(), so the meridian marker is a Korean
-- word and it comes BEFORE the hour.
--
-- ## Parsed with split_part, not with a regex
--
-- The obvious implementation is one regexp_match with five capture
-- groups. Measured, that regex costs 122us per call on its own -- and
-- PostgreSQL FLATTENS the single-row subquery that would hold its
-- result, so the match is recomputed at every reference to it. Ten
-- references, 1.2ms per row, 397,027 rows: the first version of this
-- function measured at over 41 seconds for 52,128 rows.
--
-- split_part is a few microseconds, so the same flattening is now
-- harmless -- which is why the subquery below is safe to keep for
-- readability. The format is rigid enough to parse positionally:
-- verified across all 397,027 rows, every hour is 1..12, every minute
-- and second is under 60, and the only row that deviates at all is one
-- PO.REG_DT carrying a bare date with no time (the second branch).
--
-- (h % 12) + 12 for PM is what gets both 12 a.m. and 12 p.m. right; a
-- bare +12 turns noon into midnight and midnight into noon.
--
-- The zone is named rather than left to the session: these are Seoul
-- wall-clock readings, and a load run from a session on UTC would
-- otherwise shift every created_at by nine hours -- silently, and only
-- visibly years later when somebody asks when a project was registered.
CREATE OR REPLACE FUNCTION lktms_stg.lk_ts(v text) RETURNS timestamptz
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $fn$
  SELECT CASE
           WHEN NOT lktms_stg.lk_ymd_ok(d) THEN NULL
           -- a bare date, no time part
           WHEN ap = '' THEN
             make_timestamptz(split_part(d, '-', 1)::int,
                              split_part(d, '-', 2)::int,
                              split_part(d, '-', 3)::int, 0, 0, 0, 'Asia/Seoul')
           WHEN ap IN ('AM', 'PM')
            AND hh ~ '^\d{1,2}$' AND mi ~ '^\d{1,2}$' AND ss ~ '^\d{1,2}$'
            AND hh::int BETWEEN 1 AND 12
            AND mi::int < 60 AND ss::int < 60 THEN
             make_timestamptz(split_part(d, '-', 1)::int,
                              split_part(d, '-', 2)::int,
                              split_part(d, '-', 3)::int,
                              (hh::int % 12) + CASE WHEN ap = 'PM' THEN 12 ELSE 0 END,
                              mi::int, ss::numeric, 'Asia/Seoul')
         END
    FROM (
      SELECT lktms_stg.lk_dnorm(split_part(t.s, ' ', 1))            AS d,
             split_part(t.s, ' ', 2)                                AS ap,
             split_part(split_part(t.s, ' ', 3), ':', 1)            AS hh,
             split_part(split_part(t.s, ' ', 3), ':', 2)            AS mi,
             split_part(split_part(t.s, ' ', 3), ':', 3)            AS ss
        FROM (SELECT replace(replace(lktms_stg.lk_ascii(v), '오전', 'AM'), '오후', 'PM') AS s) t
    ) p;
$fn$;

-- The CAT analysis vectors: '0$$47$$9$$26$$21$$0$$212'.
--
-- Seven elements, always, in the order the console's CAT table uses --
-- 반복 / 100% / 95% / 85% / 75% / 50% / 일치없음 (catMath.ts CAT_BANDS).
-- Anything that is not seven elements is rejected whole rather than
-- padded: the seven slots mean what they mean BY POSITION, so a
-- six-element vector loaded as-is would price the 50% band at the
-- no-match rate.
--
-- Elements are converted with lk_num, so '', '.5', '5,369' and 'NaN'
-- become NULL in place without discarding the other six.
CREATE OR REPLACE FUNCTION lktms_stg.lk_vec(v text) RETURNS numeric[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $fn$
  SELECT CASE WHEN array_length(parts, 1) = 7
              THEN (SELECT array_agg(lktms_stg.lk_num(e) ORDER BY i)
                      FROM unnest(parts) WITH ORDINALITY AS u(e, i))
         END
    FROM (SELECT string_to_array(nullif(nullif(btrim(coalesce(v, '')), ''), 'NULL'), '$$') AS parts) t;
$fn$;

-- An IPv4 literal, or nothing. Every one of the 397,027 rows carries a
-- well-formed address today; the gate is here so that the one that does
-- not, some day, lands as NULL instead of aborting the load.
CREATE OR REPLACE FUNCTION lktms_stg.lk_ip(v text) RETURNS inet
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $fn$
  SELECT CASE WHEN btrim(coalesce(v, '')) ~
                   '^(25[0-5]|2[0-4]\d|1\d\d|\d\d?)(\.(25[0-5]|2[0-4]\d|1\d\d|\d\d?)){3}$'
              THEN btrim(coalesce(v, ''))::inet END;
$fn$;

COMMIT;


-- =====================================================================
-- 3. Load the CSVs
-- =====================================================================
-- \copy is a psql CLIENT command: it reads the file from the machine
-- running psql, which is why these cannot go through the Supabase SQL
-- editor.
--
-- ## Where the dump is
--
-- `:csvdir`, which defaults to `etl` -- so running from the repository
-- root works with the files as they sit in the repo:
--
--     psql "$DSN" -f etl/etl_lktms_01_staging.sql
--
-- On migration day the dump will be a fresh export that does not belong
-- in the repository. Point at it instead of copying it in:
--
--     psql "$DSN" -v csvdir=/mnt/lktms-2027-01-05 -f etl/etl_lktms_01_staging.sql
--
-- A directory that does not exist fails on the \cd below, before the
-- schema is touched, naming the directory. The point of the variable is
-- that an edited path literal is a diff somebody has to remember to
-- revert, and a forgotten one loads the wrong dump without a word.
--
-- The column list is mandatory. Without it \copy would try to fill
-- stg_id from the first CSV field.
--
-- FORCE_NOT_NULL is not used and must not be added: it is the DEFAULT
-- behaviour for an unquoted empty field to arrive as NULL, and the
-- converters above already treat NULL and '' the same way.
-- =====================================================================

-- \cd, not a variable in the \copy path. `\copy` does NOT substitute
-- psql variables -- it has its own argument parser, and `FROM :'csv_main'`
-- is read as a literal filename, failing with
--
--     psql:etl_lktms_01_staging.sql:489: error: :: No such file or directory
--
-- which names neither the variable nor the path and sends you looking at
-- the CSV. `\cd` does substitute, so the directory moves and the \copy
-- filenames stay literal.
--
-- `\if :{?csvdir}` is true only when -v csvdir=... was passed. The
-- default is `etl`, relative, so psql run from the repository root finds
-- the files where they sit in the repo. A wrong directory fails here, on
-- the \cd, before the schema is touched.
\if :{?csvdir}
  \cd :csvdir
\else
  \cd etl
\endif
\echo '--- loading CSVs from the directory above ---'

-- ## The file NAMES are variables too
--
-- The three project dumps this file first shipped with
-- (legacy_project_table.csv, prjtb_job_legacy.csv, prjtb_po_legacy.csv)
-- no longer exist. The 2026-12-30 export carries the legacy table name
-- and an export date instead, and the next export will carry a different
-- date -- so the names are variables with the current export as default:
--
--     psql "$DSN" -v csvdir=/mnt/lktms-2027-01-05 \
--                 -v csv_prj=PRJTB_MAIN_~20270105.csv \
--                 -v csv_job=PRJTB_JOB_~20270105.csv \
--                 -v csv_po=PRJTB_PO_~20270105.csv \
--                 -f etl/etl_lktms_01_staging.sql
--
-- ## Why each \copy is built with \set and run as :cmd_xxx
--
-- Because `\copy ... FROM :'csv_prj'` DOES NOT WORK. \copy has its own
-- argument parser and performs no variable substitution, so it takes the
-- colon literally and fails with
--
--     psql:etl_lktms_01_staging.sql:NNN: error: :: No such file or directory
--
-- naming neither the variable nor the path. Verified, twice -- it is the
-- reason the directory is handled with \cd rather than in the path.
--
-- psql DOES expand a variable that starts a line, before deciding what
-- the line is. So each command below is assembled into a variable (where
-- :'csv_xxx' is substituted normally, because \set is not \copy) and then
-- run by naming it. Two quoting rules apply inside the \set strings:
--
--   * `\\copy` -- \set turns a doubled backslash into one, so the
--     variable holds `\copy` and the line runs as a copy command.
--   * `''UTF8''` -- a single quote inside a single-quoted \set string is
--     written twice.
--
-- The column list is mandatory: without it \copy would try to fill
-- stg_id from the first CSV field.
--
-- FORCE_NOT_NULL is not used and must not be added: an unquoted empty
-- field arriving as NULL is the DEFAULT behaviour, and the converters
-- above already treat NULL and '' the same way.
\if :{?csv_cus}
\else
  \set csv_cus 'CUSTB_MAIN.csv'
\endif
\if :{?csv_cusmgr}
\else
  \set csv_cusmgr 'CUSTB_MGR.csv'
\endif
\if :{?csv_tran}
\else
  \set csv_tran 'TRANTB_MAIN.csv'
\endif
\if :{?csv_tranlang}
\else
  \set csv_tranlang 'TRANTB_LANG.csv'
\endif
\if :{?csv_prj}
\else
  \set csv_prj 'PRJTB_MAIN.csv'
\endif
\if :{?csv_job}
\else
  \set csv_job 'PRJTB_JOB.csv'
\endif
\if :{?csv_po}
\else
  \set csv_po 'PRJTB_PO.csv'
\endif

-- The masters go first. The \copy itself does not care -- staging has no
-- foreign keys -- but stage 2 does: customer and translator must hold
-- their rows before project and purchase_order can resolve a link to
-- them. Keeping both files in the same order is what makes that easy to
-- see.
\echo '--- customer / contact / translator / rate ---'

\set cmd_cus '\\copy lktms_stg.custb_main (cus_code, cus_name, cus_email, cus_phone, cus_zip, cus_addr, cus_nation, cus_coin, cus_upro, cus_mincost, cus_field, state, reg_dt, upd_dt, reg_id, ip, del_yn) FROM ' :'csv_cus' ' WITH (FORMAT csv, ENCODING ''UTF8'')'
:cmd_cus

\set cmd_cusmgr '\\copy lktms_stg.custb_mgr (cus_code, cus_mgr_seq, cus_mgr_name, cus_mgr_ori, cus_mgr_posi, cus_mgr_hphone, cus_mgr_phone, cus_mgr_email, cus_mgr_lang, state, reg_dt, upd_dt, reg_id, ip) FROM ' :'csv_cusmgr' ' WITH (FORMAT csv, ENCODING ''UTF8'')'
:cmd_cusmgr

\set cmd_tran '\\copy lktms_stg.trantb_main (tran_code, tran_name, tran_phone, tran_email, tran_dup, tran_msg, tran_work_con, tran_cat_use, tran_calc, tran_cat_0, tran_cat_1, tran_cat_2, tran_cat_3, tran_cat_4, tran_cat_5, tran_cat_6, tran_upro, tran_field, tran_unfield, tran_coin, tran_give, tran_ictax, tran_bank, tran_acc, tran_paypal, tran_file_1, tran_file_2, tran_file_3, tran_file_4, tran_file_5, tran_reg_dt, state, reg_dt, upd_dt, reg_id, ip, del_yn) FROM ' :'csv_tran' ' WITH (FORMAT csv, ENCODING ''UTF8'')'
:cmd_tran

\set cmd_tranlang '\\copy lktms_stg.trantb_lang (tran_code, tran_la_seq, work_code, tran_la_slang, tran_la_elang, tran_la_unit, tran_la_coin, tran_la_cost, state, reg_dt, upd_dt, reg_id, ip) FROM ' :'csv_tranlang' ' WITH (FORMAT csv, ENCODING ''UTF8'')'
:cmd_tranlang

\echo '--- project / job / purchase order ---'

\set cmd_prj '\\copy lktms_stg.prjtb_main (prj_code, corp_code, coin_code, prj_name, prj_mgr, prj_mgr_name, prj_pm, prj_pm_name, cus_code, cus_code_name, cus_mgr, cus_mgr_name, prj_field2, prj_field, prj_state, prj_invoice_state, prj_money_state, inv_code, inv_dt, prj_sday, prj_sday_time, prj_eday, prj_eday_time, prj_content, reg_dt, upd_dt, reg_id, ip, del_yn) FROM ' :'csv_prj' ' WITH (FORMAT csv, ENCODING ''UTF8'')'
:cmd_prj

\set cmd_job '\\copy lktms_stg.prjtb_job (prj_code, job_code, job_name, work_code, job_pm, job_pm_name, job_slang, job_elang, job_volume, unit_code, job_price_sel, job_price, job_price_dis, coin_code, coin_rate, job_price_sum, job_price_ksum, job_sday, job_sday_time, job_eday, job_eday_time, job_memo, job_state, reg_dt, upd_dt, reg_id, ip, del_yn) FROM ' :'csv_job' ' WITH (FORMAT csv, ENCODING ''UTF8'')'
:cmd_job

\set cmd_po '\\copy lktms_stg.prjtb_po (prj_code, job_code, po_code, po_name, po_work_code, po_cat_use, po_cat_word, po_cat_mid, po_cat_stotal, po_pm, po_pm_name, po_tran, po_tran_name, po_slang, po_elang, po_volume, po_unit_code, po_price_sel, po_price, po_coin_code, po_coin_rate, po_price_sum, po_price_ksum, po_tax, po_tax_price, po_tax_sum, po_sday, po_sday_time, po_eday, po_eday_time, po_lang, po_content, po_state, po_invoice_state, po_money_state, po_money_day, po_money_price, po_money_gubun, inv_code, inv_dt, reg_dt, upd_dt, reg_id, ip, del_yn, po_state_dt) FROM ' :'csv_po' ' WITH (FORMAT csv, ENCODING ''UTF8'')'
:cmd_po

-- The BOM. All SEVEN files begin with EF BB BF, so the first field of
-- the first row arrives as '<BOM>PRJ_029267' and would miss every join.
-- Stripped here rather than in the \copy, because PostgreSQL has no
-- option to skip it.
--
-- One statement per file, always against the FIRST staged column, which
-- is the only one the BOM can reach.
UPDATE lktms_stg.custb_main  SET cus_code  = ltrim(cus_code,  E'﻿') WHERE cus_code  LIKE E'﻿%';
UPDATE lktms_stg.custb_mgr   SET cus_code  = ltrim(cus_code,  E'﻿') WHERE cus_code  LIKE E'﻿%';
UPDATE lktms_stg.trantb_main SET tran_code = ltrim(tran_code, E'﻿') WHERE tran_code LIKE E'﻿%';
UPDATE lktms_stg.trantb_lang SET tran_code = ltrim(tran_code, E'﻿') WHERE tran_code LIKE E'﻿%';
UPDATE lktms_stg.prjtb_main  SET prj_code  = ltrim(prj_code,  E'﻿') WHERE prj_code  LIKE E'﻿%';
UPDATE lktms_stg.prjtb_job   SET prj_code  = ltrim(prj_code,  E'﻿') WHERE prj_code  LIKE E'﻿%';
UPDATE lktms_stg.prjtb_po    SET prj_code  = ltrim(prj_code,  E'﻿') WHERE prj_code  LIKE E'﻿%';

ANALYZE lktms_stg.custb_main;
ANALYZE lktms_stg.custb_mgr;
ANALYZE lktms_stg.trantb_main;
ANALYZE lktms_stg.trantb_lang;
ANALYZE lktms_stg.prjtb_main;
ANALYZE lktms_stg.prjtb_job;
ANALYZE lktms_stg.prjtb_po;

-- The joins stage 2 makes. custb_mgr and trantb_lang are each joined to
-- their parent by the legacy parent code, and the project tables by the
-- codes stage 2 resolves parents through.
CREATE INDEX ix_stg_cusmgr_cus   ON lktms_stg.custb_mgr   (cus_code);
CREATE INDEX ix_stg_tranlang_tran ON lktms_stg.trantb_lang (tran_code);
CREATE INDEX ix_stg_job_prj   ON lktms_stg.prjtb_job (prj_code);
CREATE INDEX ix_stg_job_code  ON lktms_stg.prjtb_job (job_code);
CREATE INDEX ix_stg_po_job    ON lktms_stg.prjtb_po  (job_code);
CREATE INDEX ix_stg_po_code   ON lktms_stg.prjtb_po  (po_code);

-- ---------------------------------------------------------------------
-- 4. The dump is shaped the way this file assumes
-- ---------------------------------------------------------------------
-- These files carry NO header row -- the first line is data, which is why
-- the \copy above has no HEADER option and why the BOM lands on a real
-- project code. On migration day the dump is re-exported by hand, and an
-- export tool that includes column names this time would load one extra
-- row per table whose prj_code is the literal 'PRJ_CODE'. Nothing would
-- fail: stage 2 would create a project called PRJ_CODE, its reject log
-- would stay clean, and the only trace would be one row in the project
-- list that nobody can open.
--
-- Checked by looking for the column name in the column, which is the one
-- thing a header row is guaranteed to contain. Cheap, and it also catches
-- a dump exported with the columns in a different order, because then the
-- header lands in whichever column now comes first.
-- ---------------------------------------------------------------------
DO $$
DECLARE found text[] := '{}';
BEGIN
  IF EXISTS (SELECT 1 FROM lktms_stg.prjtb_main WHERE upper(btrim(prj_code)) = 'PRJ_CODE') THEN
    found := array_append(found, 'prjtb_main');
  END IF;
  IF EXISTS (SELECT 1 FROM lktms_stg.prjtb_job WHERE upper(btrim(job_code)) = 'JOB_CODE'
                                                  OR upper(btrim(prj_code)) = 'PRJ_CODE') THEN
    found := array_append(found, 'prjtb_job');
  END IF;
  IF EXISTS (SELECT 1 FROM lktms_stg.prjtb_po WHERE upper(btrim(po_code)) = 'PO_CODE'
                                                 OR upper(btrim(prj_code)) = 'PRJ_CODE') THEN
    found := array_append(found, 'prjtb_po');
  END IF;
  IF EXISTS (SELECT 1 FROM lktms_stg.custb_main WHERE upper(btrim(cus_code)) = 'CUS_CODE') THEN
    found := array_append(found, 'custb_main');
  END IF;
  IF EXISTS (SELECT 1 FROM lktms_stg.custb_mgr WHERE upper(btrim(cus_code)) = 'CUS_CODE'
                                                  OR upper(btrim(cus_mgr_seq)) = 'CUS_MGR_SEQ') THEN
    found := array_append(found, 'custb_mgr');
  END IF;
  IF EXISTS (SELECT 1 FROM lktms_stg.trantb_main WHERE upper(btrim(tran_code)) = 'TRAN_CODE') THEN
    found := array_append(found, 'trantb_main');
  END IF;
  IF EXISTS (SELECT 1 FROM lktms_stg.trantb_lang WHERE upper(btrim(tran_code)) = 'TRAN_CODE'
                                                    OR upper(btrim(tran_la_seq)) = 'TRAN_LA_SEQ') THEN
    found := array_append(found, 'trantb_lang');
  END IF;

  IF array_length(found, 1) > 0 THEN
    RAISE EXCEPTION 'a header row was loaded as data into: %. These dumps must be exported WITHOUT column names -- the \copy in this file has no HEADER option because the first line of every export so far is a real row. Re-export without headers, or delete the header rows from the CSVs, then re-run this file.', array_to_string(found, ', ');
  END IF;
  RAISE NOTICE 'shape check: no header row in any of the seven dumps';
END $$;

-- What landed. Compare these against the row counts the export itself
-- reported -- that is the only check that the files are complete, and it
-- is the reason no expected figures are written here: the 2026-12-21
-- export held 52,128 / 113,040 / 231,859 and the 2026-12-30 one holds
-- fewer, so a hardcoded number here would have started reading as a
-- failure the first time the dump was refreshed.
--
-- Stage 3 reconciles these counts against what actually loaded.
SELECT 'custb_main'  AS "staging table", count(*) AS rows FROM lktms_stg.custb_main
UNION ALL SELECT 'custb_mgr',   count(*) FROM lktms_stg.custb_mgr
UNION ALL SELECT 'trantb_main', count(*) FROM lktms_stg.trantb_main
UNION ALL SELECT 'trantb_lang', count(*) FROM lktms_stg.trantb_lang
UNION ALL SELECT 'prjtb_main',  count(*) FROM lktms_stg.prjtb_main
UNION ALL SELECT 'prjtb_job',   count(*) FROM lktms_stg.prjtb_job
UNION ALL SELECT 'prjtb_po',    count(*) FROM lktms_stg.prjtb_po;
