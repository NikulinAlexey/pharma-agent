#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
MODE="${1:-daily}"
if [[ "$MODE" != "daily" && "$MODE" != "weekly" ]]; then
  echo "Использование: npm run backup -- [daily|weekly]" >&2
  exit 2
fi

DATABASE_URL="${DATABASE_URL:-$(sed -n 's/^DATABASE_URL=//p' .env | tail -1)}"
STORAGE_DIR="${STORAGE_DIR:-$(sed -n 's/^STORAGE_DIR=//p' .env | tail -1)}"
STORAGE_DIR="${STORAGE_DIR:-./storage}"
if [[ -z "$DATABASE_URL" ]]; then
  echo "DATABASE_URL не задан" >&2
  exit 1
fi
command -v pg_dump >/dev/null || { echo "Требуется pg_dump (PostgreSQL client)" >&2; exit 1; }
# Prisma-only parameter; PostgreSQL utilities do not accept it in the URI.
DATABASE_URL="${DATABASE_URL%%\?schema=public}"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="backups/$MODE/$STAMP"
TMP="backups/.tmp-$STAMP"
mkdir -p "$TMP"
trap 'rm -rf "$TMP"' EXIT

pg_dump --format=custom --no-owner --no-privileges --file="$TMP/database.dump" "$DATABASE_URL"
if [[ -d "$STORAGE_DIR" ]]; then
  tar -czf "$TMP/storage.tar.gz" -C "$STORAGE_DIR" .
else
  tar -czf "$TMP/storage.tar.gz" --files-from /dev/null
fi
pg_restore --list "$TMP/database.dump" >/dev/null
tar -tzf "$TMP/storage.tar.gz" >/dev/null
{
  echo "created_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "database=postgresql-custom-format"
  echo "storage=$STORAGE_DIR"
} > "$TMP/manifest.txt"
(cd "$TMP" && sha256sum database.dump storage.tar.gz manifest.txt > SHA256SUMS)
mkdir -p "backups/$MODE"
mv "$TMP" "$DEST"
trap - EXIT

# Сохраняем не более 7 ежедневных и 4 еженедельных копий.
mapfile -t DAILY < <(find backups/daily -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' 2>/dev/null | sort -nr | cut -d' ' -f2-)
for ((i=7; i<${#DAILY[@]}; i++)); do rm -rf -- "${DAILY[$i]}"; done
mapfile -t WEEKLY < <(find backups/weekly -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' 2>/dev/null | sort -nr | cut -d' ' -f2-)
for ((i=4; i<${#WEEKLY[@]}; i++)); do rm -rf -- "${WEEKLY[$i]}"; done

echo "Резервная копия создана и проверена: $DEST"
