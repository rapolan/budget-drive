-- Every calendar link is made new (docs/ARCHITECTURE.md section 93): the
-- address an instructor's calendar app reads from is cleared for everybody.
-- The old address answers 404 from then on; the instructor (Profile) or the
-- office (the instructor's window) makes a new one with the button that is
-- there. Google Calendar sync has its own tables and is not touched.
--
-- Only this column changes. update_instructors_updated_at would also move
-- updated_at, so that one trigger is off for this one statement.

BEGIN;

ALTER TABLE instructors DISABLE TRIGGER update_instructors_updated_at;
UPDATE instructors SET calendar_feed_token = NULL WHERE calendar_feed_token IS NOT NULL;
ALTER TABLE instructors ENABLE TRIGGER update_instructors_updated_at;

COMMIT;

-- Rollback note (manual - this repo has no down-migration tooling): the old
-- addresses can't be brought back, and nothing needs them. Going back with the
-- code alone is enough; a link made since then keeps working.
--   DELETE FROM schema_migrations WHERE filename = '020_renew_calendar_links.sql';
-- would clear every link once more at the next migrate.
