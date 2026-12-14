#!/bin/sh
# Test stand-in for pg_dump: runs the REAL pg_dump, then overwrites 2 KiB of
# table data with zeros - like a bad disk write. In a custom-format dump the
# table of contents (which holds every CREATE statement, ~270 KB here) comes
# first and the row data last, so the damage goes 5,000 bytes from the end.
# Same size, table of contents intact: the size check and pg_restore --list
# pass, and only the full-read check can catch it.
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
      dd if=/dev/zero of="$f" bs=1 count=2048 seek=$((size - 5000)) conv=notrunc 2>/dev/null
      ;;
  esac
done
exit 0
