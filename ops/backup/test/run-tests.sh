#!/bin/bash
# CI dry run and failure tests for the nightly backup image (ops/backup/).
#
# Uses ONLY: the CI job's throwaway Postgres (seeded test data), a test age
# key generated here, a local folder standing in for R2, and a local HTTP
# receiver standing in for Healthchecks.io. No real secrets, no Railway, no R2,
# no internet (beyond the image/package pulls done before this runs).
#
# Usage: run-tests.sh IMAGE_TAG
# Needs: CI_PG_PASSWORD (the CI Postgres password), docker, python3.
# Expects databases bdp_src (migrated + seeded) and bdp_schema (migrated only)
# to exist already (the CI job creates them with npm run migrate / seed).

set -euo pipefail

IMAGE="${1:?usage: run-tests.sh IMAGE_TAG}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
: "${CI_PG_PASSWORD:?CI_PG_PASSWORD must be set}"

PG_BASE="postgres://postgres:${CI_PG_PASSWORD}@127.0.0.1:5432"
HC_PORT=8099
HC_ID="00000000-test-only-ping-id"
HC_URL="http://127.0.0.1:${HC_PORT}/ping/${HC_ID}"
FAKE_R2_SECRET="test-only-fake-r2-secret-value"

OUT="$(mktemp -d)"
chmod 777 "$OUT"
mkdir -p "$OUT/r2" "$OUT/tmp" "$OUT/key" "$OUT/logs"
chmod 777 "$OUT/r2" "$OUT/tmp" "$OUT/key"
HC_LOG="$OUT/hc.log"
: > "$HC_LOG"

python3 "$HERE/hc_receiver.py" "$HC_PORT" "$HC_LOG" &
HC_PID=$!
cleanup_all() {
  kill "$HC_PID" 2>/dev/null || true
  docker rm -f bdp-pg17 >/dev/null 2>&1 || true
}
trap cleanup_all EXIT

PASS=0
FAILURES=0
pass() { PASS=$((PASS + 1)); echo "  PASS  $*"; }
bad()  { FAILURES=$((FAILURES + 1)); echo "  FAIL  $*"; }
# expect LABEL CMD... -> PASS if CMD succeeds; refute -> PASS if it fails.
expect() { local label="$1"; shift; if "$@"; then pass "$label"; else bad "$label"; fi; }
refute() { local label="$1"; shift; if "$@"; then bad "$label"; else pass "$label"; fi; }
log_has() { grep -q -- "$2" "$OUT/logs/$1.log"; }   # log_has RUN PATTERN
hc_has()  { grep -q -- "$1" "$HC_LOG"; }             # hc_has PATTERN
rc_is()   { [ "$RC" -eq "$1" ]; }

# Run a tool from the backup image (psql, pg_restore, age, ...) with $OUT at /work.
tool() {
  local entry="$1"; shift
  docker run --rm --network host -v "$OUT:/work" --entrypoint "$entry" "$IMAGE" "$@"
}
# Files the backup writes are owned by the image's non-root user with
# umask 077, so the runner reads, tests and removes them through the image.
r2_exists() { tool test -f "/work/r2/bdp-backups/$1"; }
root_rm() { docker run --rm -v "$OUT:/work" --user 0 --entrypoint rm "$IMAGE" -rf "/work/$1"; }

# Wait for the receiver.
for _ in $(seq 1 50); do
  curl -fsS "http://127.0.0.1:${HC_PORT}/ready" >/dev/null 2>&1 && break
  sleep 0.1
done
: > "$HC_LOG"

echo "== Image"
size_bytes="$(docker image inspect "$IMAGE" --format '{{.Size}}')"
echo "  image size: $size_bytes bytes ($(( size_bytes / 1024 / 1024 )) MiB)"
echo "  installed packages (apk info -v; pinned series in ops/backup/Dockerfile):"
tool sh -c 'apk info -v 2>/dev/null | sort' | sed 's/^/  | /'
tool pg_dump --version
tool psql --version
tool age --version
tool rclone version | sed -n 1p
tool curl --version | sed -n 1p

