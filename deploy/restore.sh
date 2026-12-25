#!/usr/bin/env bash
# Restore Shohra data from an archive made by deploy/backup.sh.
# Usage: bash deploy/restore.sh backups/shohra-YYYYmmdd-HHMMSS.tar.gz [--db]
#   --db also restores the Postgres dump (needs DATABASE_URL and pg_restore).
set -euo pipefail

ARCHIVE="${1:-}"
MODE="${2:-}"
if [ ! -f "$ARCHIVE" ]; then
  echo "Usage: bash deploy/restore.sh <archive.tar.gz> [--db]"
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
tar -xzf "$ARCHIVE" -C "$WORK"

if [ -f "$WORK/store.json" ]; then
  mkdir -p "$ROOT/apps/api/data"
  if [ -f "$ROOT/apps/api/data/store.json" ]; then
    cp "$ROOT/apps/api/data/store.json" "$ROOT/apps/api/data/store.json.before-restore"
  fi
  cp "$WORK/store.json" "$ROOT/apps/api/data/store.json"
  echo "restored store.json (previous file kept as store.json.before-restore)"
fi

if [ "$MODE" = "--db" ]; then
  if [ ! -f "$WORK/postgres.dump" ]; then
    echo "this archive has no postgres dump"
    exit 1
  fi
  if [ -z "${DATABASE_URL:-}" ] || ! command -v pg_restore >/dev/null 2>&1; then
    echo "set DATABASE_URL and install pg_restore first"
    exit 1
  fi
  pg_restore --clean --if-exists --no-owner --dbname "$DATABASE_URL" "$WORK/postgres.dump"
  echo "restored postgres"
fi

echo "Restart the API server to load the restored data."
