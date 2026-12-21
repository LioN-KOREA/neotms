-- =====================================================================
-- db/005_translator_give_basis.sql  (팀장님 2026-12-21)
-- =====================================================================
-- Adds 지급기준 to the translator master: WHEN this translator is paid.
--
-- The console already has 지급 방법 (translator.tran_give: 계좌이체 / Paypal /
-- free text, 팀장님 2026-12-17), which records HOW the money is sent. That
-- column is NOT touched here, and the withholding auto-fill that hangs off it
-- (계좌이체 -> 3.3, Paypal -> 0) is unchanged. 지급기준 is the other half of the
-- question -- the settlement cycle -- and the two are kept side by side.
--
-- ## Why a new column rather than re-pointing tran_give
--
-- sys_code already carries the GIVE domain (지급기준), seeded by db/002 with
-- exactly two codes:
--
--   GIVE_000001  2주(국내)
--   GIVE_000002  1달(해외거주)
--
-- Those are payment TERMS, not remittance channels, so they cannot share a
-- column with 계좌이체 / Paypal: one translator has both a method and a cycle.
-- Until now the GIVE domain was listed in db/002 as "Reference only" because
-- nothing read it -- this file is what starts reading it.
--
-- ## There is nothing to migrate
--
-- Legacy TRANTB_MAIN has no column for this. Its columns are TRAN_GIVE (the
-- method) and TRAN_ICTAX (the withholding rate) and that is all -- checked
-- against the 2026-10-26 schema dump. So every row starts NULL and the value
-- accumulates from here; no backfill is possible and none is attempted.
--
-- ## Order
-- Apply BEFORE deploying the code. The new console reads and writes
-- tran_give_basis; against a database without the column every translator
-- read fails on an unknown column, not just the new field.
--
-- Safe to re-run (IF NOT EXISTS throughout).

BEGIN;

ALTER TABLE translator
  ADD COLUMN IF NOT EXISTS tran_give_basis text;

-- The FK is added separately so a re-run does not have to re-check the whole
-- table, and so the ADD COLUMN above still applies if the constraint is
-- already there from an earlier partial run.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'translator_tran_give_basis_fkey'
       AND conrelid = 'translator'::regclass
  ) THEN
    ALTER TABLE translator
      ADD CONSTRAINT translator_tran_give_basis_fkey
      FOREIGN KEY (tran_give_basis) REFERENCES sys_code (code) ON DELETE RESTRICT;
  END IF;
END $$;

COMMENT ON COLUMN translator.tran_give_basis IS
  '지급기준: WHEN this translator is settled -- 2주(국내) / 1달(해외거주) (sys_code domain ''GIVE'', seeded by '
  'db/002 as GIVE_000001..2). NOT legacy: TRANTB_MAIN has no such column, so every migrated row is NULL and '
  'the value accumulates from 2026-12-21 onward. Distinct from tran_give (지급 방법), which is the remittance '
  'channel (계좌이체 / Paypal) and stays free text with no FK; a translator has both. The 원천징수 auto-fill is '
  'driven by tran_give, not by this column.';

DO $$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n FROM translator WHERE tran_give_basis IS NOT NULL;
  RAISE NOTICE 'db/005: translator.tran_give_basis exists; % row(s) have a value.', n;
END $$;

COMMIT;
