#!/usr/bin/env bash
# Backup Shohra data: local store snapshot + Postgres dump when available.
# Usage: bash deploy/backup.sh
# Optional env: BACKUP_DIR (default ./backups), BACKUP_KEEP (default 14),
#               DATABASE_URL (for pg_dump), BACKUP_S3_URI (for aws s3 upload).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-$ROOT/backups}"
KEEP="${BACKUP_KEEP:-14}"
STAMP="$(date +%Y%m%d-%H%M%S)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$BACKUP_DIR"

# 1) Local data snapshot (single-server mode)
if [ -f "$ROOT/apps/api/data/store.json" ]; then
  cp "$ROOT/apps/api/data/store.json" "$WORK/store.json"
  echo "included: apps/api/data/store.json"
else
  echo "skip: apps/api/data/store.json not found"
fi

# 2) Postgres dump (when the API runs on Postgres)
if [ -n "${DATABASE_URL:-}" ] && command -v pg_dump >/dev/null 2>&1; then
  pg_dump --no-owner --no-privileges --format=custom --file "$WORK/postgres.dump" "$DATABASE_URL"
  echo "included: postgres dump"
else
  echo "skip: postgres dump (no DATABASE_URL or pg_dump)"
fi

if [ -z "$(ls -A "$WORK")" ]; then
  echo "nothing to back up"
  exit 0
fi

ARCHIVE="$BACKUP_DIR/shohra-$STAMP.tar.gz"
tar -czf "$ARCHIVE" -C "$WORK" .
echo "backup written: $ARCHIVE"

if [ -n "${BACKUP_S3_URI:-}" ] && command -v aws >/dev/null 2>&1; then
  aws s3 cp "$ARCHIVE" "$BACKUP_S3_URI/shohra-$STAMP.tar.gz"
  echo "uploaded to $BACKUP_S3_URI"
fi

# Keep only the newest $KEEP archives.
ls -1t "$BACKUP_DIR"/shohra-*.tar.gz 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm -f --
echo "kept the newest $KEEP backups in $BACKUP_DIR"
