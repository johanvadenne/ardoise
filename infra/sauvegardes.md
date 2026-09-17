# Sauvegardes d'Ardoise

En place depuis le 17 septembre 2026, **testées de bout en bout** : une archive
a été restaurée dans une base jetable et les 18 tables comparées ligne à ligne
avec la production. Une sauvegarde jamais restaurée n'est pas une sauvegarde.

## Ce qui tourne

| Quoi | Où | Quand |
|---|---|---|
| `infra/backup.sh` | VPS, via `ardoise-backup.timer` | tous les jours à 3 h 15 UTC |
| Rotation à 30 jours | VPS, fin du script | à chaque exécution |
| `infra/recuperer-sauvegardes.sh` | **poste de développement** | à la main |

Chaque exécution produit deux fichiers :

- `ardoise-<horodatage>.sql.age` — le dump Postgres ;
- `ardoise-<horodatage>.attachments.age` — les justificatifs, qui vivent dans
  un volume Docker et **pas** dans la base. Les oublier rendrait des dépenses
  dont les photos de reçus ont disparu.

## La clé

Chiffrement `age` avec une clé publique. **La clé privée n'est pas sur le
serveur** : `~/.ardoise/age-identity.txt`, sur le poste de développement,
et nulle part ailleurs. Elle a été générée sur le VPS mais écrite directement
dans le tunnel SSH, sans jamais toucher son disque.

Conséquence à accepter : **perdre cette clé, c'est perdre toutes les
sauvegardes.** Il n'existe aucune récupération. Gardez-en une copie hors du
poste — gestionnaire de mots de passe, ou papier dans un tiroir.

Contrepartie : quelqu'un qui prend le serveur repart avec des archives
illisibles.

## Restaurer

Depuis le poste, en envoyant la clé dans le tunnel :

```bash
# D'abord dans une base jetable, pour vérifier — jamais directement en prod.
ssh debian@179.237.97.240 'cd ~/ardoise/infra && \
  docker compose exec -T postgres psql -U zero -d postgres -q \
  -c "CREATE DATABASE zero_restore_test"'

ssh debian@179.237.97.240 "cd ~/ardoise/infra && \
  AGE_IDENTITY_FILE=/dev/stdin ./restore.sh \
  /home/debian/ardoise-backups/ardoise-<horodatage> zero_restore_test" \
  < ~/.ardoise/age-identity.txt
```

Sans troisième argument, la cible est `zero`, la base vivante — et les
justificatifs sont restaurés eux aussi. Ne le faites qu'en connaissance de
cause.

## Ce qui reste ouvert

**La copie hors-site est manuelle.** Les archives sortent du serveur quand on
lance `recuperer-sauvegardes.sh`, pas toutes les nuits. Tant que le VPS est
seul à les détenir en continu, sa perte reste une perte de données récentes.

Pour automatiser, renseigner `BACKUP_PUSH_TARGET` (et au besoin
`BACKUP_PUSH_KEY`) dans `infra/.env` sur le VPS : le script y recopie alors
les archives en `rsync` avant chaque rotation. Cela suppose une destination —
un espace de stockage chez l'hébergeur, une autre machine, un NAS. Décision
non tranchée à ce jour.
