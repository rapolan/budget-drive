-- "Close out student" (feat/student-close-out, docs/ARCHITECTURE.md §67).
--
-- One guided action for a student who is leaving: a required reason,
-- withdraw every active enrollment, cancel future lessons, keep the unpaid
-- balance owed or write it off, then archive (only when nothing is owed).
-- Every step points back to ONE close-out record that says who, when and
-- why.
--
-- Records here are kept, never edited or deleted:
--   * student_close_outs and balance_write_offs reject UPDATE and DELETE
--     with a trigger (the same database-level guard as payment_adjustments,
--     migration 007), so a bug or a psql session can't rewrite them.
--   * Every foreign key added here is ON DELETE RESTRICT, so the database
--     itself refuses to delete a student, enrollment or lesson that a
--     close-out or write-off points at. (The §66 delete check also treats
--     both tables as history and 409s before ever reaching a DELETE.)
--   * created_by has no foreign key to users on purpose: an ON DELETE SET
--     NULL would be an UPDATE, which the append-only trigger rejects. Same
--     as payment_adjustments.created_by.
--
-- No personal data is stored here beyond what the school already holds
-- (the free-text note). ledger_hash covers IDs, amounts, codes and the
-- timestamp only - never the note or any name (see
-- receiptService.computeWriteOffLedgerHash). ledger_txid stays NULL (BSV
-- is off).

-- ---------------------------------------------------------------------
-- student_close_outs: one row per close-out. A student restored and later
-- closed out again gets a second row; the first is never touched.
-- ---------------------------------------------------------------------
CREATE TABLE student_close_outs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  student_id uuid NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  reason_code text NOT NULL,
  note text,
  -- Snapshot of what this close-out did, so the record reads on its own
  -- later without re-deriving anything.
  enrollments_withdrawn integer NOT NULL DEFAULT 0,
  lessons_cancelled integer NOT NULL DEFAULT 0,
  amount_written_off numeric(10,2) NOT NULL DEFAULT 0,
  amount_kept_owed numeric(10,2) NOT NULL DEFAULT 0,
  archived boolean NOT NULL DEFAULT false,
  student_notified boolean NOT NULL DEFAULT false,
  created_by uuid,
  created_at timestamp without time zone NOT NULL DEFAULT now(),
  CONSTRAINT student_close_outs_reason_code_check
    CHECK (reason_code IN (
      'dropped_out', 'moved_away', 'switched_school',
      'finished_elsewhere', 'duplicate_record', 'other'
    )),
  CONSTRAINT student_close_outs_note_required_for_other_check
    CHECK (reason_code <> 'other' OR (note IS NOT NULL AND length(trim(note)) > 0)),
  CONSTRAINT student_close_outs_counts_check
    CHECK (enrollments_withdrawn >= 0 AND lessons_cancelled >= 0
           AND amount_written_off >= 0 AND amount_kept_owed >= 0),
  -- Archived only when nothing is left owed (owner decision: a student who
  -- still owes stays in the working lists until paid or written off).
  CONSTRAINT student_close_outs_archive_only_when_settled_check
    CHECK (NOT archived OR amount_kept_owed = 0)
);

CREATE INDEX idx_student_close_outs_tenant_student
  ON student_close_outs (tenant_id, student_id);

-- ---------------------------------------------------------------------
-- balance_write_offs: what is written off an enrollment's derived balance.
-- Balances are derived, never stored: outstanding =
--   max(0, total cost - net paid - (write-offs - reversals)).
-- A write-off never creates a credit (credit stays max(0, paid - cost)).
--
-- A reversal is its own row pointing at the write-off it undoes
-- (reverses_id, UNIQUE - an entry can be reversed once), for the same
-- amount, same enrollment, same school, and it can't reverse a reversal.
-- The amount/enrollment/type rules need to read the referenced row, so
-- they live in the BEFORE INSERT trigger below rather than in a CHECK.
-- "A write-off can't exceed the derived outstanding balance" needs lessons
-- and payments, so it is checked in the service, inside the same
-- transaction that inserts the row, with the enrollment row locked.
-- ---------------------------------------------------------------------
CREATE TABLE balance_write_offs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  enrollment_id uuid NOT NULL REFERENCES enrollments(id) ON DELETE RESTRICT,
  entry_type text NOT NULL,
  amount numeric(10,2) NOT NULL,
  reason_code text NOT NULL,
  note text,
  reverses_id uuid REFERENCES balance_write_offs(id) ON DELETE RESTRICT,
  close_out_id uuid REFERENCES student_close_outs(id) ON DELETE RESTRICT,
  created_by uuid,
  created_at timestamp without time zone NOT NULL DEFAULT now(),
  ledger_hash text,
  ledger_txid character varying(255),
  CONSTRAINT balance_write_offs_entry_type_check
    CHECK (entry_type IN ('write_off', 'reversal')),
  CONSTRAINT balance_write_offs_amount_positive_check
    CHECK (amount > 0),
  -- A write-off never points at another row; a reversal always does.
  CONSTRAINT balance_write_offs_reverses_matches_type_check
    CHECK ((entry_type = 'write_off' AND reverses_id IS NULL)
        OR (entry_type = 'reversal' AND reverses_id IS NOT NULL)),
  CONSTRAINT balance_write_offs_reason_code_check
    CHECK ((entry_type = 'write_off' AND reason_code IN ('uncollectable', 'goodwill', 'billing_error', 'other'))
        OR (entry_type = 'reversal' AND reason_code IN ('written_off_by_mistake', 'family_paid', 'other'))),
  CONSTRAINT balance_write_offs_note_required_for_other_check
    CHECK (reason_code <> 'other' OR (note IS NOT NULL AND length(trim(note)) > 0)),
  CONSTRAINT balance_write_offs_reverses_id_unique UNIQUE (reverses_id)
);

