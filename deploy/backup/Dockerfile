# The backup image: the official mongo image (mongodump, mongorestore, mongosh,
# GNU date) with `mc` copied in. The `s3-init` one-shot runs it too.
FROM cgr.dev/chainguard/minio-client@sha256:59f1924e417b6fcfdc0aca321e3bdebe8a56fd0efa7da80037d5eb65a203d687 AS mc
FROM mongo:9.0.9
COPY --from=mc /usr/bin/mc /usr/local/bin/mc
COPY backup-run backup-loop backup-prune backup-lib /usr/local/bin/
RUN chmod 0755 /usr/local/bin/backup-run /usr/local/bin/backup-loop /usr/local/bin/backup-prune
ENV MC_CONFIG_DIR=/tmp/mc
ENTRYPOINT []
CMD ["backup-loop"]
