-- Session cancellation (fix/session-tokens): every login token carries the
-- user's token_version as its `tv` claim, and authenticate() refuses any
-- token whose tv no longer matches this column. Bumping it (token_version =
-- token_version + 1) therefore cancels EVERY token that person holds, on
-- every device, immediately.
--
-- Per USER, not per membership: a login identity (email + password) is one
-- users row even when the person belongs to several schools, and logout /
-- password change / password reset are actions on that identity. Bumped by
-- logout, change-password, an admin password reset, and an owner/admin
-- deactivating, removing or re-roling a team member (see ARCHITECTURE.md
-- section 64).
--
-- DEFAULT 0 backfills every existing row. Tokens issued before this
-- migration carry no tv claim at all and are refused - everyone signs in
-- once after the deploy, expected.
ALTER TABLE users
  ADD COLUMN token_version integer NOT NULL DEFAULT 0;

-- Rollback note (manual - this repo has no down-migration tooling):
--   ALTER TABLE users DROP COLUMN IF EXISTS token_version;
--   DELETE FROM schema_migrations WHERE filename = '009_user_token_version.sql';
-- Only safe together with reverting the application code that reads it:
-- authenticate() selects this column on every request.
