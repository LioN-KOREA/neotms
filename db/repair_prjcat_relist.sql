-- =====================================================================
-- db/repair_prjcat_relist.sql   (팀장님 2026-12-23)
-- =====================================================================
-- Re-points the ten PRJCAT rows at the list LKTMS actually used.
--
-- PRJCAT (프로젝트 분야, the 대분류) was seeded with invented subject
-- buckets -- 기술·공학 / 의학·생명 / 법률·행정 / 금융·경영 / 문화·미디어 /
-- 학술·교육 -- on the assumption that the coarse list was a grouping of
-- the detailed 분야 values. It is not. Legacy's 대분류 is the SERVICE
-- LINE: 광고 / 입찰 / 번역 / 통역 / L10N / IMC / MICE / 여행 / 파견, and
-- PRJTB_MAIN.PRJ_FIELD2 holds exactly those nine. db/002 now seeds that
-- list, row for row, so FIELD2_0000NN migrates to PRJCAT_0000NN.
--
-- ## Why this file has to exist, rather than just the edit to db/002
--
-- db/002's INSERT is ON CONFLICT (code) DO NOTHING. On a database that
-- was already built, every PRJCAT_0000NN row is already there, so the
-- re-seed changes NOTHING and the database keeps the invented names
-- while the files claim the new ones. A fresh install and an existing
-- one would then disagree about what PRJCAT_000006 means, which is the
-- kind of difference that shows up as "it works on dev".
--
-- ## Every code changes meaning
--
--   code            was              becomes
--   PRJCAT_000001   기술·공학        광고
--   PRJCAT_000002   의학·생명        입찰
--   PRJCAT_000003   법률·행정        번역
--   PRJCAT_000004   금융·경영        통역
--   PRJCAT_000005   문화·미디어      L10N
--   PRJCAT_000006   학술·교육        IMC
--   PRJCAT_000007   일반             MICE
--   PRJCAT_000008   IMC              여행
--   PRJCAT_000009   MICE             파견
--   PRJCAT_000010   L10N             일반
--
-- IMC and MICE MOVE. That is the one to be careful about, because the
-- IMC and MICE screens do not look up a code - they look up a NAME:
--
--     p.prj_field IN (SELECT c.code FROM sys_code c
--                      WHERE c.code_parent = 'PRJCAT' AND c.code_name = 'IMC')
--
-- (NeotmsImcSheet.ts, NeotmsImcDashboard.ts, NeotmsMiceDashboard.ts,
-- NeotmsBadges.ts, and kindOfField/isImcProject on the console side.)
-- So after this file runs, a project still carrying PRJCAT_000008
-- because somebody chose IMC under the old list reads as 여행 and
-- silently leaves the IMC sheet. Section 1 counts those rows and names
-- them before anything is written.
--
-- ## Why now is the cheap moment
--
-- Because of the 분야 bug this file's sibling repairs: the LKTMS load put
-- FIELD_* into project.prj_field, so the 52,128 migrated projects do not
-- reference a PRJCAT row at all. Only hand-created projects can, and
-- there are few. Renaming the list costs almost nothing today and gets
-- more expensive with every project registered.
--
-- ## Order
--
--   1. db/repair_prjcat_relist.sql           <- this file
--   2. db/repair_project_field_domains.sql
--
-- The repair refuses to run until PRJCAT carries the new list, because
-- mapping FIELD2_000001 onto a row that still says 기술·공학 would put
-- every 광고 project under a subject bucket that no longer exists.
--
-- db/006_prjcat_l10n.sql is obsolete after this: it existed to add a
-- PRJCAT row named L10N, which PRJCAT_000005 now is. It stays in the
-- chain because it is ON CONFLICT DO NOTHING and therefore harmless, and
-- removing an applied file from an install chain is its own hazard.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1. What is pointing at these rows right now
-- ---------------------------------------------------------------------
DO $$
DECLARE r record; n bigint := 0;
BEGIN
  FOR r IN
    SELECT p.prj_field AS code, c.code_name AS old_name, count(*) AS rows
      FROM project p
      JOIN sys_code c ON c.code = p.prj_field AND c.code_parent = 'PRJCAT'
     GROUP BY 1, 2
     ORDER BY count(*) DESC
  LOOP
    n := n + r.rows;
    RAISE WARNING 'project.prj_field = % (%) on % row(s) -- its MEANING changes below', r.code, r.old_name, r.rows;
  END LOOP;

  IF n = 0 THEN
    RAISE NOTICE 'no project references a PRJCAT row; the re-list costs nothing';
  ELSE
    RAISE WARNING '% project row(s) reference a PRJCAT code whose name is about to change. They keep the CODE and get the NEW name. Check them against the table in this file''s header, and in particular anything that was IMC (PRJCAT_000008) or MICE (PRJCAT_000009):', n;
    RAISE WARNING '  SELECT prj_code, prj_name, prj_field FROM project WHERE prj_field IN (''PRJCAT_000008'', ''PRJCAT_000009'');';
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 2. The list
-- ---------------------------------------------------------------------
-- UPDATE ... FROM a VALUES list rather than ten statements, so the file
-- and db/002 can be diffed against each other by eye. Idempotent: running
-- it again writes the same names.
--
-- `active` is not touched. A row somebody deactivated on the 코드관리
-- screen stays deactivated; this file is about what the codes MEAN, not
-- about which are offered.
-- ---------------------------------------------------------------------
UPDATE sys_code c
   SET code_name     = v.code_name,
       code_eng_name = v.code_eng_name,
       ord_no        = v.ord_no
  FROM (VALUES
          ('PRJCAT_000001', '광고', 'Advertisement',       1),
          ('PRJCAT_000002', '입찰', 'Bidding',             2),
          ('PRJCAT_000003', '번역', 'Translation',         3),
          ('PRJCAT_000004', '통역', 'Interpretation',      4),
          ('PRJCAT_000005', 'L10N', 'Localization <L10N>', 5),
          ('PRJCAT_000006', 'IMC' , 'IMC',                 6),
          ('PRJCAT_000007', 'MICE', 'MICE',                7),
          ('PRJCAT_000008', '여행', 'Travel',              8),
          ('PRJCAT_000009', '파견', 'Outsourcing',         9),
          ('PRJCAT_000010', '일반', 'General',            10)
       ) AS v(code, code_name, code_eng_name, ord_no)
 WHERE c.code = v.code
   AND c.code_parent = 'PRJCAT'
   AND (c.code_name     IS DISTINCT FROM v.code_name
     OR c.code_eng_name IS DISTINCT FROM v.code_eng_name
     OR c.ord_no        IS DISTINCT FROM v.ord_no);

