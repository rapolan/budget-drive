-- A confirmed payment is locked by the database (feat/payments-locked,
-- docs/ARCHITECTURE.md §73, docs/BLOCKCHAIN.md). BSV_ENABLED stays false:
-- nothing here writes to a chain.
--
-- Until now only the app refused to change one. Triggers only: no column, no
-- row, no amount and no constraint changes, and nothing is filled in.
--
--   Locked   - status confirmed, and the old status refunded (§41).
--   Free     - pending and failed, as before. Pending to confirmed works once:
--              after that the payment is locked.
--   Update   - refused, unless only these change: notes, reference_number,
--              receipt_sent, receipt_url, updated_at, updated_by; and
--              created_by, only to NULL (deleting a user does that, by foreign
--              key). Everything else is compared as a whole, so a column that
--              is added later is locked too, until it is put on this list.
--   Delete   - refused, also when it comes from the enrollment, the student or
--              the school (their foreign keys cascade).
--   Truncate - refused.
--
-- What to do instead: Refund, Void or Correct. Each adds rows (007, 015).
--
-- Safe while the app is in use: CREATE TRIGGER reads and rewrites no rows. It
-- needs one short lock on payments that waits for running writes and lets reads
-- through. If it can't have it within 5 seconds, the migration stops, changes
-- nothing, and can be run again.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION payments_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  may_change text[] := ARRAY['notes', 'reference_number', 'receipt_sent', 'receipt_url', 'updated_at', 'updated_by'];
BEGIN
  -- BD001 is this lock's own error code: the app turns it into a sentence
  -- (backend/src/utils/paymentLock.ts).
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'payments are never deleted: TRUNCATE is not allowed' USING ERRCODE = 'BD001';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('confirmed', 'refunded') THEN
      RAISE EXCEPTION 'a % payment is never deleted: use Refund, Void or Correct', OLD.status USING ERRCODE = 'BD001';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status IN ('confirmed', 'refunded') THEN
    IF NEW.created_by IS NULL THEN
      may_change := may_change || 'created_by'::text;
    END IF;
    IF (to_jsonb(NEW) - may_change) IS DISTINCT FROM (to_jsonb(OLD) - may_change) THEN
      RAISE EXCEPTION 'a % payment never changes: use Refund, Void or Correct', OLD.status USING ERRCODE = 'BD001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Runs before update_payments_updated_at (triggers go by name), which only
-- sets updated_at.
CREATE TRIGGER payments_guard
  BEFORE UPDATE OR DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION payments_guard();

CREATE TRIGGER payments_no_truncate
  BEFORE TRUNCATE ON payments
  FOR EACH STATEMENT EXECUTE FUNCTION payments_guard();

COMMIT;

-- Rollback note (manual - this repo has no down-migration tooling). Going back
-- only with the code is enough: the older code never changes or deletes a
-- confirmed payment, except that its "mark as received" on one that already is
-- confirmed then fails instead of rewriting the date. Without the lock no data
-- is lost either; payments are only protected by the app again:
--   BEGIN;
--   DROP TRIGGER IF EXISTS payments_guard ON payments;
--   DROP TRIGGER IF EXISTS payments_no_truncate ON payments;
--   DROP FUNCTION IF EXISTS payments_guard();
--   DELETE FROM schema_migrations WHERE filename = '019_payments_locked.sql';
--   COMMIT;
