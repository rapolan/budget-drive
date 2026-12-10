-- Approvals (feat/approvals, docs/ARCHITECTURE.md §73). BSV_ENABLED stays
-- false: nothing here writes to a chain.
--
--   1. approval_requests  - staff REQUEST -> owner/admin APPROVE or DECLINE
--                           for refunds, credit refunds, write-offs, fee
--                           waivers, payment voids and corrections, and
--                           certificate issue (prepare -> approve) and void.
--                           Owner/admin acting directly also gets a row
--                           (requested_by = decided_by, direct = true).
--                           Append-only: never deleted; the one change
--                           allowed is pending -> approved/declined, once.
--   2. tenant_settings.staff_can_issue_certificates - owner-only switch,
--                           OFF by default.
--   3. certificates       - per-certificate random salt (filled for every
--                           existing row too), fingerprint (SHA-256 of salt +
--                           canonical record), who prepared / approved, the
--                           void of an ISSUED certificate (voided_at/_by,
--                           serial and reason kept) and reissue link. A
--                           certificate row is never deleted; the only
--                           changes allowed are voiding an issued one, and
--                           setting fingerprint / ledger_txid once.
--   4. payments.corrects_payment_id - a corrected payment points at the
--                           payment it replaces (the original is voided,
--                           never edited).
--
-- No personal data is added anywhere: ids, amounts, codes and dates only
-- (the free-text note/reason columns are office notes, never hashed or
-- anchored).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Approval requests
-- ---------------------------------------------------------------------------
-- No foreign keys on purpose (same reason as audit_log, migration 013):
-- these rows must outlive the payment, student or certificate they name,
-- and a cascading delete would be refused by the guard below anyway.
-- tenant_id is on every row and every read filters by it.
CREATE TABLE approval_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  request_type text NOT NULL,
  subject_type text NOT NULL,
  subject_id uuid NOT NULL,
  student_id uuid,                     -- for listing only
  amount numeric(10,2),                -- money requests; NULL otherwise
  reason_code text,
  note text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,   -- type-specific input (refund method, correction fields, serial...)
  snapshot jsonb NOT NULL,             -- the record as it was when requested
  snapshot_hash text NOT NULL,         -- SHA-256 of the canonical snapshot
  status text NOT NULL DEFAULT 'pending',
  direct boolean NOT NULL DEFAULT false,
  requested_by uuid NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_reason text,
  reconfirmed boolean NOT NULL DEFAULT false,   -- approved after the record changed, on a fresh look
  result jsonb,                        -- ids the approval created (adjustment, payment, certificate...)
  CONSTRAINT approval_requests_type_check CHECK (request_type IN (
    'payment_refund', 'payment_void', 'payment_correction', 'credit_refund',
    'write_off', 'fee_waiver', 'certificate_issue', 'certificate_void')),
  CONSTRAINT approval_requests_subject_type_check CHECK (subject_type IN (
    'payment', 'student', 'fee_flag', 'enrollment', 'certificate')),
  CONSTRAINT approval_requests_status_check CHECK (status IN ('pending', 'approved', 'declined')),
  CONSTRAINT approval_requests_amount_positive CHECK (amount IS NULL OR amount > 0),
  -- Decided exactly when not pending; a decline always says why.
  CONSTRAINT approval_requests_decision_complete CHECK (
    (status = 'pending') = (decided_by IS NULL AND decided_at IS NULL)),
  CONSTRAINT approval_requests_decline_reason CHECK (
    status <> 'declined' OR (decision_reason IS NOT NULL AND length(trim(decision_reason)) > 0)),
  -- A direct action is approved by the person who did it, at once.
  CONSTRAINT approval_requests_direct_is_self_approved CHECK (
    NOT direct OR (status = 'approved' AND decided_by = requested_by))
);

-- One open request per record and type: a second one is refused (409).
CREATE UNIQUE INDEX approval_requests_one_pending
  ON approval_requests (tenant_id, request_type, subject_id) WHERE status = 'pending';
CREATE INDEX idx_approval_requests_waiting ON approval_requests (tenant_id, status, requested_at);
CREATE INDEX idx_approval_requests_requester ON approval_requests (tenant_id, requested_by, requested_at);
CREATE INDEX idx_approval_requests_subject ON approval_requests (tenant_id, subject_type, subject_id);

CREATE FUNCTION approval_requests_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'approval_requests is append-only: % is not allowed', TG_OP;
  END IF;
  -- The only UPDATE allowed: deciding a pending request, once.
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'approval_requests: a decided request never changes';
  END IF;
  IF NEW.status = 'pending' THEN
    RAISE EXCEPTION 'approval_requests: the only change allowed is approving or declining';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.request_type, NEW.subject_type, NEW.subject_id, NEW.student_id,
      NEW.amount, NEW.reason_code, NEW.note, NEW.details, NEW.snapshot, NEW.snapshot_hash,
      NEW.direct, NEW.requested_by, NEW.requested_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.request_type, OLD.subject_type, OLD.subject_id, OLD.student_id,
      OLD.amount, OLD.reason_code, OLD.note, OLD.details, OLD.snapshot, OLD.snapshot_hash,
      OLD.direct, OLD.requested_by, OLD.requested_at) THEN
    RAISE EXCEPTION 'approval_requests: what was requested never changes';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER approval_requests_update_or_delete
  BEFORE UPDATE OR DELETE ON approval_requests
  FOR EACH ROW EXECUTE FUNCTION approval_requests_guard();

CREATE TRIGGER approval_requests_no_truncate
  BEFORE TRUNCATE ON approval_requests
  FOR EACH STATEMENT EXECUTE FUNCTION approval_requests_guard();

