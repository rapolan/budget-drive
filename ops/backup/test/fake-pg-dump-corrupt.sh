#!/bin/sh
# Test stand-in for pg_dump: runs the REAL pg_dump, then overwrites 8 KiB in
# the data area (from 70% of the file) with zeros - like a bad disk write.
# Same size, table of contents intact, so the size check and pg_restore
# --list pass; proves the full-read check catches damaged data.
real="$(PATH=/usr/local/bin:/usr/bin:/bin command -v pg_dump)"
case "${1:-}" in
  --version) exec "$real" --version ;;
esac
"$real" "$@" || exit $?
for arg in "$@"; do
  case "$arg" in
    --file=*)
      f="${arg#--file=}"
      size=$(stat -c %s "$f")
      dd if=/dev/zero of="$f" bs=1024 count=8 seek=$((size * 7 / 10 / 1024)) conv=notrunc 2>/dev/null
      ;;
  esac
done
exit 0