echo "== Test key (generated now, thrown away with the runner)"
tool age-keygen -o /work/key/test.key 2>/dev/null
PUB="$(tool age-keygen -y /work/key/test.key)"
echo "  test public key: $PUB"

# Text that must never appear in any backup log.
TENANT_NAME="$(tool psql -X -A -t --dbname="$PG_BASE/bdp_src" -c 'SELECT name FROM tenants ORDER BY name LIMIT 1')"
STUDENT_NAME="$(tool psql -X -A -t --dbname="$PG_BASE/bdp_src" -c "SELECT first_name || ' ' || last_name FROM students WHERE first_name IS NOT NULL AND last_name IS NOT NULL ORDER BY last_name, first_name LIMIT 1")"
FORBIDDEN=("$CI_PG_PASSWORD" "postgres://" "127.0.0.1:5432" "$HC_ID" "$FAKE_R2_SECRET" "$TENANT_NAME" "$STUDENT_NAME")

# run_backup NAME [docker args...] - runs the image's real entrypoint.
# Later -e flags override the defaults below.
RC=0
run_backup() {
  local name="$1"; shift
  : > "$HC_LOG"
  root_rm tmp; mkdir -p "$OUT/tmp"; chmod 777 "$OUT/tmp"
  set +e
  docker run --rm --network host \
    -v "$OUT/tmp:/tmp" -v "$OUT/r2:/fake-r2" \
    -e DATABASE_URL="$PG_BASE/bdp_src" \
    -e RCLONE_CONFIG_R2_TYPE=local \
    -e R2_BUCKET=/fake-r2/bdp-backups \
    -e BACKUP_AGE_RECIPIENT="$PUB" \
    -e HEALTHCHECK_URL="$HC_URL" \
    "$@" "$IMAGE" >"$OUT/logs/$name.log" 2>&1
  RC=$?
  set -e
  echo "  --- log: $name (exit $RC)"
  sed 's/^/  | /' "$OUT/logs/$name.log"
  echo "  --- pings received:"
  sed "s#${HC_ID}#<test-id>#; s/^/  | /" "$HC_LOG"
}

check_no_secrets() {
  local name="$1" s
  for s in "${FORBIDDEN[@]}"; do
    [ -n "$s" ] || continue
    if grep -qF -- "$s" "$OUT/logs/$name.log"; then
      bad "$name: log contains forbidden text"
      return
    fi
  done
  pass "$name: log has no secret, URL or database content"
}

check_workdir_empty() {
  local name="$1"
  if [ -z "$(ls -A "$OUT/tmp")" ]; then
    pass "$name: no dump or encrypted file left behind"
  else
    bad "$name: files left in the work dir: $(ls -A "$OUT/tmp")"
  fi
}

expect_failure() {
  local name="$1" step="$2"
  if [ "$RC" -ne 0 ]; then pass "$name: non-zero exit ($RC)"; else bad "$name: exit 0, expected failure"; fi
  if grep -q "FAILED at step: $step " "$OUT/logs/$name.log"; then pass "$name: failed at step '$step'"; else bad "$name: did not fail at step '$step'"; fi
  if grep -q "^POST /ping/${HC_ID}/fail backup failed at step: $step$" "$HC_LOG"; then pass "$name: /fail ping sent with the step name"; else bad "$name: no /fail ping"; fi
  if grep -q "^POST /ping/${HC_ID} ok" "$HC_LOG"; then bad "$name: success ping sent on a failure"; else pass "$name: no success ping"; fi
  check_workdir_empty "$name"
  check_no_secrets "$name"
}

