-- ---------------------------------------------------------------------
-- One-off repair for a database that was built from the 2026-12-21 seed
-- before the domain parenting was corrected. Run it once, in the Supabase
-- SQL editor; a database created from the current db/002 does not need it.
--
-- WHY RE-RUNNING db/002 IS NOT THE FIX: every statement in it is
-- ON CONFLICT (code) DO NOTHING, so the twenty-two domain rows already
-- present keep the code_parent they were inserted with.
--
-- Safe to run twice. It touches only rows whose parent is still
-- SYCD_000001, and it refuses to drop that row while anything still
-- points at it.
-- ---------------------------------------------------------------------

-- 1. the twenty-two domains move to the top level, which is what makes
--    각종 코드 및 변수 관리 treat them as 분류 again.
UPDATE sys_code
   SET code_parent = NULL
 WHERE code_parent = 'SYCD_000001';

-- 2. the artificial root goes, but only once it is childless -- if this
--    deletes nothing, step 1 left something behind and step 3 will say so.
DELETE FROM sys_code
 WHERE code = 'SYCD_000001'
   AND NOT EXISTS (SELECT 1 FROM sys_code c WHERE c.code_parent = 'SYCD_000001');

-- 3. what the screen will do with the result. Expect: domains 25,
--    orphans 0, sycd_left 0.
SELECT (SELECT count(*) FROM sys_code WHERE code_parent IS NULL)            AS domains,
       (SELECT count(*) FROM sys_code c
         WHERE c.code_parent IS NOT NULL
           AND c.code_parent NOT IN (SELECT code FROM sys_code
                                      WHERE code_parent IS NULL))           AS orphans,
       (SELECT count(*) FROM sys_code WHERE code = 'SYCD_000001')           AS sycd_left;
