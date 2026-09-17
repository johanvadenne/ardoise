#!/usr/bin/env bash
# Tourne SUR LE VPS, une fois par jour (voir ardoise-backup.timer). Produit
# deux fichiers chiffrés par exécution :
#
#   ardoise-<horodatage>.sql.age          le dump Postgres
#   ardoise-<horodatage>.attachments.age  les justificatifs (volume Docker)
#
# Les justificatifs comptent autant que la base : sans eux, une restauration
# rend des dépenses dont les photos de reçus ont disparu. Ils vivent dans un
# volume Docker, pas dans Postgres, et l'ancienne version de ce script les
# oubliait.
#
# Le chiffrement est fait avec `age`, avec une clé **publique**. La clé privée
# n'est pas sur cette machine : quelqu'un qui prend le serveur prend des
# sauvegardes qu'il ne peut pas lire.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

# Les secrets vivent dans infra/.env (chmod 600) — même source que la pile.
if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

: "${AGE_RECIPIENT:?AGE_RECIPIENT (clé publique age) est requis}"
: "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD est requis}"

BACKUP_DIR="${BACKUP_DIR:-/home/debian/ardoise-backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
ATTACHMENTS_VOLUME="${ATTACHMENTS_VOLUME:-infra_attachments}"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
sql_file="${BACKUP_DIR}/ardoise-${timestamp}.sql.age"
att_file="${BACKUP_DIR}/ardoise-${timestamp}.attachments.age"

# Écriture en .partial puis renommage : un fichier au nom définitif est un
# fichier complet. Sans ça, une coupure au milieu du dump laisse une
# sauvegarde tronquée qui a l'air d'une bonne sauvegarde — on ne s'en aperçoit
# que le jour où on en a besoin.
cleanup() { rm -f "${sql_file}.partial" "${att_file}.partial"; }
trap cleanup EXIT

# `pg_dump` en mode `--clean --if-exists` : le fichier restauré sait effacer ce
# qu'il remplace, donc une restauration est rejouable.
docker compose exec -T -e PGPASSWORD="${POSTGRES_PASSWORD}" postgres \
  pg_dump -U zero -d zero --clean --if-exists \
  | age -r "${AGE_RECIPIENT}" -o "${sql_file}.partial"
mv "${sql_file}.partial" "${sql_file}"

docker run --rm -v "${ATTACHMENTS_VOLUME}:/data:ro" alpine \
  tar -cf - -C /data . \
  | age -r "${AGE_RECIPIENT}" -o "${att_file}.partial"
mv "${att_file}.partial" "${att_file}"

chmod 600 "${sql_file}" "${att_file}"

# Recopie hors du serveur, si une destination est configurée. Une sauvegarde
# qui ne quitte pas la machine protège d'une mauvaise migration, pas de la
# perte du VPS.
if [[ -n "${BACKUP_PUSH_TARGET:-}" ]]; then
  rsync -az --delete-after \
    -e "ssh -i ${BACKUP_PUSH_KEY:-/home/debian/.ssh/id_ed25519} -o StrictHostKeyChecking=accept-new" \
    "${BACKUP_DIR}/" "${BACKUP_PUSH_TARGET}"
fi

# Rotation. Après la recopie : on ne supprime jamais avant d'avoir envoyé.
find "${BACKUP_DIR}" -name 'ardoise-*.age' -type f -mtime "+${RETENTION_DAYS}" -delete

echo "Sauvegarde ${timestamp} terminée :"
ls -lh "${sql_file}" "${att_file}"
