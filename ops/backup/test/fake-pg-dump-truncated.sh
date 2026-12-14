#!/bin/sh
# Test stand-in for pg_dump: runs the REAL pg_dump, then cuts the file to
# 60% of its size - like a dump interrupted part-way. Proves the check step
# refuses it (in practice pg_restore --list already does).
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
      head -c $((size * 6 / 10)) "$f" > "$f.cut" && mv "$f.cut" "$f"
      ;;
  esac
done
exit 0
