#!/usr/bin/env bash
# Tourne SUR LE POSTE DE DÉVELOPPEMENT, pas sur le VPS. Rapatrie les archives
# chiffrées du serveur.
#
#   ./infra/recuperer-sauvegardes.sh
#
# Pourquoi ce script existe : une sauvegarde qui reste sur la machine
# sauvegardée protège d'une mauvaise migration, pas de la perte du serveur.
# Tant qu'aucune destination distante n'est configurée, c'est ce script qui
# fait sortir les archives.
#
# `tar | ssh` plutôt que rsync : rsync n'existe pas dans Git Bash sous
# Windows, et c'est le poste de travail qui exécute ce script. Même procédé
# que le déploiement, donc rien de nouveau à installer.
#
# Il ne déchiffre rien : les fichiers restent illisibles sans la clé privée
# age, qui vit dans ~/.ardoise/age-identity.txt et nulle part ailleurs.
set -euo pipefail

VPS_HOST="${VPS_HOST:-debian@179.237.97.240}"
REMOTE_DIR="${REMOTE_DIR:-/home/debian/ardoise-backups}"
LOCAL_DIR="${LOCAL_DIR:-$HOME/.ardoise/sauvegardes}"

mkdir -p "${LOCAL_DIR}"

echo "Récupération depuis ${VPS_HOST}…"
# `--keep-newer-files` : ce qui est déjà ici et plus récent n'est pas écrasé.
ssh "${VPS_HOST}" "tar -cf - -C '${REMOTE_DIR}' ." \
  | tar -xf - --keep-newer-files -C "${LOCAL_DIR}" 2>/dev/null || true

# Même rotation que sur le serveur, et ce n'est pas du confort : la politique
# de confidentialité affirme qu'au-delà de 30 jours plus aucune copie ne
# subsiste. Garder ici ce que le serveur a effacé ferait de cette phrase un
# mensonge, et d'une demande d'effacement une demande sans effet.
find "${LOCAL_DIR}" -name 'ardoise-*.age' -type f -mtime "+${RETENTION_DAYS:-30}" -delete

echo
echo "Archives locales (${LOCAL_DIR}) :"
ls -lh "${LOCAL_DIR}" | tail -n +2

cat <<'RAPPEL'

Rappel : sans ~/.ardoise/age-identity.txt, ces fichiers ne valent rien.
Gardez-en une copie ailleurs que sur ce poste (gestionnaire de mots de passe,
clé USB rangée hors du bureau). Perdre la clé, c'est perdre les sauvegardes.
RAPPEL
