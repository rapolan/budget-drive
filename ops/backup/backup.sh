#!/bin/bash
# shellcheck source-path=SCRIPTDIR
# Nightly encrypted database backup (Railway cron service, ops/backup/).
#
#   1. ping Healthchecks.io /start
#   2. check pg_dump and the server are both PostgreSQL 18, then pg_dump
#      over Railway's private network
#   3. check the dump (minimum size, pg_restore --list, core tables present,
#      whole archive readable to the end)
#   4. encrypt with age to a PUBLIC key (the private key is never here)
#   5. upload to R2: daily/YYYY-MM-DD.dump.age, plus monthly/YYYY-MM.dump.age
#      on the 1st (dates in America/Los_Angeles)
#   6. delete the local files
#   7. ping Healthchecks.io (success, or /fail with the failed step's name)
#
# Logging rule: this script prints only "started", the dump size, uploaded
# key names, and "finished" / "FAILED at step X". It never prints a
# variable's value, a connection string, a URL, or anything read from the
# database. Tools' own error output is discarded for the same reason, because
# pg_dump and rclone errors can echo hosts, endpoints and bucket names.
#
# Variables (Railway, this service only):
#   DATABASE_URL           reference to the Postgres service's PRIVATE url
#   R2_ENDPOINT            https://<account id>.r2.cloudflarestorage.com
#   R2_ACCESS_KEY_ID       R2 token limited to the backup bucket
#   R2_SECRET_ACCESS_KEY
#   R2_BUCKET              bucket name
#   BACKUP_AGE_RECIPIENT   age public key (age1...)
#   HEALTHCHECK_URL        https://hc-ping.com/<uuid>
#   BACKUP_MIN_BYTES       optional, default below
#
# Test-only switches (never set on Railway; the CI job uses them):
#   RCLONE_CONFIG_R2_TYPE  if already set, the R2_* variables are not
#                          required and the preset rclone remote is used
#                          (CI points it at a local folder)
#   BACKUP_NOW_EPOCH       pretend "now" is this Unix time, for file naming
#                          only; logged loudly when used

set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$SCRIPT_DIR/lib.sh"

readonly EXPECTED_PG_MAJOR=18
# The schema alone (all migrations, no rows) dumps to about 270 KB, so a
# real BDP dump is always above this; an empty or badly cut-off file is below.
readonly DEFAULT_MIN_BYTES=102400

STEP="setup"
WORK=""

log() {
  printf '%s backup: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

# ping_hc SUFFIX [BODY] - best effort. A Healthchecks.io outage must never
# stop a backup; a missing success ping raises the alert on its own.
ping_hc() {
  local suffix="$1" body="${2:-}" name="${1#/}"
  [ -n "${HEALTHCHECK_URL:-}" ] || return 0
  [ -n "$name" ] || name="success"
  if ! curl -fsS -m 10 --retry 3 --retry-max-time 30 -o /dev/null \
      --data-raw "$body" "${HEALTHCHECK_URL}${suffix}" >/dev/null 2>&1; then
    log "warning: health check ping ($name) did not go through"
  fi
}

cleanup() {
  if [ -n "$WORK" ] && [ -d "$WORK" ]; then
    rm -f "$WORK/db.dump" "$WORK/db.dump.age" "$WORK/toc.txt"
    rmdir "$WORK" 2>/dev/null || rm -rf "$WORK"
  fi
}

on_exit() {
  local rc=$?
  trap - EXIT
  cleanup
  if [ "$rc" -ne 0 ]; then
    log "FAILED at step: $STEP (exit $rc)"
    ping_hc /fail "backup failed at step: $STEP"
  fi
  exit "$rc"
}
trap on_exit EXIT
trap 'exit 143' TERM INT

fail() {
  # $1 = short reason, safe to log (never a value)
  log "error: $1"
  exit 1
}

require_var() {
  local name="$1"
  [ -n "${!name:-}" ] || fail "required variable $name is not set"
}

# --- step: config ----------------------------------------------------------
STEP="config"
require_var HEALTHCHECK_URL
require_var DATABASE_URL
require_var R2_BUCKET
require_var BACKUP_AGE_RECIPIENT
case "$BACKUP_AGE_RECIPIENT" in
  age1*) ;;
  *) fail "BACKUP_AGE_RECIPIENT is not an age public key (must start with age1)" ;;
esac
case "$DATABASE_URL" in
  *proxy.rlwy.net*) fail "DATABASE_URL points at the PUBLIC proxy; use the private DATABASE_URL reference" ;;
esac
MIN_BYTES="${BACKUP_MIN_BYTES:-$DEFAULT_MIN_BYTES}"
case "$MIN_BYTES" in
  ''|*[!0-9]*) fail "BACKUP_MIN_BYTES must be a whole number" ;;
esac

if [ -z "${RCLONE_CONFIG_R2_TYPE:-}" ]; then
  require_var R2_ENDPOINT
  require_var R2_ACCESS_KEY_ID
  require_var R2_SECRET_ACCESS_KEY
  export RCLONE_CONFIG_R2_TYPE="s3"
  export RCLONE_CONFIG_R2_PROVIDER="Cloudflare"
  export RCLONE_CONFIG_R2_ENDPOINT="$R2_ENDPOINT"
  export RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
  export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
  # The token is limited to one bucket and cannot create buckets.
  export RCLONE_CONFIG_R2_NO_CHECK_BUCKET="true"
