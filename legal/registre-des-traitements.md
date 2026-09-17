# Registre des traitements RGPD — Ardoise

**Statut : brouillon avancé.** Les coordonnées de l'éditeur et les sous-traitants sont désormais
réels. Restent à figer les points marqués `[À REMPLIR]`, et une relecture par un professionnel
(avocat, DPO externe, ou la documentation de la CNIL pour une TPE) reste recommandée avant
l'ouverture du service au public. Document interne — ne pas publier sur le site.

Dernière mise à jour : 16 septembre 2026.

## Responsable du traitement

Johan Vadenne, exerçant sous le nom commercial **VAD-N Numérique**, entrepreneur individuel
(micro-entreprise), SIRET 10343919600017 (SIREN 103 439 196).
Adresse : 36 rue Catherine de Thouars, 85440 `[À REMPLIR — commune]`.
Contact : contact@vad-n.fr.

Pas de DPO désigné : la désignation n'est pas obligatoire ici (pas de suivi systématique à grande
échelle, pas de données sensibles au sens de l'article 9 du RGPD).

## Sous-traitants

| Sous-traitant | Rôle | Localisation | Cadre du transfert |
| --- | --- | --- | --- |
| Infomaniak Network SA, rue Eugène-Marziano 25, 1227 Les Acacias, Genève, Suisse (IDE CHE-103.167.648) | Hébergement du serveur et de la base de données | Suisse | Décision d'adéquation de la Commission européenne, renouvelée le 15 janvier 2024 |
| Stripe | Traitement des paiements d'abonnement | Irlande (Stripe Payments Europe Ltd) | Intra-UE |

## Traitement 1 — Compte et groupe

- **Finalité** : permettre à un groupe de personnes de créer un espace commun de suivi de dépenses.
- **Base légale** : exécution du contrat (utilisation du service).
- **Données traitées** : nom affiché par membre, identifiant technique d'appareil.
- **Personnes concernées** : toute personne rejoignant un groupe.
- **Destinataires** : aucun tiers ; hébergeur pour le stockage.
- **Durée de conservation** : durée de vie du groupe, jusqu'à suppression demandée par un membre.
- **Mesures de sécurité** : connexions chiffrées, jetons d'accès par appareil, isolation des données par groupe.

## Traitement 2 — Dépenses partagées et soldes

- **Finalité** : calculer les dépenses, soldes et remboursements entre membres d'un groupe.
- **Base légale** : exécution du contrat.
- **Données traitées** : libellés, montants, dates, justificatifs (photos), historique des modifications.
- **Personnes concernées** : membres du groupe.
- **Destinataires** : aucun tiers.
- **Durée de conservation** : durée de vie du groupe ; purge locale des événements devenus obsolètes après clôture de période (les soldes finaux restent conservés).
- **Mesures de sécurité** : journal d'événements en écriture seule, sauvegardes chiffrées (voir traitement 5).

## Traitement 3 — Coordonnées de remboursement (IBAN)

- **Finalité** : permettre à un membre d'être remboursé par virement sans redemander son IBAN à chaque fois.
- **Base légale** : exécution du contrat ; l'enregistrement est facultatif et à l'initiative du membre.
- **Données traitées** : IBAN et titulaire du compte.
- **Personnes concernées** : membres ayant choisi d'enregistrer un IBAN.
- **Destinataires** : les autres membres du groupe à qui le membre choisit de le montrer ; aucun tiers.
- **Durée de conservation** : jusqu'à suppression par le membre ou suppression du groupe.
- **Mesures de sécurité** : chiffrement avant stockage ; **jamais inscrit dans le journal d'événements** (table mutable dédiée), afin que le droit à l'effacement reste exerçable sur une donnée d'un journal par ailleurs immuable.

## Traitement 4 — Facturation de l'abonnement

- **Finalité** : facturer l'abonnement payant d'un groupe.
- **Base légale** : exécution du contrat, et obligation légale pour la conservation comptable.
- **Données traitées** : identifiant client Stripe, statut d'abonnement, date de fin de période — aucune coordonnée bancaire.
- **Personnes concernées** : groupes ayant souscrit un abonnement.
- **Destinataires** : Stripe (sous-traitant, traitement des paiements).
- **Durée de conservation** : durée de l'abonnement, puis 10 ans pour les pièces comptables (article L123-22 du code de commerce).
- **Mesures de sécurité** : aucune donnée de paiement stockée côté Ardoise ; délégation intégrale à Stripe.

## Traitement 5 — Sauvegardes

En place depuis le 17 septembre 2026 (`infra/backup.sh`, minuterie systemd `ardoise-backup.timer`).
Une restauration a été exercée le jour même dans une base jetable, et les 18 tables comparées à la
production. Voir `infra/sauvegardes.md`.

- **Finalité** : garantir la disponibilité et la récupération des données en cas d'incident.
- **Base légale** : intérêt légitime (continuité de service).
- **Données traitées** : copie intégrale de la base de données **et** des justificatifs (photos de reçus), qui vivent dans un volume distinct.
- **Destinataires** : aucun tiers en clair — la sauvegarde est chiffrée avant d'être écrite sur le disque.
- **Durée de conservation** : rotation à 30 jours, appliquée sur le serveur **et** sur toute copie hors-site ; au-delà, plus aucune copie ne subsiste.
- **Mesures de sécurité** : chiffrement `age` avec une clé publique ; la clé privée n'est **pas** présente sur le serveur, de sorte qu'une compromission du VPS ne livre que des archives illisibles.
- **Limite connue** : la copie hors-site est **manuelle** à ce jour. Le serveur reste seul détenteur permanent des archives ; sa perte resterait une perte de données récentes. `[À REMPLIR — destination distante retenue pour automatiser la recopie]`

## Droits des personnes

Export intégral (JSON) et suppression réelle sont disponibles directement dans l'application, sans
délai d'attente, pour tout groupe ou membre. Voir la politique de confidentialité publiée pour le détail
des droits.

## Transferts hors Union européenne

Les données sont hébergées **en Suisse**, donc hors de l'Union européenne. Ce transfert est licite
sans garantie supplémentaire : la Commission européenne a reconnu que la Suisse assure un niveau de
protection adéquat, par une décision d'adéquation renouvelée le 15 janvier 2024.

À revérifier si un sous-traitant change (changement d'hébergeur, d'outil de facturation, ou
destination des sauvegardes).
