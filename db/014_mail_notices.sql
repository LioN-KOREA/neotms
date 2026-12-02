-- =====================================================================
-- NEOTMS :: 014_mail_notices.sql
-- Two notice kinds, so an asynchronous mail send can report its result.
-- =====================================================================
--
-- Requested 2026-12-02 (팀장님).
--
-- APPLY THIS BEFORE THE DEPLOY. Until the CHECK accepts them, the queue
-- worker's INSERT fails with 23514 - and it fails at the very end, AFTER
-- the mail has gone out. The person would be told nothing about a mail
-- that was sent successfully, which is the one outcome this feature
-- exists to prevent. Nothing else is affected: no existing row changes
-- and no other screen reads these kinds.
--
-- ---------------------------------------------------------------------
-- WHY A NOTIFICATION EXISTS AT ALL
-- ---------------------------------------------------------------------
-- The PO request mail now attaches its files through Hiworks instead of
-- linking to this system, which is what a PM asked for. A Hiworks upload
-- is a real transfer - five 100MB files is minutes - so the send moved
-- off the request path onto an SQS queue, and the console gets a 202
-- instead of a result.
--
-- That takes away the thing the sender used to get for free: the answer.
-- So the worker writes one of these two rows on every path out, and the
-- notification bell the PM sheet already has becomes where the result
-- arrives.
--
--   mail_sent    the recipient, the subject and the attachment count.
--   mail_failed  what went wrong, in terms the sender can act on -
--                including the one failure this design introduced, a
--                Hiworks session that expired while the job waited.
--
-- ---------------------------------------------------------------------
-- WHY NO po_id COLUMN
-- ---------------------------------------------------------------------
-- `staff_notice` carries `job_id` and `handover_id`, and the obvious
-- next step would be `po_id`. It is not added, because one mail covers
-- SEVERAL purchase orders of one translator - so a single column would
-- have to pick one of them, and picking one is worse than naming them
-- all in the message text, which is what the worker does. A join table
-- for a notification nobody clicks through would be machinery without a
-- reader.
-- =====================================================================

BEGIN;

-- PostgreSQL has no ADD CONSTRAINT IF NOT EXISTS, hence the drop first.
-- NOT VALID then VALIDATE so the rewrite does not block readers of a
-- table the notification bell polls; VALIDATE is a no-op when the
-- constraint is already valid, which is what makes this re-runnable.
ALTER TABLE staff_notice DROP CONSTRAINT IF EXISTS staff_notice_kind_check;
ALTER TABLE staff_notice
  ADD CONSTRAINT staff_notice_kind_check CHECK (kind IN (
    'handover',
    'rehandover',
    'revision',
    'reject',
    'accept',
    'mail_sent',
    'mail_failed'
  )) NOT VALID;
ALTER TABLE staff_notice VALIDATE CONSTRAINT staff_notice_kind_check;

COMMENT ON COLUMN staff_notice.kind IS
  'What this notice is about. The first five concern a JOB handover and carry job_id / handover_id. '
  'The two mail kinds (014) concern a PO request mail sent through the queue worker and carry '
  'neither -- one mail covers several purchase orders, so the codes are named in the message text '
  'instead. See db/014_mail_notices.sql.';

COMMIT;


-- =====================================================================
-- VERIFICATION
-- =====================================================================
-- The constraint must accept the two new values and still refuse junk:
--
--   SELECT pg_get_constraintdef(oid) FROM pg_constraint
--    WHERE conname = 'staff_notice_kind_check';
--
-- Expect 7 values. And nothing should exist yet, because only the queue
-- worker writes them:
--
--   SELECT kind, count(*) FROM staff_notice GROUP BY kind ORDER BY kind;
-- =====================================================================
