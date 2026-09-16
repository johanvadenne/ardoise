# Registre des traitements RGPD — Ardoise

**Statut : brouillon.** Ce document est un point de départ structurel, pas un registre finalisé. Les
champs marqués `[À REMPLIR]` doivent être complétés avec les informations réelles avant l'ouverture du
service au public, idéalement avec la relecture d'un professionnel (avocat, DPO externe, ou la
documentation de la CNIL pour une TPE). Document interne — ne pas publier sur le site.

## Responsable du traitement

`[À REMPLIR — nom, statut, adresse, contact]`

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
- **Mesures de sécurité** : journal d'événements en écriture seule, sauvegardes régulières.

## Traitement 3 — Facturation de l'abonnement

- **Finalité** : facturer l'abonnement payant d'un groupe.
- **Base légale** : exécution du contrat.
- **Données traitées** : identifiant client Stripe, statut d'abonnement, date de fin de période — aucune coordonnée bancaire.
- **Personnes concernées** : groupes ayant souscrit un abonnement.
- **Destinataires** : Stripe (sous-traitant, traitement des paiements).
- **Durée de conservation** : durée de l'abonnement, plus `[À REMPLIR — durée légale de conservation des données de facturation, généralement 10 ans côté comptable]`.
- **Mesures de sécurité** : aucune donnée de paiement stockée côté Ardoise ; délégation intégrale à Stripe.

## Traitement 4 — Sauvegardes

- **Finalité** : garantir la disponibilité et la récupération des données en cas d'incident.
- **Base légale** : intérêt légitime (continuité de service).
- **Données traitées** : copie intégrale de la base de données.
- **Destinataires** : aucun tiers, sauvegardes stockées `[À REMPLIR — lieu de stockage des sauvegardes]`.
- **Durée de conservation** : `[À REMPLIR — politique de rotation des sauvegardes]`.
- **Mesures de sécurité** : `[À REMPLIR — chiffrement au repos des sauvegardes]`.

## Droits des personnes

Export intégral (JSON) et suppression réelle sont disponibles directement dans l'application, sans
délai d'attente, pour tout groupe ou membre. Voir la politique de confidentialité publiée pour le détail
des droits.

## Transferts hors Union européenne

Aucun transfert hors UE identifié à ce jour. `[À REMPLIR — à revérifier si un sous-traitant change (ex. changement d'hébergeur ou d'outil de facturation)]`
