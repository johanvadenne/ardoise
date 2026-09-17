#!/usr/bin/env bash
# Déchiffre une sauvegarde produite par backup.sh et la remet en place.
#
#   ./restore.sh ~/ardoise-backups/ardoise-20260917T031500Z
#
# On passe le **préfixe** (sans .sql.age), pas un fichier : la base et les
# justificatifs vont ensemble et doivent être restaurés du même instant.
#
# La clé privée age n'est pas sur le serveur : c'est voulu. Pour restaurer,
# il faut l'apporter, par exemple :
#   AGE_IDENTITY_FILE=/dev/stdin ./restore.sh <préfixe> < ma-cle.txt
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

: "${AGE_IDENTITY_FILE:?AGE_IDENTITY_FILE (chemin de la clé privée age) est requis}"
: "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD est requis}"

prefix="${1:?Usage: restore.sh <préfixe-de-sauvegarde> [base-cible]}"
# Restaurer ailleurs que dans la base vivante est le mode par défaut du test
# de restauration : on vérifie qu'une sauvegarde est lisible sans écraser ce
# qui tourne.
target_db="${2:-zero}"
ATTACHMENTS_VOLUME="${ATTACHMENTS_VOLUME:-infra_attachments}"

sql_file="${prefix}.sql.age"
att_file="${prefix}.attachments.age"

[[ -f "${sql_file}" ]] || { echo "Introuvable : ${sql_file}" >&2; exit 1; }

echo "Restauration de la base dans « ${target_db} »…"
age -d -i "${AGE_IDENTITY_FILE}" "${sql_file}" \
  | docker compose exec -T -e PGPASSWORD="${POSTGRES_PASSWORD}" postgres \
    psql -U zero -d "${target_db}" -v ON_ERROR_STOP=1 --quiet

if [[ "${target_db}" == "zero" && -f "${att_file}" ]]; then
  echo "Restauration des justificatifs…"
  age -d -i "${AGE_IDENTITY_FILE}" "${att_file}" \
    | docker run --rm -i -v "${ATTACHMENTS_VOLUME}:/data" alpine \
      tar -xf - -C /data
else
  echo "Justificatifs non restaurés (base cible de test, ou archive absente)."
fi

echo "Terminé."
