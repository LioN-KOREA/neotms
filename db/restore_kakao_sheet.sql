-- SPDX-License-Identifier: MIT
--
-- RESTORE: the PM shared sheet "카카오" onto another database (test -> production).
--
-- Run on the TARGET (production) database, from the directory holding the three CSVs that
-- db/backup_kakao_sheet.sql produced:
--
--     psql "$TARGET_URL" -v ON_ERROR_STOP=1 -f db/restore_kakao_sheet.sql
--
-- One transaction. It renumbers people before writing anything, and it REFUSES THE WHOLE RESTORE
-- if any person the sheet points at has no account on the target - see "the refusal" below. Run it
-- once, read the report, fix what it names, run it again.
--
-- WHAT IT TOUCHES
--   imc_dash_sheet   rows '@KAKAO', '@KAKAO#n', '@KAKAO-HO'   (upsert, by team)
--   imc_dash_history rows team = '@KAKAO'                      (appended, only if absent)
-- Nothing else. The sheet references no project, job, PO or customer row (column G PRCODE is free
-- text, not a key - see the note at the end), so there is nothing else to reconcile.
--
-- SAFE TO RE-RUN. The upsert replaces the three documents; the history insert skips rows already
-- there (same cell, same time, same person).

\set ON_ERROR_STOP on
\pset pager off

BEGIN;

-- ---------------------------------------------------------------------
-- 1. load the files as they are
-- ---------------------------------------------------------------------
CREATE TEMP TABLE in_docs    (team text, data jsonb, updated_at timestamptz, updated_by text);
CREATE TEMP TABLE in_map     (old_staff_id text, mgr_id text, mgr_name text, mgr_email text);
CREATE TEMP TABLE in_history (team text, cell_key text, cell_addr text, old_value text, new_value text, changed_by text, changed_at timestamptz);

\copy in_docs    FROM 'kakao_sheet.csv'    WITH (FORMAT csv, HEADER true)
\copy in_map     FROM 'kakao_staffmap.csv' WITH (FORMAT csv, HEADER true)
\copy in_history FROM 'kakao_history.csv'  WITH (FORMAT csv, HEADER true)

-- ---------------------------------------------------------------------
-- 2. old staff id -> new staff id, by mgr_id
-- ---------------------------------------------------------------------
-- mgr_id is the join because staff.id is per-database (identity) and mgr_id is the natural key.
-- A soft-deleted or deactivated account still counts as present: the sheet records who did the
-- work, and blanking a leaver out of last month's rows would be rewriting history, not fixing it.
CREATE TEMP TABLE id_map AS
SELECT m.old_staff_id,
       m.mgr_id,
       m.mgr_name,
       s.id::text AS new_staff_id,
       s.mgr_name AS target_name
  FROM in_map m
  LEFT JOIN staff s ON s.mgr_id = m.mgr_id;

\echo ''
\echo '== people the sheet points at =='
SELECT old_staff_id, mgr_id, mgr_name AS name_on_source, new_staff_id, target_name AS name_on_target,
       CASE WHEN mgr_id IS NULL      THEN 'DANGLING ON SOURCE - id pointed at no account there either'
            WHEN new_staff_id IS NULL THEN 'MISSING ON TARGET - no staff row with this mgr_id'
            WHEN old_staff_id = new_staff_id THEN 'same number'
            ELSE 'renumbered' END AS verdict
  FROM id_map
 ORDER BY verdict, mgr_id;