fi
# No rclone config file is used or needed; the remote "r2" comes from the
# RCLONE_CONFIG_R2_* environment variables above.
export PGCONNECT_TIMEOUT=20

if [ -n "${BACKUP_NOW_EPOCH:-}" ]; then
  log "TEST CLOCK: BACKUP_NOW_EPOCH is set; file names use a pretend date"
  NOW_EPOCH="$BACKUP_NOW_EPOCH"
else
  NOW_EPOCH="$(date -u +%s)"
fi
mapfile -t KEYS < <(backup_keys "$NOW_EPOCH")
[ "${#KEYS[@]}" -ge 1 ] || fail "could not work out the backup file name"

log "started"
ping_hc /start

WORK="$(mktemp -d "${TMPDIR:-/tmp}/bdp-backup.XXXXXX")"
DUMP="$WORK/db.dump"
ENC="$WORK/db.dump.age"

# --- step: version ---------------------------------------------------------
STEP="version-check"
client_major="$(pg_major_from_version "$(pg_dump --version 2>/dev/null || true)")"
[ "$client_major" = "$EXPECTED_PG_MAJOR" ] \
  || fail "pg_dump is major version ${client_major:-unknown}, expected $EXPECTED_PG_MAJOR"

STEP="connect"
server_num="$(psql -X -A -t -v ON_ERROR_STOP=1 --dbname="$DATABASE_URL" \
  -c 'SHOW server_version_num' 2>/dev/null)" \
  || fail "database unreachable or login refused"
case "$server_num" in
  ''|*[!0-9]*) fail "database did not report a version" ;;
esac
STEP="version-check"
server_major=$(( server_num / 10000 ))
[ "$server_major" = "$EXPECTED_PG_MAJOR" ] \
  || fail "database server is major version $server_major, expected $EXPECTED_PG_MAJOR"

# A BDP database that has been migrated and set up has at least one applied
# migration, one school and one login linked to it (the owner made by
# bootstrap:tenant). Anything less is the wrong DATABASE_URL or a fresh empty
# Postgres. Students are NOT required: a school that has just gone live has
# none yet, and production never gets placeholder data. Counts are not logged.
STEP="sanity"
has_rows="$(psql -X -A -t -v ON_ERROR_STOP=1 --dbname="$DATABASE_URL" \
  -c 'SELECT (EXISTS (SELECT 1 FROM schema_migrations)), (EXISTS (SELECT 1 FROM tenants)) AND (EXISTS (SELECT 1 FROM user_tenant_memberships))' 2>/dev/null)" \
  || fail "core tables missing (is DATABASE_URL the BDP database?)"
case "$has_rows" in
  t\|t) ;;
  f\|*) fail "database has no applied migrations" ;;
  *) fail "database has no school or no users" ;;
esac

# --- step: dump ------------------------------------------------------------
STEP="dump"
pg_dump --format=custom --no-owner --no-privileges \
  --dbname="$DATABASE_URL" --file="$DUMP" >/dev/null 2>&1 \
  || fail "pg_dump did not complete"

# --- step: check -----------------------------------------------------------
STEP="check"
[ -f "$DUMP" ] || fail "dump file missing"
dump_bytes="$(stat -c %s "$DUMP")"
log "dump size: $dump_bytes bytes"
[ "$dump_bytes" -ge "$MIN_BYTES" ] \
  || fail "dump is smaller than the minimum ($MIN_BYTES bytes)"
pg_restore --list "$DUMP" >"$WORK/toc.txt" 2>/dev/null \
  || fail "pg_restore --list could not read the dump"
for table in schema_migrations tenants students payments certificates; do
  grep -Eq "TABLE DATA public ${table}( |\$)" "$WORK/toc.txt" \
    || fail "dump has no data section for a core table"
done
rm -f "$WORK/toc.txt"
# --list reads the table of contents, not the data. Reading the whole
# archive (output thrown away) proves every data block is present and
# decompresses, so damaged data inside a full-size file fails here.
pg_restore --file=/dev/null "$DUMP" >/dev/null 2>&1 \
  || fail "dump could not be read to the end"

# --- step: encrypt ---------------------------------------------------------
STEP="encrypt"
age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" --output "$ENC" "$DUMP" \
  >/dev/null 2>&1 || fail "age encryption failed"
# The unencrypted dump is not needed past this point.
rm -f "$DUMP"
[ "$(head -c 21 "$ENC")" = "age-encryption.org/v1" ] \
  || fail "encrypted file does not look like an age file"
enc_bytes="$(stat -c %s "$ENC")"

# --- step: upload ----------------------------------------------------------
STEP="upload"
for key in "${KEYS[@]}"; do
  rclone copyto "$ENC" "r2:${R2_BUCKET}/${key}" \
    --ignore-times --retries 3 --low-level-retries 3 \
    --contimeout 20s --timeout 5m --quiet >/dev/null 2>&1 \
    || fail "upload did not complete"
  remote_bytes="$(rclone size --json "r2:${R2_BUCKET}/${key}" 2>/dev/null \
    | sed -n 's/.*"bytes":\([0-9][0-9]*\).*/\1/p')" \
    || fail "could not read back the uploaded file"
  [ "$remote_bytes" = "$enc_bytes" ] \
    || fail "uploaded file size does not match"
  log "uploaded $key"
done

# --- step: cleanup ---------------------------------------------------------
STEP="cleanup"
cleanup
WORK=""

STEP="done"
log "finished"
ping_hc "" "ok, ${dump_bytes} bytes"
