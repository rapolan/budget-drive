-- Driving hours from another school (feat/hours-from-another-school,
-- docs/ARCHITECTURE.md §123). BSV_ENABLED stays false: nothing here writes to
-- a chain.
--
--   other_school_hours - one row per proof the office has seen of driving
--                        hours a student did at another school: which school,
--                        how many minutes, the date and kind of the proof, who
--                        added it and when. A row is never changed and never
--                        deleted, only marked removed, once, with who and when.
--                        A wrong one is removed and added again.
--
-- One new table. No other table changes: no column, no row, no constraint.
--
-- enrollment_id has no ON DELETE action, so an enrollment with rows here can't
-- be deleted. enrollments has no unique key on (id, tenant_id), so a foreign
-- key can't say that the two belong together: otherSchoolHoursService takes the
-- tenant from the enrollment's own row when it adds one.

BEGIN;

CREATE TABLE other_school_hours (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  enrollment_id uuid NOT NULL REFERENCES enrollments(id),
  school_name text NOT NULL,
  minutes integer NOT NULL,
  proof_date date NOT NULL,            -- the date written on the proof
  proof_kind text NOT NULL,
  added_by uuid NOT NULL REFERENCES users(id),
  added_at timestamptz NOT NULL DEFAULT now(),
  removed_by uuid REFERENCES users(id),
  removed_at timestamptz,
  CONSTRAINT other_school_hours_school_check CHECK (school_name ~ '[^[:space:]]'),
  CONSTRAINT other_school_hours_minutes_check CHECK (minutes > 0),
  CONSTRAINT other_school_hours_proof_kind_check CHECK (proof_kind IN ('transcript', 'letter', 'other')),
  CONSTRAINT other_school_hours_removed_check CHECK ((removed_by IS NULL) = (removed_at IS NULL))
);

CREATE INDEX idx_other_school_hours_enrollment ON other_school_hours (tenant_id, enrollment_id);

-- The same hours can't be there twice, also when two people save them at the
-- same moment. Capitals and spaces in the school's name make no difference.
CREATE UNIQUE INDEX other_school_hours_no_copies ON other_school_hours
  (enrollment_id, lower(regexp_replace(school_name, '[[:space:]]+', '', 'g')), proof_date, minutes)
  WHERE removed_at IS NULL;

CREATE FUNCTION other_school_hours_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'hours from another school are never deleted: % is not allowed', TG_OP;
  END IF;
  IF OLD.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'hours from another school: a removed entry never changes';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.enrollment_id, NEW.school_name, NEW.minutes, NEW.proof_date, NEW.proof_kind, NEW.added_by, NEW.added_at)
     IS DISTINCT FROM
     (OLD.id, OLD.tenant_id, OLD.enrollment_id, OLD.school_name, OLD.minutes, OLD.proof_date, OLD.proof_kind, OLD.added_by, OLD.added_at) THEN
    RAISE EXCEPTION 'hours from another school: an entry can only be marked removed';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER other_school_hours_update_or_delete
  BEFORE UPDATE OR DELETE ON other_school_hours
  FOR EACH ROW EXECUTE FUNCTION other_school_hours_guard();

CREATE TRIGGER other_school_hours_no_truncate
  BEFORE TRUNCATE ON other_school_hours
  FOR EACH STATEMENT EXECUTE FUNCTION other_school_hours_guard();

COMMIT;

-- Rollback note (manual - this repo has no down-migration tooling). Put the
-- code from before this migration back first: the new code reads this table for
-- every student. Dropping it loses every entry (the audit_log lines stay), and
-- the students' hours are what they were without them:
--   BEGIN;
--   DROP TABLE IF EXISTS other_school_hours;
--   DROP FUNCTION IF EXISTS other_school_hours_guard();
--   DELETE FROM schema_migrations WHERE filename = '017_other_school_hours.sql';
--   COMMIT;