-- ---------------------------------------------------------------------------
-- 2. "Staff can issue certificates" (owner-only, off by default)
-- ---------------------------------------------------------------------------
ALTER TABLE tenant_settings
  ADD COLUMN staff_can_issue_certificates boolean NOT NULL DEFAULT false;

-- ---------------------------------------------------------------------------
-- 3. Certificates
-- ---------------------------------------------------------------------------
-- salt: 32 random bytes (pgcrypto, already installed by 001_baseline), hex.
-- The volatile default gives every EXISTING row its own salt too. It is
-- never returned by the API and never published; a later anchoring step
-- publishes only SHA-256(salt + canonical record), so a fingerprint can't
-- be guessed back from public facts (serial, dates).
ALTER TABLE certificates
  ADD COLUMN salt text NOT NULL DEFAULT encode(gen_random_bytes(32), 'hex'),
  ADD COLUMN fingerprint text,
  ADD COLUMN prepared_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN approval_request_id uuid,
  ADD COLUMN voided_at timestamptz,
  ADD COLUMN voided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN reissue_of_certificate_id uuid REFERENCES certificates(id);

-- At most one ISSUED certificate per enrollment (the service already refused
-- a second one; a voided one no longer counts, so it can be reissued).
CREATE UNIQUE INDEX certificates_one_issued_per_enrollment
  ON certificates (tenant_id, enrollment_id)
  WHERE status = 'issued' AND enrollment_id IS NOT NULL;

-- A certificate voided after issue keeps its enrollment, serial and reason.
ALTER TABLE certificates ADD CONSTRAINT certificates_void_after_issue_complete
  CHECK (voided_at IS NULL OR (status = 'void' AND void_reason IS NOT NULL AND length(trim(void_reason)) > 0));

CREATE FUNCTION certificates_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'certificates are kept: % is not allowed', TG_OP;
  END IF;
  -- Everything that describes the certificate never changes.
  IF (NEW.id, NEW.tenant_id, NEW.serial_number, NEW.issue_date, NEW.issued_by_instructor_id,
      NEW.created_at, NEW.enrollment_id, NEW.form_type, NEW.recorded_by, NEW.completion_hash,
      NEW.salt, NEW.prepared_by, NEW.approved_by, NEW.approval_request_id, NEW.reissue_of_certificate_id)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.serial_number, OLD.issue_date, OLD.issued_by_instructor_id,
      OLD.created_at, OLD.enrollment_id, OLD.form_type, OLD.recorded_by, OLD.completion_hash,
      OLD.salt, OLD.prepared_by, OLD.approved_by, OLD.approval_request_id, OLD.reissue_of_certificate_id) THEN
    RAISE EXCEPTION 'certificates: a certificate record never changes (void it and reissue instead)';
  END IF;
  -- fingerprint and ledger_txid: set once, never changed or cleared.
  IF OLD.fingerprint IS NOT NULL AND NEW.fingerprint IS DISTINCT FROM OLD.fingerprint THEN
    RAISE EXCEPTION 'certificates: fingerprint is set once';
  END IF;
  IF OLD.ledger_txid IS NOT NULL AND NEW.ledger_txid IS DISTINCT FROM OLD.ledger_txid THEN
    RAISE EXCEPTION 'certificates: ledger_txid is set once';
  END IF;
  -- Status: issued -> void once (with a time and a reason); nothing else.
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (OLD.status = 'issued' AND NEW.status = 'void' AND NEW.voided_at IS NOT NULL) THEN
      RAISE EXCEPTION 'certificates: the only status change allowed is voiding an issued certificate';
    END IF;
  ELSIF (NEW.void_reason, NEW.voided_at, NEW.voided_by) IS DISTINCT FROM (OLD.void_reason, OLD.voided_at, OLD.voided_by) THEN
    RAISE EXCEPTION 'certificates: a void is recorded once';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER certificates_update_or_delete
  BEFORE UPDATE OR DELETE ON certificates
  FOR EACH ROW EXECUTE FUNCTION certificates_guard();

CREATE TRIGGER certificates_no_truncate
  BEFORE TRUNCATE ON certificates
  FOR EACH STATEMENT EXECUTE FUNCTION certificates_guard();

-- ---------------------------------------------------------------------------
-- 4. Payment corrections
-- ---------------------------------------------------------------------------
ALTER TABLE payments ADD COLUMN corrects_payment_id uuid REFERENCES payments(id);

COMMIT;

-- Rollback note (manual - this repo has no down-migration tooling). Dropping
-- these loses every request and decision, the certificate salts (the
-- fingerprints can never be recomputed) and the void/reissue links:
--   BEGIN;
--   DROP TABLE IF EXISTS approval_requests;  DROP FUNCTION IF EXISTS approval_requests_guard();
--   ALTER TABLE tenant_settings DROP COLUMN IF EXISTS staff_can_issue_certificates;
--   DROP TRIGGER IF EXISTS certificates_update_or_delete ON certificates;
--   DROP TRIGGER IF EXISTS certificates_no_truncate ON certificates;
--   DROP FUNCTION IF EXISTS certificates_guard();
--   DROP INDEX IF EXISTS certificates_one_issued_per_enrollment;
--   ALTER TABLE certificates DROP CONSTRAINT IF EXISTS certificates_void_after_issue_complete,
--     DROP COLUMN salt, DROP COLUMN fingerprint, DROP COLUMN prepared_by, DROP COLUMN approved_by,
--     DROP COLUMN approval_request_id, DROP COLUMN voided_at, DROP COLUMN voided_by,
--     DROP COLUMN reissue_of_certificate_id;
--   ALTER TABLE payments DROP COLUMN IF EXISTS corrects_payment_id;
--   DELETE FROM schema_migrations WHERE filename = '015_approvals.sql';
--   COMMIT;