-- ---------------------------------------------------------------------
-- the refusal
-- ---------------------------------------------------------------------
-- A person with no account on the target cannot be renumbered, and writing the sheet anyway would
-- leave their test-server id in it - a number that on production belongs to somebody else. That is
-- worse than not restoring: the sheet would look right and hand their language columns to a
-- stranger. So the whole restore stops, with the report above naming who to create first.
--
-- A DANGLING ON SOURCE row is different: the id already pointed at nothing on the test server, so
-- there is no person to carry over. Those are blanked rather than refused (step 3).
DO $$
DECLARE missing int;
BEGIN
  SELECT count(*) INTO missing FROM id_map WHERE mgr_id IS NOT NULL AND new_staff_id IS NULL;
  IF missing > 0 THEN
    RAISE EXCEPTION 'restore refused: % person(s) the 카카오 sheet points at have no account on this database. Create them (or correct their mgr_id), then run this again. See the report above.', missing;
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 3. renumber the people inside the documents
-- ---------------------------------------------------------------------
-- A mapping with no target becomes '' (empty), which is what the screen already writes for "nobody
-- chosen" - kakaoModel.ts stores `?.id ?? ''`. It is not left as a stale number.
CREATE OR REPLACE FUNCTION pg_temp.kakao_remap(sid text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE
           WHEN sid IS NULL OR sid !~ '^[0-9]+$' THEN sid
           ELSE COALESCE((SELECT new_staff_id FROM id_map WHERE old_staff_id = sid), '')
         END
$$;

-- a. '@KAKAO' cells 'h1:_pm_<col>' -> .v
UPDATE in_docs d
   SET data = jsonb_set(
                d.data,
                '{cells}',
                (SELECT COALESCE(jsonb_object_agg(c.key,
                          CASE WHEN c.key LIKE 'h1:\_pm\_%' AND c.value ? 'v'
                               THEN jsonb_set(c.value, '{v}', to_jsonb(pg_temp.kakao_remap(c.value ->> 'v')))
                               ELSE c.value END), '{}'::jsonb)
                   FROM jsonb_each(d.data -> 'cells') c))
 WHERE d.team = '@KAKAO' AND jsonb_typeof(d.data -> 'cells') = 'object';

-- b. '@KAKAO-HO' entries -> .to / .from
UPDATE in_docs d
   SET data = (SELECT COALESCE(jsonb_object_agg(h.key,
                       h.value
                         || jsonb_build_object('to',   pg_temp.kakao_remap(h.value ->> 'to'))
                         || jsonb_build_object('from', pg_temp.kakao_remap(h.value ->> 'from'))), '{}'::jsonb)
                 FROM jsonb_each(d.data) h)
 WHERE d.team = '@KAKAO-HO' AND jsonb_typeof(d.data) = 'object';

-- c. '@KAKAO-HO'.updated_by, the one row where that column holds a staff id
UPDATE in_docs SET updated_by = pg_temp.kakao_remap(updated_by) WHERE team = '@KAKAO-HO';

-- ---------------------------------------------------------------------
-- 4. write
-- ---------------------------------------------------------------------
-- updated_at is carried over, not set to now(): the screen compares it as the document version
-- (KakaoVersionsOps CAST(updated_at AS text)) and shows it as "last saved", so stamping today
-- would tell every PM their colleague had just edited the sheet.
INSERT INTO imc_dash_sheet (team, data, updated_at, updated_by)
SELECT team, data, updated_at, updated_by FROM in_docs
    ON CONFLICT (team) DO UPDATE
       SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by;

-- changed_by is an mgr_id and needs no renumbering. The NOT EXISTS makes a second run a no-op
-- rather than a second copy of every edit.
INSERT INTO imc_dash_history (team, cell_key, cell_addr, old_value, new_value, changed_by, changed_at)
SELECT h.team, h.cell_key, h.cell_addr, h.old_value, h.new_value, h.changed_by, h.changed_at
  FROM in_history h
 WHERE NOT EXISTS (
         SELECT 1 FROM imc_dash_history x
          WHERE x.team = h.team AND x.cell_key = h.cell_key AND x.changed_at = h.changed_at
            AND x.changed_by IS NOT DISTINCT FROM h.changed_by);

-- ---------------------------------------------------------------------
-- 5. what landed
-- ---------------------------------------------------------------------
\echo ''
\echo '== restored =='
SELECT team,
       pg_size_pretty(pg_column_size(data)::bigint) AS size,
       to_char(updated_at AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI') AS updated_at,
       updated_by
  FROM imc_dash_sheet
 WHERE team = '@KAKAO' OR team LIKE '@KAKAO#%' OR team = '@KAKAO-HO'
 ORDER BY team;

-- Every staff id now in the sheet must resolve on THIS database. Nonzero is a bug in this script,
-- not a data problem - do not commit.
\echo ''
\echo '== left pointing at nobody (must be 0) =='
WITH refs AS (
  SELECT c.value ->> 'v' AS sid FROM imc_dash_sheet d, jsonb_each(d.data -> 'cells') c
   WHERE d.team = '@KAKAO' AND c.key LIKE 'h1:\_pm\_%'
  UNION ALL
  SELECT h.value ->> 'to'   FROM imc_dash_sheet d, jsonb_each(d.data) h WHERE d.team = '@KAKAO-HO'
  UNION ALL
  SELECT h.value ->> 'from' FROM imc_dash_sheet d, jsonb_each(d.data) h WHERE d.team = '@KAKAO-HO'
)
SELECT count(*) AS unresolved
  FROM refs r
 WHERE r.sid ~ '^[0-9]+$' AND NOT EXISTS (SELECT 1 FROM staff s WHERE s.id = r.sid::bigint);

-- PRCODE (column G) is deliberately NOT checked against project. It is free text the PM types, no
-- key and no constraint, and the sheet works whether or not the code exists. What it means for a
-- test-server code is in the report, not in this script.
\echo ''
\echo '== PRCODE values with no matching project here (informational) =='
WITH cells AS (
  SELECT c.value ->> 'v' AS code
    FROM imc_dash_sheet d, jsonb_each(d.data -> 'cells') c
   WHERE d.team LIKE '@KAKAO#%' AND c.key ~ '^d[0-9]+:G$'
)
SELECT code, count(*) AS rows
  FROM cells
 WHERE COALESCE(btrim(code), '') <> ''
   AND NOT EXISTS (SELECT 1 FROM project p WHERE p.prj_code = btrim(cells.code))
 GROUP BY code
 ORDER BY 2 DESC, 1
 LIMIT 50;

COMMIT;
