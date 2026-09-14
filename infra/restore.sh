#!/usr/bin/env bash
# Decrypts one backup produced by backup.sh and restores it into the running
# `postgres` service. MUST be exercised end-to-end on an empty machine before
# the product goes public — that check is a manual step, this script is only
# the mechanism, not proof it works.
set -euo pipefail

: "${AGE_IDENTITY_FILE:?AGE_IDENTITY_FILE (path to the age private key) is required}"
: "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}"

backup_file="${1:?Usage: restore.sh <path-to-backup.sql.age>}"

cd "$(dirname "${BASH_SOURCE[0]}")"

age -d -i "${AGE_IDENTITY_FILE}" "${backup_file}" \
  | docker compose exec -T -e PGPASSWORD="${POSTGRES_PASSWORD}" postgres \
    psql -U zero -d zero
