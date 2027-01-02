-- Extra lessons after finishing (docs/ARCHITECTURE.md section 135): a student
-- who finished behind the wheel books again in a program of its own beside the
-- finished one. This column marks that program. Every program there is now is
-- an ordinary one, so it is false for all of them.
--
-- Only a column with a constant default: the rows are not rewritten and no
-- trigger fires. The old version of the app never names the column, so it goes
-- on reading and saving while the new one is deployed: what it saves is false.

BEGIN;

ALTER TABLE enrollments ADD COLUMN IF NOT EXISTS is_extra boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN enrollments.is_extra IS
  'Extra lessons after finishing behind the wheel: no required hours, no certificate, ends by itself. Set once, when a booking makes the program.';

COMMIT;

-- Rollback note (manual - this repo has no down-migration tooling):
-- Going back with the code alone is enough: leave the column where it is. The
-- old app then reads an extra program as an ordinary behind-the-wheel program
-- with 0 required hours, so look at these first:
--   SELECT id, student_id, status FROM enrollments WHERE is_extra;
-- To take the column away as well (this forgets which programs were extra; no
-- lesson, payment or program is removed):
--   ALTER TABLE enrollments DROP COLUMN is_extra;
--   DELETE FROM schema_migrations WHERE filename = '021_enrollments_is_extra.sql';
