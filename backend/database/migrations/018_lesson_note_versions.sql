-- Every version of an after-lesson note (feat/note-history,
-- docs/ARCHITECTURE.md §72). BSV_ENABLED stays false: nothing here writes to a
-- chain.
--
--   lesson_note_versions - one row for each time the instructor's after-lesson
--                          note (lessons.instructor_note) was written, changed
--                          or cleared: the text, who and when. A row never
--                          changes, with one exception: the owner can remove
--                          its text, once, with who, when and why.
--
-- One new table, filled once from what is there. No other table changes: no
-- column, no row, no constraint. lessons.instructor_note stays the newest text.
--
-- What it is filled with, for each lesson that still exists:
--   1. every "lesson.instructor_note" line in audit_log that really changed
--      the text, in order;
--   2. the text before the first of those lines, if there was one, and
--   3. the lesson's own note, if that isn't the newest of these already.
-- 2 and 3 have no line that says who wrote them, so the name stays empty; the
-- date of 3 is lessons.instructor_note_updated_at.
--
-- A lesson that is deleted takes its versions with it, as it takes everything
-- else of its own. Nothing else can delete one. written_by and removed_by have
-- no foreign key, as in audit_log: a user who is deleted later changes no row.

BEGIN;

CREATE TABLE lesson_note_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  lesson_id uuid NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  version integer NOT NULL,            -- 1, 2, 3 ... within the lesson
  note text,                           -- NULL: the note was cleared, or this text was removed
  written_by uuid,                     -- NULL: not known (see above)
  written_at timestamptz,              -- NULL: not known (see above)
  removed_at timestamptz,
  removed_by uuid,
  removed_reason text,
  CONSTRAINT lesson_note_versions_version_check CHECK (version > 0),
  CONSTRAINT lesson_note_versions_one_of_each UNIQUE (lesson_id, version),
  CONSTRAINT lesson_note_versions_reason_check
    CHECK (removed_reason IN ('private_information', 'wrong_student', 'other')),
  -- Removed: no text, and all three are known. Not removed: none of them.
  CONSTRAINT lesson_note_versions_removed_check CHECK (
    (removed_at IS NULL AND removed_by IS NULL AND removed_reason IS NULL)
    OR (removed_at IS NOT NULL AND removed_by IS NOT NULL AND removed_reason IS NOT NULL AND note IS NULL))
);

INSERT INTO lesson_note_versions (tenant_id, lesson_id, version, note, written_by, written_at)
WITH line AS (
  -- Only lines that hold the text. Later ones only say that it changed.
  SELECT a.tenant_id, a.subject_id AS lesson_id, a.actor_user_id, a.created_at,
         NULLIF(a.old_value->>'instructorNote', '') AS old_note,
         NULLIF(a.new_value->>'instructorNote', '') AS new_note,
         row_number() OVER (PARTITION BY a.tenant_id, a.subject_id ORDER BY a.created_at, a.id) AS place
    FROM audit_log a
   WHERE a.action = 'lesson.instructor_note' AND a.subject_type = 'lesson'
     AND a.new_value ? 'instructorNote'
), text_at AS (
  SELECT tenant_id, lesson_id, 0::bigint AS place, old_note AS note, NULL::uuid AS written_by, NULL::timestamptz AS written_at
    FROM line WHERE place = 1
  UNION ALL
  SELECT tenant_id, lesson_id, place, new_note, actor_user_id, created_at FROM line
  UNION ALL
  SELECT l.tenant_id, l.id, 9223372036854775807, NULLIF(l.instructor_note, ''), NULL, l.instructor_note_updated_at
    FROM lessons l
   WHERE NULLIF(l.instructor_note, '') IS NOT NULL
      OR EXISTS (SELECT 1 FROM line WHERE line.lesson_id = l.id AND line.tenant_id = l.tenant_id AND line.place = 1)
), compared AS (
  SELECT t.*, lag(t.note) OVER (PARTITION BY t.tenant_id, t.lesson_id ORDER BY t.place) AS note_before
    FROM text_at t
)
SELECT c.tenant_id, c.lesson_id,
       row_number() OVER (PARTITION BY c.lesson_id ORDER BY c.place),
       c.note, c.written_by, c.written_at
  FROM compared c
  JOIN lessons l ON l.id = c.lesson_id AND l.tenant_id = c.tenant_id
 WHERE c.note IS DISTINCT FROM c.note_before;

CREATE FUNCTION lesson_note_versions_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'a version of a note is never deleted: TRUNCATE is not allowed';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM lessons WHERE id = NEW.lesson_id AND tenant_id = NEW.tenant_id) THEN
      RAISE EXCEPTION 'a version of a note belongs to a lesson of the same school';
    END IF;
    IF NEW.removed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a version of a note starts with its text';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    -- Only together with its lesson: then that row is gone already.
    IF EXISTS (SELECT 1 FROM lessons WHERE id = OLD.lesson_id) THEN
      RAISE EXCEPTION 'a version of a note is never deleted';
    END IF;
    RETURN OLD;
  END IF;
  -- The only UPDATE allowed: "text removed", once.
  IF OLD.removed_at IS NOT NULL OR OLD.note IS NULL OR NEW.removed_at IS NULL OR NEW.note IS NOT NULL
     OR (NEW.id, NEW.tenant_id, NEW.lesson_id, NEW.version, NEW.written_by, NEW.written_at)
        IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.lesson_id, OLD.version, OLD.written_by, OLD.written_at) THEN
    RAISE EXCEPTION 'a version of a note never changes: only its text can be removed, once';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER lesson_note_versions_guard
  BEFORE INSERT OR UPDATE OR DELETE ON lesson_note_versions
  FOR EACH ROW EXECUTE FUNCTION lesson_note_versions_guard();

CREATE TRIGGER lesson_note_versions_no_truncate
  BEFORE TRUNCATE ON lesson_note_versions
  FOR EACH STATEMENT EXECUTE FUNCTION lesson_note_versions_guard();

COMMIT;

-- Rollback note (manual - this repo has no down-migration tooling). Put the
-- code from before this migration back first: the new code writes to this table
-- with every note. Going back only with the code is enough, and loses nothing:
-- the table can stay, and the code puts the newest text right when it returns.
-- Dropping the table loses the older versions written since this migration
-- (audit_log no longer holds their text), and who removed a text and why. The
-- newest text of every lesson stays, in lessons.instructor_note:
--   BEGIN;
--   DROP TABLE IF EXISTS lesson_note_versions;
--   DROP FUNCTION IF EXISTS lesson_note_versions_guard();
--   DELETE FROM schema_migrations WHERE filename = '018_lesson_note_versions.sql';
--   COMMIT;