-- Any PRJCAT row db/002 never seeded, for a database that was built from
-- an older chain. INSERT after the UPDATE so the names above win.
INSERT INTO sys_code (code, code_name, code_eng_name, code_parent, ord_no, active)
VALUES
  ('PRJCAT_000001', '광고', 'Advertisement',       'PRJCAT',  1, true),
  ('PRJCAT_000002', '입찰', 'Bidding',             'PRJCAT',  2, true),
  ('PRJCAT_000003', '번역', 'Translation',         'PRJCAT',  3, true),
  ('PRJCAT_000004', '통역', 'Interpretation',      'PRJCAT',  4, true),
  ('PRJCAT_000005', 'L10N', 'Localization <L10N>', 'PRJCAT',  5, true),
  ('PRJCAT_000006', 'IMC' , 'IMC',                 'PRJCAT',  6, true),
  ('PRJCAT_000007', 'MICE', 'MICE',                'PRJCAT',  7, true),
  ('PRJCAT_000008', '여행', 'Travel',              'PRJCAT',  8, true),
  ('PRJCAT_000009', '파견', 'Outsourcing',         'PRJCAT',  9, true),
  ('PRJCAT_000010', '일반', 'General',             'PRJCAT', 10, true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------
-- 3. The screens that look PRJCAT up by name must each find exactly one
-- ---------------------------------------------------------------------
-- Not a formality. The IMC sheet's `code_name = 'IMC'` subquery feeds an
-- IN (...), so two rows named IMC would not error -- it would match both,
-- and the sheet would quietly show projects from a category nobody meant.
-- ---------------------------------------------------------------------
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT code_name, count(*) AS n
             FROM sys_code WHERE code_parent = 'PRJCAT'
            GROUP BY code_name HAVING count(*) > 1
  LOOP
    RAISE EXCEPTION 'PRJCAT has % rows named % -- the IMC/MICE/L10N screens match by name and would take both', r.n, r.code_name;
  END LOOP;

  FOR r IN SELECT unnest(ARRAY['IMC', 'MICE', 'L10N']) AS want
  LOOP
    IF NOT EXISTS (SELECT 1 FROM sys_code WHERE code_parent = 'PRJCAT' AND code_name = r.want) THEN
      RAISE EXCEPTION 'PRJCAT has no row named % -- that screen would match no project and say so by showing an empty sheet', r.want;
    END IF;
  END LOOP;

  RAISE NOTICE 'PRJCAT: one row each for IMC, MICE and L10N';
END $$;

SELECT code, code_name, code_eng_name, ord_no, active
  FROM sys_code WHERE code_parent = 'PRJCAT' ORDER BY ord_no;

COMMIT;
