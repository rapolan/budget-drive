-- Certificate inventory (feat/certificate-inventory, docs/ARCHITECTURE.md
-- §74). BSV_ENABLED stays false: nothing here writes to a chain.
--
--   1. certificate_stock_batches - one row per DMV shipment: form type and
--                                  one continuous serial range. Never
--                                  changed or deleted.
--   2. certificate_stock_serials - one row per printed form, with exactly
--                                  one state:
--        in_office          in the office's stock
--        with_instructor    handed to an instructor (DL 400D only)
--        issued             a certificate was recorded on it (certificate_id)
--        voided             spoiled / voided (certificate_id: the void record)
--        lost_stolen        reported lost or stolen (owner only)
--        issued_before_bdp  used on paper before the school used BDP
--      Never deleted; what the form IS never changes; the state moves only
--      along the allowed paths below, and issued_before_bdp, voided and
--      lost_stolen are final. version goes up by one on every change, so a
--      second change made from a stale read is refused (409).
--
-- Nothing on the certificates table changes: no column, no row. A stock
-- serial points AT a certificate (certificate_id), never the other way round.
--
-- No personal data is added: serials, ids, dates and office notes only.

BEGIN;

CREATE TABLE certificate_stock_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  form_type text NOT NULL,
  serial_prefix text NOT NULL,
  digit_count integer NOT NULL,
  first_number bigint NOT NULL,
  last_number bigint NOT NULL,
  first_serial text NOT NULL,
  last_serial text NOT NULL,
  quantity integer NOT NULL,
  received_on date NOT NULL,
  received_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT certificate_stock_batches_form_type_check CHECK (form_type IN ('DL_400B', 'DL_400C', 'DL_400D')),
  CONSTRAINT certificate_stock_batches_prefix_check CHECK (serial_prefix ~ '^[A-Z]+$'),
  CONSTRAINT certificate_stock_batches_digits_check CHECK (digit_count BETWEEN 1 AND 15),
  CONSTRAINT certificate_stock_batches_order_check CHECK (first_number >= 0 AND last_number >= first_number),
  -- One batch is at most 500 forms (utils/certificateSerial.ts MAX_BATCH_SIZE).
  CONSTRAINT certificate_stock_batches_quantity_check CHECK (
    quantity = last_number - first_number + 1 AND quantity BETWEEN 1 AND 500)
);

CREATE INDEX idx_certificate_stock_batches_tenant ON certificate_stock_batches (tenant_id, serial_prefix, first_number);

CREATE TABLE certificate_stock_serials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  batch_id uuid NOT NULL REFERENCES certificate_stock_batches(id),
  serial_number text NOT NULL,
  serial_seq bigint NOT NULL,            -- the number part, for ordering
  form_type text NOT NULL,
  state text NOT NULL DEFAULT 'in_office',
  instructor_id uuid REFERENCES instructors(id),               -- who holds it now (with_instructor only)
  held_since timestamptz,                                       -- when they were handed it
  last_holder_instructor_id uuid REFERENCES instructors(id),   -- who had it when it was recorded / lost
  certificate_id uuid REFERENCES certificates(id),             -- the issued certificate, or the void record
  state_changed_at timestamptz NOT NULL DEFAULT now(),
  state_changed_by uuid REFERENCES users(id),
  state_on date,                                                -- the school day it was issued / voided / lost
  state_note text,                                              -- void reason, lost/stolen note
  spoiled_returned boolean,                                     -- voided: the spoiled form came back to the office
  version integer NOT NULL DEFAULT 0,
  CONSTRAINT certificate_stock_serials_form_type_check CHECK (form_type IN ('DL_400B', 'DL_400C', 'DL_400D')),
  CONSTRAINT certificate_stock_serials_state_check CHECK (state IN (
    'in_office', 'with_instructor', 'issued', 'voided', 'lost_stolen', 'issued_before_bdp')),
  -- Held by an instructor exactly when with_instructor, and only a DL 400D.
  CONSTRAINT certificate_stock_serials_holder_check CHECK (
    CASE WHEN state = 'with_instructor' THEN instructor_id IS NOT NULL AND held_since IS NOT NULL
         ELSE instructor_id IS NULL AND held_since IS NULL END),
  CONSTRAINT certificate_stock_serials_hand_out_400d CHECK (state <> 'with_instructor' OR form_type = 'DL_400D'),
  CONSTRAINT certificate_stock_serials_issued_has_certificate CHECK (state <> 'issued' OR certificate_id IS NOT NULL),
  CONSTRAINT certificate_stock_serials_lost_has_note CHECK (
    state <> 'lost_stolen' OR (state_on IS NOT NULL AND state_note IS NOT NULL AND length(trim(state_note)) > 0)),
  CONSTRAINT certificate_stock_serials_voided_has_reason CHECK (
    state <> 'voided' OR (state_note IS NOT NULL AND length(trim(state_note)) > 0)),
  CONSTRAINT certificate_stock_serials_one_per_school UNIQUE (tenant_id, serial_number)
);

