#!/bin/bash
# Says whether a pull request changes ONLY documents and pictures, so the four
# checks in ci.yml can turn green without building and testing the same code
# again (docs/OPERATIONS.md section 11.1).
#
# Prints one line: docs_only=true or docs_only=false. The reason goes to
# stderr. Anything it isn't sure about is "false": then everything runs.
#
# Usage: what-changed.sh EVENT_NAME
# Needs a checkout with fetch-depth 2. For a pull request GitHub checks out
# the merge of the PR into main, so HEAD^1 is main and "HEAD^1..HEAD" is
# exactly what merging the PR would change, however many commits it has.

set -euo pipefail

everything() { echo "Everything runs: $1" >&2; echo "docs_only=false"; exit 0; }

[ "${1:-}" = "pull_request" ] || everything "this is not a pull request"

parents="$(git rev-list --parents -n 1 HEAD | wc -w)"
[ "$parents" -eq 3 ] || everything "HEAD is not the merge of a PR into main"
git cat-file -e 'HEAD^1^{commit}' 2>/dev/null || everything "main's commit is not in this checkout"

# --no-renames: a code file renamed to *.md is listed as a deleted code file too.
list="$(mktemp)"
trap 'rm -f "$list"' EXIT
git diff --name-only --no-renames -z 'HEAD^2^' 'HEAD^2' > "$list" || everything "git could not compare"
[ -s "$list" ] || everything "no changed file was found"

# The part of ARCHITECTURE.md that a backend test reads and runs (§121):
# drivingHoursRealDb.integration.test.ts.
READER='backend/src/__tests__/drivingHoursRealDb.integration.test.ts'
tested_part() { git show "$1:docs/ARCHITECTURE.md" | awk '/^### A list for the office/ {on=1} on {print} on && /^```$/ {on=0}'; }

while IFS= read -r -d '' file; do
  case "$file" in
    *.md) ;;
    docs/*.png | docs/*.jpg | docs/*.jpeg | docs/*.gif | docs/*.webp) ;;
    frontend/e2e-screenshots/__screenshots__/*.png | frontend/e2e-screenshots/__screenshots__/*.jpg) ;;
    # Other pictures (frontend/public, frontend/src) are part of the app.
    *) everything "$file is not a document or a docs picture" ;;
  esac

  # A document that code or a test READS (not just mentions in a comment)
  # counts as code.
  name="$(basename "$file")"
  status=0
  mentions="$(git grep -F --heading -e "$name" HEAD -- '*.ts' '*.tsx' '*.js' '*.mjs' '*.cjs' '*.sh')" || status=$?
  [ "$status" -le 1 ] || everything "git could not search for readers of $file"
  readers="$(echo "$mentions" | awk '
    /^HEAD:/ { file = substr($0, 6); next }
    /readFile|readdir|existsSync|createReadStream|[?]raw|join\(|resolve\(|(^|[^a-zA-Z])(cat|sed|awk|grep) / { if (!seen[file]++) print file }')"
  [ -z "$readers" ] && continue
  if [ "$file" = docs/ARCHITECTURE.md ] && [ "$readers" = "$READER" ]; then
    before="$(tested_part 'HEAD^1')" || everything "could not read $file on main"
    after="$(tested_part HEAD)" || everything "could not read $file in this PR"
    [ -n "$after" ] && [ "$before" = "$after" ] || everything "the part of $file that a test runs has changed"
  else
    everything "$file is read by $(echo "$readers" | tr '\n' ' ')"
  fi
done < "$list"

echo "Only documents and pictures changed:" >&2
tr '\0' '\n' < "$list" >&2
echo "docs_only=true"
