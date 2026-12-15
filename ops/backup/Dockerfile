# Nightly encrypted database backup - see docs/OPERATIONS.md Part 6 and §8.
# Not part of the app: no Node, no app code, only these tools.
#
# Pinning (docs/OPERATIONS.md §8.6): pinned = base digest + Postgres major 18;
# everything else follows Alpine 3.25's security updates.
# - Base: alpine 3.25.0, pinned by digest. Change only in a reviewed PR.
#   The digest locks the image to the 3.25 branch's package repositories.
# - postgresql18-client~18 keeps pg_dump/pg_restore on major 18; backup.sh
#   also refuses to run unless pg_dump AND the server both report 18.
# - Everything else (bash, age, rclone, curl, ca-certificates, tzdata) is
#   unpinned: Alpine ships security fixes in a stable branch as patch AND
#   minor bumps (curl 8.23 -> 8.24 broke an exact pin), so any pin there
#   breaks the build on a routine fix. "apk upgrade" applies the same
#   updates to the base's own packages (busybox, musl, openssl, apk-tools).
# - The CI job prints every installed version (apk info -v) in its log.
FROM alpine:3.25.0@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc

RUN apk upgrade --no-cache \
 && apk add --no-cache \
      postgresql18-client~18 \
      bash \
      age \
      rclone \
      curl \
      ca-certificates \
      tzdata \
 && adduser -D -H -u 10001 backup

COPY backup.sh lib.sh /opt/backup/
RUN chmod 0555 /opt/backup/backup.sh && chmod 0444 /opt/backup/lib.sh

USER backup
WORKDIR /tmp
ENTRYPOINT ["/opt/backup/backup.sh"]