CREATE INDEX idx_balance_write_offs_tenant_enrollment
  ON balance_write_offs (tenant_id, enrollment_id);

-- Reversal rules that need the referenced row.
CREATE OR REPLACE FUNCTION check_balance_write_off_reversal()
RETURNS trigger AS $$
DECLARE
  original balance_write_offs%ROWTYPE;
BEGIN
  IF NEW.reverses_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT * INTO original FROM balance_write_offs WHERE id = NEW.reverses_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'balance_write_offs: reversed entry % does not exist', NEW.reverses_id;
  END IF;
  IF original.entry_type <> 'write_off' THEN
    RAISE EXCEPTION 'balance_write_offs: a reversal can only reverse a write-off';
  END IF;
  IF original.tenant_id <> NEW.tenant_id OR original.enrollment_id <> NEW.enrollment_id THEN
    RAISE EXCEPTION 'balance_write_offs: a reversal must be for the same school and enrollment';
  END IF;
  IF original.amount <> NEW.amount THEN
    RAISE EXCEPTION 'balance_write_offs: a reversal must be for the same amount (%)', original.amount;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER balance_write_offs_check_reversal
  BEFORE INSERT ON balance_write_offs
  FOR EACH ROW EXECUTE FUNCTION check_balance_write_off_reversal();

-- Append-only, enforced by the database (same pattern as migration 007).
CREATE OR REPLACE FUNCTION reject_append_only_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not permitted', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER student_close_outs_no_update
  BEFORE UPDATE ON student_close_outs
  FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();

CREATE TRIGGER student_close_outs_no_delete
  BEFORE DELETE ON student_close_outs
  FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();

CREATE TRIGGER balance_write_offs_no_update
  BEFORE UPDATE ON balance_write_offs
  FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();

CREATE TRIGGER balance_write_offs_no_delete
  BEFORE DELETE ON balance_write_offs
  FOR EACH ROW EXECUTE FUNCTION reject_append_only_mutation();

-- ---------------------------------------------------------------------
-- Links from each step back to its close-out record. Nullable: only rows
-- changed by a close-out carry one. The existing withdrawn_reason column
-- keeps being filled too, so every current screen shows the reason as-is.
-- ---------------------------------------------------------------------
ALTER TABLE enrollments
  ADD COLUMN close_out_id uuid REFERENCES student_close_outs(id) ON DELETE RESTRICT;

ALTER TABLE lessons
  ADD COLUMN close_out_id uuid REFERENCES student_close_outs(id) ON DELETE RESTRICT;

-- ---------------------------------------------------------------------
-- The optional "Notify the student" email is ONE summary of every lesson
-- the close-out cancelled, not one email per lesson. It is queued as a new
-- notification type that points at its close-out (lesson_id stays NOT NULL
-- and names the first cancelled lesson, so the existing tenant/lesson joins
-- and the stale-row rules of §65 keep working unchanged).
-- ---------------------------------------------------------------------
ALTER TABLE notification_queue
  ADD COLUMN close_out_id uuid REFERENCES student_close_outs(id) ON DELETE RESTRICT;

ALTER TABLE notification_queue
  DROP CONSTRAINT notification_queue_notification_type_check;

ALTER TABLE notification_queue
  ADD CONSTRAINT notification_queue_notification_type_check
    CHECK (notification_type IN (
      'booking_confirmation', 'reminder_24h', 'reminder_1h', 'cancellation', 'close_out_summary'
    ));

ALTER TABLE notification_queue
  ADD CONSTRAINT notification_queue_close_out_summary_link_check
    CHECK (notification_type <> 'close_out_summary' OR close_out_id IS NOT NULL);

-- Rollback note (manual - this repo has no down-migration tooling):
--   ALTER TABLE notification_queue DROP CONSTRAINT IF EXISTS notification_queue_close_out_summary_link_check;
--   ALTER TABLE notification_queue DROP CONSTRAINT notification_queue_notification_type_check;
--   ALTER TABLE notification_queue ADD CONSTRAINT notification_queue_notification_type_check
--     CHECK (notification_type IN ('booking_confirmation', 'reminder_24h', 'reminder_1h', 'cancellation'));
--   ALTER TABLE notification_queue DROP COLUMN IF EXISTS close_out_id;
--   ALTER TABLE lessons DROP COLUMN IF EXISTS close_out_id;
--   ALTER TABLE enrollments DROP COLUMN IF EXISTS close_out_id;
--   DROP TABLE IF EXISTS balance_write_offs;
--   DROP TABLE IF EXISTS student_close_outs;
--   DROP FUNCTION IF EXISTS check_balance_write_off_reversal();
--   DROP FUNCTION IF EXISTS reject_append_only_mutation();
--   DELETE FROM schema_migrations WHERE filename = '010_student_close_out.sql';
-- Only safe before any close-out or write-off has been recorded against real
-- data: once one exists, dropping these tables destroys who/when/why records
-- for withdrawals, cancellations and written-off money.