table_counts() {
  tool psql -X -A -t -F ' ' --dbname="$PG_BASE/$1" -c "
    SELECT table_name,
           (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name"
}

LA_TODAY="$(TZ=America/Los_Angeles date +%Y-%m-%d)"
LA_DOM="$(TZ=America/Los_Angeles date +%d)"

echo
echo "== 1. Dry run: dump -> check -> encrypt -> upload (local folder) -> decrypt -> restore -> compare"
schema_bytes="$(tool sh -c "pg_dump --format=custom --no-owner --no-privileges --dbname='$PG_BASE/bdp_schema' | wc -c")"
echo "  for reference: migrated-but-empty database dumps to $schema_bytes bytes"
run_backup dry-run
expect "dry-run: exit 0" rc_is 0
expect "dry-run: logged 'started'" log_has dry-run "backup: started"
expect "dry-run: logged the dump size" log_has dry-run "backup: dump size: [0-9]* bytes"
expect "dry-run: uploaded daily/${LA_TODAY}.dump.age (LA date)" log_has dry-run "backup: uploaded daily/${LA_TODAY}.dump.age"
if [ "$LA_DOM" = "01" ]; then
  expect "dry-run: monthly copy on the 1st" log_has dry-run "uploaded monthly/"
else
  refute "dry-run: no monthly copy (not the 1st)" log_has dry-run "uploaded monthly/"
fi
expect "dry-run: logged 'finished'" log_has dry-run "backup: finished"
expect "dry-run: /start ping" hc_has "^POST /ping/${HC_ID}/start "
expect "dry-run: success ping" hc_has "^POST /ping/${HC_ID} ok, [0-9]* bytes$"
refute "dry-run: no /fail ping" hc_has "/fail"
check_workdir_empty dry-run
check_no_secrets dry-run

ENC_FILE="/work/r2/bdp-backups/daily/${LA_TODAY}.dump.age"
is_age_file() { [ "$(tool head -c 21 "$ENC_FILE")" = "age-encryption.org/v1" ]; }
expect "uploaded file is an age file" is_age_file
if [ -z "$STUDENT_NAME" ] || [ -z "$TENANT_NAME" ]; then
  bad "test data has no tenant or student name to search for"
fi
if tool grep -qa "PGDMP" "$ENC_FILE" || tool grep -qaF "$STUDENT_NAME" "$ENC_FILE"; then
  bad "uploaded file contains readable dump data"
else
  pass "uploaded file has no readable dump data"
fi

tool age --decrypt --identity /work/key/test.key --output /work/restored.dump "/work/r2/bdp-backups/daily/${LA_TODAY}.dump.age"
pass "decrypted with the test private key"
tool psql -X -q --dbname="$PG_BASE/postgres" -c "DROP DATABASE IF EXISTS bdp_restore" -c "CREATE DATABASE bdp_restore"
if tool pg_restore --no-owner --no-privileges --exit-on-error --dbname="$PG_BASE/bdp_restore" /work/restored.dump; then
  pass "pg_restore (v18) into a scratch database"
else
  bad "pg_restore failed"
fi
root_rm restored.dump
table_counts bdp_src > "$OUT/counts-src.txt"
table_counts bdp_restore > "$OUT/counts-restore.txt"
echo "  row counts (source = restored):"
paste -d' ' "$OUT/counts-src.txt" <(cut -d' ' -f2 "$OUT/counts-restore.txt") \
  | awk '{ printf "  | %-40s %8s %8s %s\n", $1, $2, $3, ($2==$3 ? "" : "<-- DIFFERENT") }'
if diff -q "$OUT/counts-src.txt" "$OUT/counts-restore.txt" >/dev/null; then
  pass "row counts match in all $(wc -l < "$OUT/counts-src.txt") tables"
else
  bad "row counts differ"
fi

echo
echo "== 1b. Go-live database: migrated, one school + its owner, zero students -> backup passes"
# The shape production has on go-live day (docs/OPERATIONS.md §7 Part 3):
# all migrations, one tenant, one user with an owner membership, nothing else.
GOLIVE_SCHOOL="Go-Live Test School"
GOLIVE_OWNER="owner@golive-test.invalid"
FORBIDDEN+=("$GOLIVE_SCHOOL" "$GOLIVE_OWNER")
GOLIVE_SQL="WITH t AS (INSERT INTO tenants (name, slug, email) VALUES ('$GOLIVE_SCHOOL', 'golive-test', 'office@golive-test.invalid') RETURNING id),
     u AS (INSERT INTO users (email, password_hash, full_name) VALUES ('$GOLIVE_OWNER', repeat('x', 60), 'Golive Owner') RETURNING id)
INSERT INTO user_tenant_memberships (user_id, tenant_id, role, status, accepted_at) SELECT u.id, t.id, 'owner', 'active', now() FROM t, u"
tool psql -X -q --dbname="$PG_BASE/postgres" -c "DROP DATABASE IF EXISTS bdp_golive" -c "CREATE DATABASE bdp_golive TEMPLATE bdp_schema"
tool psql -X -q -v ON_ERROR_STOP=1 --dbname="$PG_BASE/bdp_golive" -c "$GOLIVE_SQL"
golive_counts="$(tool psql -X -A -t -F ' ' --dbname="$PG_BASE/bdp_golive" -c "SELECT (SELECT count(*) FROM schema_migrations), (SELECT count(*) FROM tenants), (SELECT count(*) FROM user_tenant_memberships), (SELECT count(*) FROM students)")"
echo "  source counts (migrations schools memberships students): $golive_counts"
golive_shape_ok() {
  local migrations schools memberships students
  read -r migrations schools memberships students <<<"$golive_counts"
  [ "$migrations" -ge 1 ] && [ "$schools" = 1 ] && [ "$memberships" = 1 ] && [ "$students" = 0 ]
}
expect "golive: source has migrations, 1 school, 1 membership, 0 students" golive_shape_ok

GOLIVE_KEY="daily/2030-06-15.dump.age"
run_backup golive -e DATABASE_URL="$PG_BASE/bdp_golive" -e BACKUP_NOW_EPOCH="$(date -u -d 2030-06-15T10:00:00Z +%s)"
expect "golive: exit 0" rc_is 0
expect "golive: passed the sanity step (logged the dump size)" log_has golive "backup: dump size: [0-9]* bytes"
expect "golive: uploaded $GOLIVE_KEY" log_has golive "backup: uploaded $GOLIVE_KEY"
expect "golive: logged 'finished'" log_has golive "backup: finished"
expect "golive: success ping" hc_has "^POST /ping/${HC_ID} ok, [0-9]* bytes$"
refute "golive: no /fail ping" hc_has "/fail"
check_workdir_empty golive
check_no_secrets golive

# The default minimum size (backup.sh DEFAULT_MIN_BYTES) must sit well below
# a go-live dump, or the first night after go-live fails at 'check'.
golive_bytes="$(sed -n 's/.*backup: dump size: \([0-9][0-9]*\) bytes.*/\1/p' "$OUT/logs/golive.log")"
min_bytes="$(docker run --rm --entrypoint sh "$IMAGE" -c "sed -n 's/^readonly DEFAULT_MIN_BYTES=\([0-9][0-9]*\)$/\1/p' /opt/backup/backup.sh")"
echo "  go-live dump: ${golive_bytes:-?} bytes; default minimum: ${min_bytes:-?} bytes"
golive_above_min() { [ -n "$golive_bytes" ] && [ -n "$min_bytes" ] && [ "$golive_bytes" -ge $(( min_bytes * 2 )) ]; }
expect "golive: dump is at least twice the default minimum size" golive_above_min

tool age --decrypt --identity /work/key/test.key --output /work/golive.dump "/work/r2/bdp-backups/$GOLIVE_KEY"
tool psql -X -q --dbname="$PG_BASE/postgres" -c "DROP DATABASE IF EXISTS bdp_golive_restore" -c "CREATE DATABASE bdp_golive_restore"
if tool pg_restore --no-owner --no-privileges --exit-on-error --dbname="$PG_BASE/bdp_golive_restore" /work/golive.dump; then
  pass "golive: decrypted file restores"
else
  bad "golive: restore failed"
fi
root_rm golive.dump
table_counts bdp_golive > "$OUT/counts-golive-src.txt"
table_counts bdp_golive_restore > "$OUT/counts-golive-restore.txt"
if diff -q "$OUT/counts-golive-src.txt" "$OUT/counts-golive-restore.txt" >/dev/null; then
  pass "golive: row counts match in all $(wc -l < "$OUT/counts-golive-src.txt") tables (students = 0)"
else
  bad "golive: row counts differ after restore"
fi

echo
echo "== 2. LA-date naming and the monthly copy"
check_keys() {
  local utc="$1" expected="$2" epoch got
  epoch="$(date -u -d "$utc" +%s)"
  got="$(docker run --rm --entrypoint bash "$IMAGE" -c ". /opt/backup/lib.sh; backup_keys $epoch" | paste -sd' ' -)"
  if [ "$got" = "$expected" ]; then pass "$utc -> $got"; else bad "$utc -> '$got', expected '$expected'"; fi
}
check_keys "2026-12-01T00:30:00Z" "daily/2026-11-30.dump.age"                              # just after midnight UTC: still Nov 30 in LA
check_keys "2026-12-01T07:59:59Z" "daily/2026-11-30.dump.age"                              # 23:59:59 PST
check_keys "2026-12-01T08:00:00Z" "daily/2026-12-01.dump.age monthly/2026-12.dump.age"     # 00:00 PST on the 1st
check_keys "2026-12-01T10:00:00Z" "daily/2026-12-01.dump.age monthly/2026-12.dump.age"     # the scheduled run, winter (02:00 PST)
check_keys "2026-12-02T10:00:00Z" "daily/2026-12-02.dump.age"
check_keys "2027-01-01T00:05:00Z" "daily/2026-12-31.dump.age"                              # New Year in UTC, not yet in LA
check_keys "2027-01-01T10:00:00Z" "daily/2027-01-01.dump.age monthly/2027-01.dump.age"
check_keys "2027-07-01T06:59:59Z" "daily/2027-06-30.dump.age"                              # 23:59:59 PDT
check_keys "2027-07-01T07:00:00Z" "daily/2027-07-01.dump.age monthly/2027-07.dump.age"     # 00:00 PDT on the 1st
check_keys "2027-07-01T10:00:00Z" "daily/2027-07-01.dump.age monthly/2027-07.dump.age"     # the scheduled run, summer (03:00 PDT)
check_keys "2027-03-14T10:00:00Z" "daily/2027-03-14.dump.age"                              # spring-forward day
check_keys "2026-11-01T10:00:00Z" "daily/2026-11-01.dump.age monthly/2026-11.dump.age"     # fall-back day, also the 1st

echo "  -- full runs with a pretend clock (BACKUP_NOW_EPOCH):"
run_backup clock-utc-midnight -e BACKUP_NOW_EPOCH="$(date -u -d 2026-12-01T00:30:00Z +%s)"
expect "00:30 UTC Dec 1: exit 0" rc_is 0
expect "00:30 UTC Dec 1: uploaded daily/2026-11-30" log_has clock-utc-midnight "uploaded daily/2026-11-30.dump.age"
refute "00:30 UTC Dec 1: no monthly copy" log_has clock-utc-midnight "uploaded monthly/"
expect "00:30 UTC Dec 1: daily/2026-11-30.dump.age is in the bucket" r2_exists daily/2026-11-30.dump.age
refute "00:30 UTC Dec 1: no monthly/2026-12.dump.age in the bucket" r2_exists monthly/2026-12.dump.age
run_backup clock-first-of-month -e BACKUP_NOW_EPOCH="$(date -u -d 2027-01-01T10:00:00Z +%s)"
expect "10:00 UTC Jan 1: exit 0" rc_is 0
expect "10:00 UTC Jan 1: uploaded daily/2027-01-01" log_has clock-first-of-month "uploaded daily/2027-01-01.dump.age"
expect "10:00 UTC Jan 1: uploaded monthly/2027-01" log_has clock-first-of-month "uploaded monthly/2027-01.dump.age"
expect "10:00 UTC Jan 1: both files are in the bucket" r2_exists monthly/2027-01.dump.age
expect "pretend clock is announced in the log" log_has clock-first-of-month "TEST CLOCK"

echo
echo "== 3. Failures: each must exit non-zero, send /fail with the step, leave no files"

echo "  -- database unreachable"
run_backup fail-db-unreachable -e DATABASE_URL="postgres://postgres:${CI_PG_PASSWORD}@127.0.0.1:5999/bdp_src"
expect_failure fail-db-unreachable connect

echo "  -- empty database (no tables at all)"
tool psql -X -q --dbname="$PG_BASE/postgres" -c "DROP DATABASE IF EXISTS bdp_empty" -c "CREATE DATABASE bdp_empty"
run_backup fail-db-empty -e DATABASE_URL="$PG_BASE/bdp_empty"
expect_failure fail-db-empty sanity
expect "fail-db-empty: reason is missing tables" log_has fail-db-empty "error: core tables missing"

echo "  -- migrated database with zero schools"
run_backup fail-db-no-school -e DATABASE_URL="$PG_BASE/bdp_schema"
expect_failure fail-db-no-school sanity
expect "fail-db-no-school: reason is no school or no users" log_has fail-db-no-school "error: database has no school or no users"

echo "  -- migrated database with a school but no users"
tool psql -X -q --dbname="$PG_BASE/postgres" -c "DROP DATABASE IF EXISTS bdp_no_users" -c "CREATE DATABASE bdp_no_users TEMPLATE bdp_schema"
tool psql -X -q -v ON_ERROR_STOP=1 --dbname="$PG_BASE/bdp_no_users" \
  -c "INSERT INTO tenants (name, slug, email) VALUES ('$GOLIVE_SCHOOL', 'golive-test', 'office@golive-test.invalid')"
run_backup fail-db-no-users -e DATABASE_URL="$PG_BASE/bdp_no_users"
expect_failure fail-db-no-users sanity
expect "fail-db-no-users: reason is no school or no users" log_has fail-db-no-users "error: database has no school or no users"

echo "  -- school and owner present, but no applied migrations recorded"
tool psql -X -q --dbname="$PG_BASE/postgres" -c "DROP DATABASE IF EXISTS bdp_no_migrations" -c "CREATE DATABASE bdp_no_migrations TEMPLATE bdp_golive"
tool psql -X -q -v ON_ERROR_STOP=1 --dbname="$PG_BASE/bdp_no_migrations" -c "DELETE FROM schema_migrations"
run_backup fail-db-no-migrations -e DATABASE_URL="$PG_BASE/bdp_no_migrations"
expect_failure fail-db-no-migrations sanity
expect "fail-db-no-migrations: reason is no applied migrations" log_has fail-db-no-migrations "error: database has no applied migrations"

mkfake() { # mkfake DIR SOURCE -> DIR/pg_dump
  mkdir -p "$OUT/$1"; cp "$HERE/$2" "$OUT/$1/pg_dump"; chmod 755 "$OUT/$1/pg_dump"
}
FAKE_PATH="/fakebin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

echo "  -- pg_dump 'succeeds' but the dump file is empty"
mkfake fake-empty fake-pg-dump-empty.sh
run_backup fail-dump-empty -v "$OUT/fake-empty:/fakebin:ro" -e PATH="$FAKE_PATH"
expect_failure fail-dump-empty check

echo "  -- dump is big enough but not a real dump"
mkfake fake-garbage fake-pg-dump-garbage.sh
run_backup fail-dump-garbage -v "$OUT/fake-garbage:/fakebin:ro" -e PATH="$FAKE_PATH"
expect_failure fail-dump-garbage check

echo "  -- real dump cut off part-way"
mkfake fake-truncated fake-pg-dump-truncated.sh
run_backup fail-dump-truncated -v "$OUT/fake-truncated:/fakebin:ro" -e PATH="$FAKE_PATH"
expect_failure fail-dump-truncated check

echo "  -- real dump with damaged data in the middle (size and table of contents fine)"
mkfake fake-corrupt fake-pg-dump-corrupt.sh
run_backup fail-dump-corrupt -v "$OUT/fake-corrupt:/fakebin:ro" -e PATH="$FAKE_PATH"
expect_failure fail-dump-corrupt check
expect "fail-dump-corrupt: caught by the full read (passed size and --list)" log_has fail-dump-corrupt "could not be read to the end"

echo "  -- encryption has no recipient"
run_backup fail-no-recipient -e BACKUP_AGE_RECIPIENT=
expect_failure fail-no-recipient config

echo "  -- encryption recipient is not a valid key"
run_backup fail-bad-recipient -e BACKUP_AGE_RECIPIENT=age1thisisnotarealkey
expect_failure fail-bad-recipient encrypt

echo "  -- upload fails: storage endpoint unreachable (real S3 code path)"
run_backup fail-upload-s3 -e RCLONE_CONFIG_R2_TYPE= \
  -e R2_ENDPOINT=http://127.0.0.1:9 -e R2_ACCESS_KEY_ID=test-only-key-id \
  -e R2_SECRET_ACCESS_KEY="$FAKE_R2_SECRET" -e R2_BUCKET=bdp-backups-test
expect_failure fail-upload-s3 upload

echo "  -- upload fails: destination not writable"
run_backup fail-upload-denied -e R2_BUCKET=/sbin/not-writable
expect_failure fail-upload-denied upload

echo "  -- pg_dump is not version 18"
mkfake fake-v17 fake-pg-dump-v17.sh
run_backup fail-pg-dump-v17 -v "$OUT/fake-v17:/fakebin:ro" -e PATH="$FAKE_PATH"
expect_failure fail-pg-dump-v17 version-check

echo "  -- database server is not version 18"
docker run -d --name bdp-pg17 -e POSTGRES_PASSWORD="$CI_PG_PASSWORD" -p 5417:5432 postgres:17-alpine >/dev/null
for _ in $(seq 1 60); do
  tool psql -X -A -t --dbname="postgres://postgres:${CI_PG_PASSWORD}@127.0.0.1:5417/postgres" -c 'SELECT 1' >/dev/null 2>&1 && break
  sleep 1
done
run_backup fail-server-v17 -e DATABASE_URL="postgres://postgres:${CI_PG_PASSWORD}@127.0.0.1:5417/postgres"
expect_failure fail-server-v17 version-check

echo "  -- DATABASE_URL is the public proxy address (refused before connecting)"
run_backup fail-public-url -e DATABASE_URL="postgresql://postgres:${CI_PG_PASSWORD}@example.proxy.rlwy.net:12345/railway"
expect_failure fail-public-url config

echo
echo "== 4. Healthchecks.io down does not stop the backup"
run_backup hc-down -e HEALTHCHECK_URL="http://127.0.0.1:9/ping/${HC_ID}"
expect "hc-down: exit 0" rc_is 0
expect "hc-down: backup still finished" log_has hc-down "backup: finished"
expect "hc-down: warning logged" log_has hc-down "warning: health check ping"
check_no_secrets hc-down

echo
echo "== Result: $PASS passed, $FAILURES failed"
[ "$FAILURES" -eq 0 ]