CREATE INDEX idx_certificate_stock_serials_batch ON certificate_stock_serials (batch_id, serial_seq);
CREATE INDEX idx_certificate_stock_serials_state ON certificate_stock_serials (tenant_id, form_type, state, serial_seq);
CREATE INDEX idx_certificate_stock_serials_holder ON certificate_stock_serials (tenant_id, instructor_id) WHERE instructor_id IS NOT NULL;
CREATE INDEX idx_certificate_stock_serials_last_holder ON certificate_stock_serials (tenant_id, last_holder_instructor_id)
  WHERE last_holder_instructor_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Guards
-- ---------------------------------------------------------------------------

CREATE FUNCTION certificate_stock_batches_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'certificate stock batches are never deleted: % is not allowed', TG_OP;
  END IF;
  RAISE EXCEPTION 'certificate stock batches never change';
END;
$$;

CREATE TRIGGER certificate_stock_batches_update_or_delete
  BEFORE UPDATE OR DELETE ON certificate_stock_batches
  FOR EACH ROW EXECUTE FUNCTION certificate_stock_batches_guard();

CREATE TRIGGER certificate_stock_batches_no_truncate
  BEFORE TRUNCATE ON certificate_stock_batches
  FOR EACH STATEMENT EXECUTE FUNCTION certificate_stock_batches_guard();

CREATE FUNCTION certificate_stock_serials_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'certificate stock serials are never deleted: % is not allowed', TG_OP;
  END IF;
  -- What the form is never changes.
  IF (NEW.id, NEW.tenant_id, NEW.batch_id, NEW.serial_number, NEW.serial_seq, NEW.form_type)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.batch_id, OLD.serial_number, OLD.serial_seq, OLD.form_type) THEN
    RAISE EXCEPTION 'certificate stock: a serial''s number, batch and form type never change';
  END IF;
  -- Every change is a new version (a stale second change finds the old one).
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'certificate stock: every change must raise version by one';
  END IF;
  -- The allowed paths. issued_before_bdp, voided and lost_stolen are final;
  -- issued may only become voided (its certificate was voided).
  IF NEW.state IS DISTINCT FROM OLD.state AND NOT (
       (OLD.state = 'in_office'       AND NEW.state IN ('with_instructor', 'issued', 'voided', 'lost_stolen'))
    OR (OLD.state = 'with_instructor' AND NEW.state IN ('in_office', 'issued', 'voided', 'lost_stolen'))
    OR (OLD.state = 'issued'          AND NEW.state = 'voided')
  ) THEN
    RAISE EXCEPTION 'certificate stock: % -> % is not allowed', OLD.state, NEW.state;
  END IF;
  IF NEW.state = OLD.state AND OLD.state IN ('issued', 'voided', 'lost_stolen', 'issued_before_bdp') THEN
    RAISE EXCEPTION 'certificate stock: a % form never changes', OLD.state;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER certificate_stock_serials_update_or_delete
  BEFORE UPDATE OR DELETE ON certificate_stock_serials
  FOR EACH ROW EXECUTE FUNCTION certificate_stock_serials_guard();

CREATE TRIGGER certificate_stock_serials_no_truncate
  BEFORE TRUNCATE ON certificate_stock_serials
  FOR EACH STATEMENT EXECUTE FUNCTION certificate_stock_serials_guard();

COMMIT;

-- Rollback note (manual - this repo has no down-migration tooling). Dropping
-- these loses every batch and every serial's history (the audit_log lines
-- stay):
--   BEGIN;
--   DROP TABLE IF EXISTS certificate_stock_serials;
--   DROP TABLE IF EXISTS certificate_stock_batches;
--   DROP FUNCTION IF EXISTS certificate_stock_serials_guard();
--   DROP FUNCTION IF EXISTS certificate_stock_batches_guard();
--   DELETE FROM schema_migrations WHERE filename = '016_certificate_inventory.sql';
--   COMMIT;
