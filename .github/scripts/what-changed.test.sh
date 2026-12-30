#!/bin/bash
# Tests for what-changed.sh, on small throwaway git repositories. Runs in the
# Backend Smoke Start job. Usage: bash .github/scripts/what-changed.test.sh

set -euo pipefail

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/what-changed.sh"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
export GIT_AUTHOR_NAME=ci GIT_AUTHOR_EMAIL=ci@example.com GIT_COMMITTER_NAME=ci GIT_COMMITTER_EMAIL=ci@example.com
failed=0

git init -q -b main "$work/repo"
cd "$work/repo"
git config commit.gpgsign false
T=backend/src/__tests__
mkdir -p docs/screenshots $T frontend/public frontend/e2e-screenshots/__screenshots__ .github/workflows
echo code > backend/src/app.ts
echo pic > frontend/public/logo.png
echo pic > docs/screenshots/a.webp
echo readme > README.md
echo guide > docs/GUIDE.md
# Long, as the real one is: a reader that stops early must not break the pipe.
# shellcheck disable=SC2016 # the backticks are Markdown
{ printf '# Arch\nwords\n### A list for the office\n```sql\nSELECT 1;\n```\nmore\n'; seq 1 60000; } > docs/ARCHITECTURE.md
echo "const d = readFileSync('../../../docs/ARCHITECTURE.md');" > $T/drivingHoursRealDb.integration.test.ts
echo read > docs/READ.md
echo "const d = readFileSync('../docs/READ.md');" > $T/read.test.ts
echo "// explained in docs/GUIDE.md" >> $T/read.test.ts
echo on > .github/workflows/ci.yml
git add -A && git commit -qm base

# check NAME EXPECTED COMMANDS - makes a PR with COMMANDS, merges it as GitHub does.
check() {
  local name="$1" want="$2"
  git checkout -q -B pr main && eval "$3" && git add -A && git commit -q --allow-empty -m pr
  git checkout -q -B merged main && git merge -q --no-ff -m merge pr
  expect "$name" "$want" "${4-pull_request}"
}
expect() {
  local name="$1" want="$2" got
  got="$(bash "$SCRIPT" "$3" 2>/dev/null)"
  if [ "$got" = "docs_only=$want" ]; then echo "PASS  $name"; else echo "FAIL  $name: expected $want, got $got"; failed=1; fi
}

check 'a document'                         true  'echo x >> docs/GUIDE.md'
check 'a *.md outside docs'                true  'echo x >> README.md'
check 'a new and a changed docs picture'   true  'echo x > docs/screenshots/b.webp; echo x >> docs/screenshots/a.webp'
check 'a Playwright picture'               true  'echo x > frontend/e2e-screenshots/__screenshots__/a.png'
check 'a deleted document'                 true  'git rm -q docs/GUIDE.md'
check 'a name with a space'                true  'echo x > "docs/my notes.md"'
check 'several commits, all documents'     true  'echo x >> README.md; git add -A; git commit -qm 1; echo y >> docs/GUIDE.md'
check 'ARCHITECTURE outside the tested SQL' true 'echo x >> docs/ARCHITECTURE.md'
check 'the SQL a test runs'                false 'sed -i s/1\;/2\;/ docs/ARCHITECTURE.md'
check 'that SQL is gone'                   false 'echo "# Arch" > docs/ARCHITECTURE.md'
check 'a document another test reads'      false 'echo x >> docs/READ.md'
check 'code'                               false 'echo x >> backend/src/app.ts'
check 'code and a document'                false 'echo x >> README.md; echo x >> backend/src/app.ts'
check 'code in the first of two commits'   false 'echo x >> backend/src/app.ts; git add -A; git commit -qm 1; echo y >> README.md'
check 'code renamed to *.md'               false 'git mv backend/src/app.ts docs/app.md'
check 'deleted code'                       false 'git rm -q backend/src/app.ts'
check 'a picture of the app'               false 'echo x >> frontend/public/logo.png'
check 'a script in docs'                   false 'echo x > docs/run.sh'
check 'the workflow itself'                false 'echo x >> .github/workflows/ci.yml'
check 'nothing'                            false ':'
check 'a push to main'                     false 'echo x >> README.md' push
check 'an unknown event'                   false 'echo x >> README.md' ''

git checkout -q main
expect 'not a merge commit' false pull_request
git checkout -q merged
git clone -q --depth 1 "file://$work/repo" "$work/shallow"
cd "$work/shallow"
expect 'a checkout without history' false pull_request

exit "$failed"
