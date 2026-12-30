#!/bin/bash
# Starts the throwaway PostgreSQL 18 a CI job tests against, and waits until it
# accepts connections. A script and not a `services:` block, because a service
# container starts before every step: it can't be left out for a docs-only PR,
# and nothing else can run while its image downloads.
#
# Usage: start-postgres.sh PASSWORD DATABASE
#
# fsync & co are off: they only protect data against a power cut, and this
# database is thrown away with the job. SQL behaves exactly the same.

set -euo pipefail

password="${1:?usage: start-postgres.sh PASSWORD DATABASE}"
database="${2:?usage: start-postgres.sh PASSWORD DATABASE}"

for try in 1 2 3; do
  docker pull --quiet postgres:18 && break
  [ "$try" -lt 3 ] || exit 1
  sleep 5
done

docker run -d --name ci-postgres -p 5432:5432 \
  -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD="$password" -e POSTGRES_DB="$database" \
  postgres:18 -c fsync=off -c synchronous_commit=off -c full_page_writes=off >/dev/null

# Over TCP: while the image sets itself up, its first server listens only on
# the local socket, so this can't answer too early.
for _ in $(seq 1 120); do
  if docker exec ci-postgres pg_isready -q -h 127.0.0.1 -U postgres -d "$database"; then
    echo "PostgreSQL is ready"
    exit 0
  fi
  sleep 0.5
done
docker logs ci-postgres
echo "PostgreSQL did not start within 60 seconds"
exit 1
