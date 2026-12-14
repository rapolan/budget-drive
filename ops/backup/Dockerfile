# Nightly encrypted database backup - see docs/OPERATIONS.md Part 6.
# Not part of the app: no Node, no app code, only these tools.
#
# Base: alpine 3.25.0, pinned by digest. Package versions are pinned too;
# when Alpine ships a security fix the old version leaves the mirror and this
# build fails loudly. Then bump the version here (and the digest if the base
# changed) in a reviewed PR - see docs/OPERATIONS.md "Updating the backup image".
FROM alpine:3.25.0@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc

RUN apk add --no-cache \
      bash=5.3.9-r2 \
      postgresql18-client=18.7-r1 \
      age=1.4.0-r0 \
      rclone=1.76.0-r0 \
      curl=8.23.0-r0 \
      ca-certificates=20261020-r0 \
      tzdata=2026f-r0 \
 && adduser -D -H -u 10001 backup

COPY backup.sh lib.sh /opt/backup/
RUN chmod 0555 /opt/backup/backup.sh && chmod 0444 /opt/backup/lib.sh

USER backup
WORKDIR /tmp
ENTRYPOINT ["/opt/backup/backup.sh"]
