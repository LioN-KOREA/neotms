-- =====================================================================
-- db/repair_project_field_domains.sql   (팀장님 2026-12-23)
-- =====================================================================
-- NOT PART OF THE INSTALL. A one-off for a database that was loaded by
-- etl/etl_lktms_02_transform.sql BEFORE the 분야 mapping was corrected.
-- A database loaded with the current ETL does not need this and will
-- find nothing to do.
--
-- ## What went wrong
--
-- The two 분야 columns cross over between the schemas, and the legacy
-- names say the opposite of what they mean:
--
--   PRJTB_MAIN.PRJ_FIELD2 = 대분류, the COARSE list -> project.prj_field
--   PRJTB_MAIN.PRJ_FIELD  = the DETAILED subject    -> project.prj_field2
--
-- The ETL copied them column for column, so every project got each value
-- in the column that resolves against the OTHER domain. Nothing failed:
-- the foreign key is to sys_code(code) and does not name a domain, so
-- both values are legal rows. The symptom was only on screen -- 분야 and
-- 세부 분야 printed FIELD_000004 and FIELD2_000005 instead of a name,
-- because useCodeNames() matches on code_parent and falls back to the
-- code itself when it finds nothing.
--
-- 대분류 also changes prefix: PRJCAT now carries that list row for row,
-- so FIELD2_0000NN becomes PRJCAT_0000NN with the suffix untouched.
--
-- ## Why this does not need the staging tables
--
-- Both correct values are already in the row, just in the wrong columns,
-- so the repair is a swap. That matters because lktms_stg may well have
-- been dropped by the time anybody runs this.
--
-- ## Order
--
-- db/repair_prjcat_relist.sql FIRST. Section 0 refuses to run without it.
--
-- ## Running it twice
--
-- Safe, and the guard is the point rather than a nicety. After the swap
-- prj_field holds PRJCAT_* and prj_field2 holds FIELD_*; a second
-- unguarded run would move the corrected FIELD_* BACK into prj_field and
-- leave the prefix rewrite with nothing to match, quietly undoing the
-- fix. So the WHERE clause selects only rows still in the broken shape -
-- a 분야 that looks like a detailed code, or a 세부 분야 that looks like
-- a 대분류 one. A project created in NEOTMS since the load is already in
-- the correct shape and is not touched.
-- =====================================================================

BEGIN;

SET LOCAL statement_timeout = 0;

-- ---------------------------------------------------------------------
-- 0. PRJCAT must already carry the service-line list
-- ---------------------------------------------------------------------
-- db/repair_prjcat_relist.sql has to have run. Checked by NAME and not by
-- existence, because the rows exist either way: a database seeded before
-- 2026-12-23 has PRJCAT_000001 = 기술·공학, and mapping legacy 광고
-- (FIELD2_000001) onto it would file every advertising project under an
-- invented subject bucket -- committing 52,128 rows of wrong answer with
-- no error at any point, since the FK is satisfied.
-- ---------------------------------------------------------------------
DO $$
DECLARE wrong text;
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
    RAISE EXCEPTION 'PRJCAT does not carry the service-line list yet (%). Run db/repair_prjcat_relist.sql first -- re-running db/002 will NOT fix it, its INSERT is ON CONFLICT DO NOTHING.', wrong;
  END IF;
  RAISE NOTICE 'PRJCAT carries the service-line list; safe to map 대분류 onto it';
END $$;

-- ---------------------------------------------------------------------
-- 1. Every 대분류 present has a PRJCAT row to become
-- ---------------------------------------------------------------------
-- Checked before the UPDATE rather than discovered during it: the column
-- is a restricting FK, so a missing PRJCAT row aborts the statement with
-- `project_prj_field_fkey`, which names the constraint and not the code.
-- ---------------------------------------------------------------------
DO $$
DECLARE missing text;
BEGIN
  SELECT string_agg(DISTINCT t.want, ', ' ORDER BY t.want) INTO missing
    FROM (SELECT regexp_replace(prj_field2, '^FIELD2_', 'PRJCAT_') AS want
            FROM project
           WHERE prj_field2 ~ '^FIELD2_') t
   WHERE NOT EXISTS (SELECT 1 FROM sys_code c WHERE c.code = t.want AND c.code_parent = 'PRJCAT');

  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'no PRJCAT row for: % -- db/002 seeds PRJCAT_000001..10; seed the missing row before repairing', missing;
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 2. The swap
-- ---------------------------------------------------------------------
-- One statement, because the two assignments read the row as it was:
-- SET in SQL is simultaneous, so prj_field2 on the right is still the old
-- value when prj_field on the left is computed. Two UPDATEs would need a
-- temporary column.
--
-- updated_at is deliberately NOT touched. It is what the console shows as
-- 수정일 and what the handover screens compare; a data repair is not an
-- edit anybody made to the project, and moving 52,128 rows to today would
-- erase the real modification history to fix a label.
-- ---------------------------------------------------------------------
UPDATE project
   SET prj_field  = regexp_replace(prj_field2, '^FIELD2_', 'PRJCAT_'),
       prj_field2 = prj_field
 WHERE prj_field  ~ '^(FIELD_|j1_)'
    OR prj_field2 ~ '^FIELD2_';

-- ---------------------------------------------------------------------
-- 3. What the repair left behind
-- ---------------------------------------------------------------------
DO $$
DECLARE
  bad_field  bigint;
  bad_field2 bigint;
  ok_field   bigint;
  ok_field2  bigint;
BEGIN
  SELECT count(*) INTO bad_field  FROM project WHERE prj_field  ~ '^(FIELD_|FIELD2_|j1_)';
  SELECT count(*) INTO bad_field2 FROM project WHERE prj_field2 ~ '^(FIELD2_|PRJCAT_)';
  SELECT count(*) INTO ok_field   FROM project WHERE prj_field  ~ '^PRJCAT_';
  SELECT count(*) INTO ok_field2  FROM project WHERE prj_field2 ~ '^(FIELD_|j1_)';

  RAISE NOTICE '분야      (prj_field) : % row(s) now hold a PRJCAT code', ok_field;
  RAISE NOTICE '세부 분야 (prj_field2): % row(s) now hold a FIELD code',  ok_field2;

  IF bad_field > 0 OR bad_field2 > 0 THEN
    RAISE WARNING 'still crossed: % row(s) with a non-PRJCAT 분야, % row(s) with a non-FIELD 세부 분야. Inspect before accepting:', bad_field, bad_field2;
    RAISE WARNING '  SELECT prj_code, prj_field, prj_field2 FROM project WHERE prj_field ~ ''^(FIELD_|FIELD2_|j1_)'' OR prj_field2 ~ ''^(FIELD2_|PRJCAT_)'' LIMIT 50;';
  ELSE
    RAISE NOTICE 'no project is left holding a code from the other domain';
  END IF;
END $$;

-- Both columns resolved to names, which is what the screen does. Expect
-- no NULL name on a non-NULL code; a NULL here is a code with no row.
SELECT p.prj_field,
       (SELECT c.code_name FROM sys_code c WHERE c.code = p.prj_field  AND c.code_parent = 'PRJCAT') AS 분야,
       p.prj_field2,
       (SELECT c.code_name FROM sys_code c WHERE c.code = p.prj_field2 AND c.code_parent = 'FIELD')  AS 세부분야,
       count(*) AS rows
  FROM project p
 WHERE p.prj_field IS NOT NULL OR p.prj_field2 IS NOT NULL
 GROUP BY 1, 2, 3, 4
 ORDER BY count(*) DESC
 LIMIT 40;

COMMIT;
