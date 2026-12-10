-- Roles model groundwork (feat/roles-model, docs/ARCHITECTURE.md §72).
-- No BSV code: BSV_ENABLED stays false. These tables are the append-only
-- records a later anchoring step can fingerprint; nothing here writes to a
-- chain, and no personal data is stored in them beyond ids and roles.
--
--   1. users.identity_id   - a stable identity per user: never changes.
--   2. role_history        - who held which role at which school, when, and
--                            who granted it. Current role = the open row.
--   3. audit_log           - append-only: role changes, fee "paid to
--                            instructor" marks and undos, after-lesson notes.
--   4. fee_flags           - new status 'paid_to_instructor' with method,
--                            date and who marked it.
--   5. lessons.instructor_note - the instructor's after-lesson note.
--
-- user_tenant_memberships.role stays the live copy that sign-in reads
-- (authenticate(), §64). A trigger on it keeps role_history in step inside
-- the same transaction as every membership change, wherever it comes from
-- (Team page, signup, invite accept, removal, seeds), so the two can never
-- disagree.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Stable identity per user
-- ---------------------------------------------------------------------------
-- A random UUID (v4), filled for every existing user by the volatile
-- default, unique, and refused by a trigger if anything tries to change it.
ALTER TABLE users ADD COLUMN identity_id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE users ADD CONSTRAINT users_identity_id_key UNIQUE (identity_id);

CREATE FUNCTION users_identity_id_never_changes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.identity_id IS DISTINCT FROM OLD.identity_id THEN
    RAISE EXCEPTION 'users.identity_id never changes';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER users_identity_id_never_changes
  BEFORE UPDATE OF identity_id ON users
  FOR EACH ROW EXECUTE FUNCTION users_identity_id_never_changes();

-- ---------------------------------------------------------------------------
-- 3. Append-only audit log (created before role_history's sync trigger,
--    which writes to it)
-- ---------------------------------------------------------------------------
-- No foreign keys on purpose: these rows must outlive the user, lesson or
-- school they describe, and a cascading delete would be refused by the
-- guard below anyway. tenant_id is still on every row and every read
-- filters by it.
CREATE TABLE audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  actor_user_id uuid,            -- NULL = no signed-in user (signup, seeds, scripts)
  action text NOT NULL,          -- e.g. 'role.change', 'fee_flag.paid_to_instructor'
  subject_type text NOT NULL,    -- 'user', 'fee_flag', 'lesson'
  subject_id uuid NOT NULL,
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_log_subject ON audit_log (tenant_id, subject_type, subject_id, created_at);

CREATE FUNCTION audit_log_is_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only: % is not allowed', TG_OP;
END;
$$;

CREATE TRIGGER audit_log_no_update_or_delete
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_is_append_only();

CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_is_append_only();

-- ---------------------------------------------------------------------------
-- 2. Role history
-- ---------------------------------------------------------------------------
-- One row per (user, school, role) span. A change closes the open row
-- (ended_at set, once) and opens a new one, in one transaction. Rows are
-- never deleted and never otherwise changed. No foreign keys, for the same
-- reason as audit_log.
CREATE TABLE role_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role varchar(20) NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  granted_by uuid,               -- NULL = no signed-in user (signup, seeds, backfill without an inviter)
  CONSTRAINT role_history_role_check
    CHECK (role IN ('owner', 'admin', 'staff', 'instructor', 'viewer')),
  CONSTRAINT role_history_ends_after_it_starts
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);

-- At most one open row (the current role) per user per school.
CREATE UNIQUE INDEX role_history_one_open_row
  ON role_history (tenant_id, user_id) WHERE ended_at IS NULL;
CREATE INDEX idx_role_history_user ON role_history (user_id, tenant_id, started_at);

CREATE FUNCTION role_history_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'role_history is append-only: % is not allowed', TG_OP;
  END IF;
  -- The only UPDATE allowed: closing an open row (ended_at NULL -> a time).
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'role_history: a closed row never changes';
  END IF;
  IF NEW.ended_at IS NULL THEN
    RAISE EXCEPTION 'role_history: the only change allowed is setting ended_at';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.user_id, NEW.role, NEW.started_at, NEW.granted_by)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.user_id, OLD.role, OLD.started_at, OLD.granted_by) THEN
    RAISE EXCEPTION 'role_history: the only change allowed is setting ended_at';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER role_history_update_or_delete
  BEFORE UPDATE OR DELETE ON role_history
  FOR EACH ROW EXECUTE FUNCTION role_history_guard();

CREATE TRIGGER role_history_no_truncate
  BEFORE TRUNCATE ON role_history
  FOR EACH STATEMENT EXECUTE FUNCTION role_history_guard();

