#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
BACKUP="${1:-}"
CONFIRM="${2:-}"
if [[ -z "$BACKUP" || "$CONFIRM" != "--yes" ]]; then
  echo "Восстановление заменит текущую базу данных и файлы." >&2
  echo "Использование: npm run restore -- backups/daily/YYYYMMDDTHHMMSSZ --yes" >&2
  exit 2
fi
if [[ ! -f "$BACKUP/database.dump" || ! -f "$BACKUP/storage.tar.gz" || ! -f "$BACKUP/SHA256SUMS" ]]; then
  echo "В копии отсутствуют database.dump, storage.tar.gz или SHA256SUMS" >&2
  exit 1
fi
DATABASE_URL="${DATABASE_URL:-$(sed -n 's/^DATABASE_URL=//p' .env | tail -1)}"
STORAGE_DIR="${STORAGE_DIR:-$(sed -n 's/^STORAGE_DIR=//p' .env | tail -1)}"
STORAGE_DIR="${STORAGE_DIR:-./storage}"
if [[ -z "$DATABASE_URL" ]]; then echo "DATABASE_URL не задан" >&2; exit 1; fi
command -v pg_restore >/dev/null || { echo "Требуется pg_restore (PostgreSQL client)" >&2; exit 1; }
DATABASE_URL="${DATABASE_URL%%\?schema=public}"

(cd "$BACKUP" && sha256sum -c SHA256SUMS)
pg_restore --list "$BACKUP/database.dump" >/dev/null
tar -tzf "$BACKUP/storage.tar.gz" >/dev/null
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
tar -xzf "$BACKUP/storage.tar.gz" -C "$TMP"

pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$DATABASE_URL" "$BACKUP/database.dump"
if [[ -d "$STORAGE_DIR" ]]; then
  mv "$STORAGE_DIR" "${STORAGE_DIR%/}.before-restore-$(date -u +%Y%m%dT%H%M%SZ)"
fi
mkdir -p "$STORAGE_DIR"
cp -a "$TMP"/. "$STORAGE_DIR"/

echo "База и файлы восстановлены из $BACKUP"
echo "Проверьте вход, аналитику и скачивание исходного файла перед возвратом в работу."
