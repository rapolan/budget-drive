#!/bin/sh
# Test stand-in for pg_dump: reports version 18 and "succeeds", but writes
# 64 KiB of zeros - big enough to pass the size check, not a real dump.
# Proves the pg_restore --list check catches it.
case "${1:-}" in
  --version) echo "pg_dump (PostgreSQL) 18.7"; exit 0 ;;
esac
for arg in "$@"; do
  case "$arg" in
    --file=*) head -c 65536 /dev/zero > "${arg#--file=}" ;;
  esac
done
exit 0
