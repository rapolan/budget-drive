# Nightly encrypted database backup - see docs/OPERATIONS.md Part 6 and §8.
# Not part of the app: no Node, no app code, only these tools.
#
# Pinning (docs/OPERATIONS.md §8.6):
# - Base: alpine 3.25.0, pinned by digest. Change only in a reviewed PR.
#   "apk upgrade" then applies the 3.25 branch's patches to the base's own
#   packages (busybox, musl, openssl, apk-tools); it never leaves 3.25.
# - Packages: apk "~" (fuzzy) pins on major.minor, e.g. curl~8.24 accepts
#   8.24.x-rN. Alpine security rebuilds and patch releases install on their
#   own; a jump to a new minor/major fails the build loudly instead.
# - postgresql18-client~18 keeps pg_dump/pg_restore on major 18; backup.sh
#   also refuses to run unless pg_dump AND the server both report 18.
# - ca-certificates and tzdata are date-versioned (e.g. 20261020, 2026f), so
#   they are not pinned: the newest the 3.25 branch serves is always wanted.
# - The CI job prints every installed version (apk info -v) in its log.
FROM alpine:3.25.0@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc

RUN apk upgrade --no-cache \
 && apk add --no-cache \
      bash~5.3 \
      postgresql18-client~18 \
      age~1.4 \
      rclone~1.76 \
      curl~8.24 \
      ca-certificates \
      tzdata \
 && adduser -D -H -u 10001 backup

COPY backup.sh lib.sh /opt/backup/
RUN chmod 0555 /opt/backup/backup.sh && chmod 0444 /opt/backup/lib.sh

USER backup
WORKDIR /tmp
ENTRYPOINT ["/opt/backup/backup.sh"]