-- Existing members: one open row each for every ACTIVE membership, started
-- when they joined (accepted the invite, or the membership was created).
-- Stored timestamps are UTC wall-clock (§45), hence AT TIME ZONE 'UTC'.
-- granted_by = whoever invited them, the best record there is. No audit_log
-- rows: this records the present, it is not a change.
INSERT INTO role_history (tenant_id, user_id, role, started_at, granted_by)
SELECT tenant_id, user_id, role,
       COALESCE(accepted_at, created_at, now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC',
       invited_by
  FROM user_tenant_memberships
 WHERE status = 'active';

-- Keep role_history in step with the live membership. "Holding a role"
-- means an ACTIVE membership: an invite that is not accepted yet, or a
-- suspended membership, holds none. The acting user comes from
-- app.actor_user_id, set with set_config(..., true) in the same
-- transaction by the backend (services/auditService.ts actorCte); without it the actor
-- is NULL.
CREATE FUNCTION membership_role_history_sync() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  actor uuid := NULLIF(current_setting('app.actor_user_id', true), '')::uuid;
  v_tenant uuid;
  v_user uuid;
  old_role text := NULL;
  new_role text := NULL;
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.status = 'active' THEN
    old_role := OLD.role;
  END IF;
  IF TG_OP <> 'DELETE' AND NEW.status = 'active' THEN
    new_role := NEW.role;
  END IF;
  IF old_role IS NOT DISTINCT FROM new_role THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'DELETE' THEN
    v_tenant := OLD.tenant_id; v_user := OLD.user_id;
  ELSE
    v_tenant := NEW.tenant_id; v_user := NEW.user_id;
  END IF;

  UPDATE role_history SET ended_at = now()
   WHERE tenant_id = v_tenant AND user_id = v_user AND ended_at IS NULL;

  IF new_role IS NOT NULL THEN
    INSERT INTO role_history (tenant_id, user_id, role, started_at, granted_by)
    VALUES (v_tenant, v_user, new_role, now(), actor);
  END IF;

  INSERT INTO audit_log (tenant_id, actor_user_id, action, subject_type, subject_id, old_value, new_value)
  VALUES (v_tenant, actor, 'role.change', 'user', v_user,
          CASE WHEN old_role IS NULL THEN NULL ELSE jsonb_build_object('role', old_role) END,
          CASE WHEN new_role IS NULL THEN NULL ELSE jsonb_build_object('role', new_role) END);
  RETURN NULL;
END;
$$;

CREATE TRIGGER membership_role_history_sync
  AFTER INSERT OR UPDATE OF role, status OR DELETE ON user_tenant_memberships
  FOR EACH ROW EXECUTE FUNCTION membership_role_history_sync();

-- ---------------------------------------------------------------------------
-- 4. Fee flags: "Paid to instructor"
-- ---------------------------------------------------------------------------
-- Set by the instructor ("Paid to me", own outstanding flag only) or by the
-- office's Mark paid when the school's fee payee is the instructor. No
-- payment record: the money never reaches the school. Owner/admin can undo
-- it (back to 'outstanding', these columns cleared; the audit_log keeps
-- what it was). Existing 'cleared' rows stay as they are.
ALTER TABLE fee_flags DROP CONSTRAINT fee_flags_status_check;
ALTER TABLE fee_flags ADD CONSTRAINT fee_flags_status_check
  CHECK (status IN ('outstanding', 'cleared', 'waived', 'paid', 'paid_to_instructor'));

ALTER TABLE fee_flags
  ADD COLUMN instructor_paid_method text,
  ADD COLUMN instructor_paid_on date,
  ADD COLUMN instructor_paid_marked_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN instructor_paid_marked_at timestamptz;

ALTER TABLE fee_flags ADD CONSTRAINT fee_flags_instructor_paid_method_check
  CHECK (instructor_paid_method IS NULL OR instructor_paid_method IN ('cash', 'zelle', 'venmo', 'other'));

-- The method, date and time are there exactly when the flag is paid to the
-- instructor (marked_by may be NULL only if that user was later deleted).
ALTER TABLE fee_flags ADD CONSTRAINT fee_flags_instructor_paid_complete
  CHECK ((status = 'paid_to_instructor') = (instructor_paid_method IS NOT NULL
                                            AND instructor_paid_on IS NOT NULL
                                            AND instructor_paid_marked_at IS NOT NULL));

-- ---------------------------------------------------------------------------
-- 5. Instructor's after-lesson note
-- ---------------------------------------------------------------------------
-- Separate from lessons.notes (the booking note, office -> instructor),
-- which it never overwrites. Written by the instructor on completing their
-- own lesson and editable by them for 7 days after; every write is in
-- audit_log.
ALTER TABLE lessons
  ADD COLUMN instructor_note text,
  ADD COLUMN instructor_note_updated_at timestamptz;

COMMIT;

-- Rollback note (manual - this repo has no down-migration tooling). Dropping
-- these loses the role history, the audit log and every "paid to
-- instructor" record:
--   BEGIN;
--   DROP TRIGGER IF EXISTS membership_role_history_sync ON user_tenant_memberships;
--   DROP FUNCTION IF EXISTS membership_role_history_sync();
--   DROP TABLE IF EXISTS role_history;        DROP FUNCTION IF EXISTS role_history_guard();
--   DROP TABLE IF EXISTS audit_log;           DROP FUNCTION IF EXISTS audit_log_is_append_only();
--   DROP TRIGGER IF EXISTS users_identity_id_never_changes ON users;
--   DROP FUNCTION IF EXISTS users_identity_id_never_changes();
--   ALTER TABLE users DROP COLUMN IF EXISTS identity_id;
--   UPDATE fee_flags SET status = 'outstanding' WHERE status = 'paid_to_instructor';
--   ALTER TABLE fee_flags DROP CONSTRAINT fee_flags_instructor_paid_complete,
--     DROP CONSTRAINT fee_flags_instructor_paid_method_check,
--     DROP COLUMN instructor_paid_method, DROP COLUMN instructor_paid_on,
--     DROP COLUMN instructor_paid_marked_by, DROP COLUMN instructor_paid_marked_at;
--   ALTER TABLE fee_flags DROP CONSTRAINT fee_flags_status_check;
--   ALTER TABLE fee_flags ADD CONSTRAINT fee_flags_status_check
--     CHECK (status IN ('outstanding', 'cleared', 'waived', 'paid'));
--   ALTER TABLE lessons DROP COLUMN IF EXISTS instructor_note, DROP COLUMN IF EXISTS instructor_note_updated_at;
--   DELETE FROM schema_migrations WHERE filename = '013_roles_model.sql';
--   COMMIT;
