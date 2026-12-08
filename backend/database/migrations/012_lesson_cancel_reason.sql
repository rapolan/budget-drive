-- Why a lesson was cancelled (fix/permissions-pr-b, docs/ARCHITECTURE.md §71).
--
-- An instructor cancelling their own lesson must now say why:
--   'student_requested'    - the student asked to cancel: today's late-cancel
--                            rule applies (a fee flag inside the fee window);
--   'instructor_or_school' - the instructor or the school cancelled: never a
--                            fee flag.
-- The reason is kept on the lesson so the student's Lesson History shows it.
--
-- Nullable on purpose:
--   * every lesson cancelled before this migration stays NULL (no backfill -
--     the reason was never asked);
--   * an owner/admin/staff cancel is unchanged and is not asked for a reason,
--     so it stays NULL (it may send one; the same two values then apply);
--   * a lesson that is not cancelled has no cancel reason - the service
--     clears it when a cancelled lesson is corrected to completed/no-show.
-- Same closed-list pattern as time_off reasons (§59): the list must match
-- backend/src/utils/cancelReasons.ts and frontend/src/utils/cancelReasons.ts
-- (cancelReasons.test.ts checks all three).

ALTER TABLE lessons
  ADD COLUMN cancel_reason text;

ALTER TABLE lessons
  ADD CONSTRAINT lessons_cancel_reason_check
    CHECK (cancel_reason IS NULL OR cancel_reason IN ('student_requested', 'instructor_or_school'));

-- Rollback note (manual - this repo has no down-migration tooling):
--   ALTER TABLE lessons DROP CONSTRAINT IF EXISTS lessons_cancel_reason_check;
--   ALTER TABLE lessons DROP COLUMN IF EXISTS cancel_reason;
--   DELETE FROM schema_migrations WHERE filename = '012_lesson_cancel_reason.sql';
-- Dropping the column loses why each lesson was cancelled.
