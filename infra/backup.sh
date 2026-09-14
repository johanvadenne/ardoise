#!/usr/bin/env bash
# Runs ON THE VPS on a daily cron. Dumps Postgres, encrypts it with age, and
# pushes it to a private git repo — per the product doc's backup principle:
# automatic from the first user, and restore-tested before going public.
set -euo pipefail

: "${AGE_RECIPIENT:?AGE_RECIPIENT (age public key) is required}"
: "${BACKUP_REPO_DIR:?BACKUP_REPO_DIR (path to the cloned private backup repo) is required}"
: "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}"

cd "$(dirname "${BASH_SOURCE[0]}")"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
dump_file="${BACKUP_REPO_DIR}/zero-${timestamp}.sql.age"

docker compose exec -T -e PGPASSWORD="${POSTGRES_PASSWORD}" postgres \
  pg_dump -U zero -d zero \
  | age -r "${AGE_RECIPIENT}" -o "${dump_file}"

cd "${BACKUP_REPO_DIR}"
git add "$(basename "${dump_file}")"
git commit -m "Backup ${timestamp}"
git push
