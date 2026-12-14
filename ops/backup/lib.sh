# shellcheck shell=bash
# Helpers shared by backup.sh and the CI tests (ops/backup/test/run-tests.sh).
# Sourced, never run directly. No secrets pass through these functions.

# Backup names follow the school's calendar day, not UTC: a run at
# 10:00 UTC is 02:00 or 03:00 in Los Angeles, the same calendar day.
BACKUP_TZ="America/Los_Angeles"

# la_date EPOCH FORMAT -> the instant EPOCH formatted in Los Angeles time.
la_date() {
  TZ="$BACKUP_TZ" date -d "@$1" +"$2"
}

# backup_keys EPOCH -> the object keys to upload, one per line:
#   daily/YYYY-MM-DD.dump.age       always
#   monthly/YYYY-MM.dump.age        only when the LA date is the 1st
backup_keys() {
  local epoch="$1" day dom month
  day="$(la_date "$epoch" %Y-%m-%d)"
  dom="$(la_date "$epoch" %d)"
  month="$(la_date "$epoch" %Y-%m)"
  printf 'daily/%s.dump.age\n' "$day"
  if [ "$dom" = "01" ]; then
    printf 'monthly/%s.dump.age\n' "$month"
  fi
}

# pg_major_from_version "pg_dump (PostgreSQL) 18.7" -> 18
# Prints nothing if the text has no version number.
pg_major_from_version() {
  printf '%s\n' "$1" | sed -n 's/.*PostgreSQL) \([0-9][0-9]*\).*/\1/p' | head -n 1
}
