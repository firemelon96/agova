# syntax=docker/dockerfile:1
# Hourly PostgreSQL backups to a private Cloudflare R2 bucket (ADR-0008).
# Build from the repository root: docker build -f deploy/backup/Dockerfile .
# pg_dump comes from the same PostgreSQL major version as the database; rclone (an Alpine
# package) uploads to R2 through its S3 API; curl tells Sentry's cron monitor each backup's result.
FROM postgres:18-alpine
RUN apk add --no-cache rclone curl
COPY --chmod=755 deploy/backup/backup.sh deploy/backup/restore.sh /usr/local/bin/
USER postgres
WORKDIR /tmp
HEALTHCHECK --interval=10m --timeout=10s --start-period=2h \
  CMD find /tmp/last-success -mmin -130 | grep -q . || exit 1
CMD ["backup.sh", "loop"]
