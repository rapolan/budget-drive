#!/bin/sh
# Test stand-in for pg_dump: reports version 18 and "succeeds", but writes an
# EMPTY dump file. Proves the check step catches a dump that is silently empty.
case "${1:-}" in
  --version) echo "pg_dump (PostgreSQL) 18.7"; exit 0 ;;
esac
for arg in "$@"; do
  case "$arg" in
    --file=*) : > "${arg#--file=}" ;;
  esac
done
exit 0
