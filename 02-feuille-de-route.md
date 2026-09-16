# Ardoise — Feuille de route et tâches de développement

---

## 0. Les règles du jeu

À lire avant chaque séance de travail.

1. **La date de publication est fixe. Le périmètre s'ajuste à la date, jamais l'inverse.** En cas de retard, on coupe des fonctions, on ne décale pas.
2. **Aucune fonction nouvelle tant que ce n'est pas en ligne**, même si elle ne prend que deux heures. La liste des idées va dans `idees.md` et n'en sort pas avant la mise en ligne.
3. **Fini** signifie : déployé en production, utilisé par dix personnes que tu ne connais pas.
4. La réussite de ce projet se mesure au fait d'avoir publié, pas au chiffre d'affaires.

**Charge totale estimée : 48 jours de travail.**

| Rythme | Durée | Publication |
|---|---|---|
| Temps plein | 10 semaines | fin novembre 2026 |
| 15 h par semaine | 24 semaines | fin février 2027 |
| 8 h par semaine | 45 semaines | trop lent, réduire le périmètre |

> **Date de publication retenue : \_\_\_\_\_\_\_\_\_\_**
> À écrire maintenant, avant d'ouvrir l'éditeur.

---

## 1. Vue d'ensemble des lots

| Lot | Contenu | Charge |
|---|---|---|
| 0 | Socle technique et infrastructure | 8 j |
| 1 | Cœur fonctionnel | 12 j |
| 2 | Les différenciateurs | 8 j |
| 3 | Hors ligne et fiabilité | 6 j |
| 4 | Monétisation et conformité | 6 j |
| 5 | Finition, bêta, lancement | 8 j |

L'ordre compte. Le lot 0 contient les décisions coûteuses à changer plus tard. Le lot 2 contient ce qui justifie l'existence du produit : si tu dois couper, coupe ailleurs.

---

## Lot 0 — Socle technique (8 j)

### Dépôt et outillage
- [ ] Monorepo : `apps/web`, `apps/api`, `packages/core`, `infra`
- [ ] TypeScript strict, ESLint, Prettier, Vitest
- [ ] `packages/core` : types d'événements, aucune dépendance externe

### Logique métier — à écrire en premier, en TDD
- [ ] Type `Money` en entiers de centimes, jamais de flottant
- [ ] Les quatre modes de répartition
- [ ] Attribution déterministe du reste après division
- [ ] Calcul des soldes par rejeu du journal
- [ ] Simplification des dettes, algorithme glouton
- [ ] Test d'invariant : la somme des soldes vaut toujours zéro
- [ ] Tests sur cas tordus : montants à 0, membre retiré avec dette, dépense modifiée après clôture

### Base de données
- [ ] Table `events` avec `seq BIGSERIAL` et index `(group_id, seq)`
- [ ] Tables de projection
- [ ] Fonction de rejeu complet du journal vers les projections
- [ ] Migrations versionnées

### API
- [ ] Squelette Hono, validation Zod sur toutes les entrées
- [ ] `POST /v1/groups/:id/events`, idempotent sur l'identifiant d'événement
- [ ] `GET /v1/groups/:id/events?since=`
- [ ] `GET /v1/groups/:id/snapshot`
- [ ] Jetons signés, jeton d'appareil

### Infrastructure
- [ ] VPS : utilisateur non root, SSH par clé, pare-feu, `fail2ban`
- [ ] **2 Go de swap** ajoutés immédiatement
- [ ] Docker Compose : Caddy, API, Postgres
- [ ] Postgres accordé à 2 Go : `shared_buffers 256MB`, `max_connections 20`
- [ ] GitHub Actions : build de l'image, push sur le registre
- [ ] Script de déploiement : `pull` + `up` sur le VPS, aucun build sur la machine
- [ ] `pg_dump` chiffré `age`, poussé quotidiennement sur un dépôt Git privé
- [ ] **Restauration testée en repartant d'une machine vide**

---

## Lot 1 — Cœur fonctionnel (12 j)

### Client, fondations
- [ ] SvelteKit en build statique, manifeste PWA, service worker
- [ ] Dexie : tables `events`, projections, file d'attente
- [ ] Moteur de rejeu local utilisant `packages/core`
- [ ] Store de synchronisation : curseur `seq`, file, cycle pousser puis tirer

### Groupes et membres
- [ ] Créer un groupe, choisir la devise
- [ ] Ajouter, renommer, retirer un membre
- [ ] Générer un lien d'invitation, le révoquer
- [ ] **Ouvrir un groupe depuis un lien, sans compte ni installation** — à tester sur un téléphone qui n'a jamais vu l'application
- [ ] Rattacher un appareil à un membre existant

### Dépenses
- [ ] Ajouter une dépense : montant, libellé, date, payeur, catégorie
- [ ] Sélecteur de répartition, les quatre modes
- [ ] Aperçu en direct de la ventilation, au centime
- [ ] Modifier, supprimer, consulter l'historique des modifications
- [ ] Liste des dépenses, recherche, filtre par membre et par mois

### Soldes et remboursements
- [ ] Écran des soldes, qui doit quoi à qui
- [ ] Suggestion de virements simplifiés
- [ ] Enregistrer un remboursement
- [ ] **QR code de virement européen** avec IBAN du bénéficiaire, montant, référence

### Justificatifs
- [ ] Compression côté client : 1600 px, WebP, cible 150 Ko
- [ ] Envoi, stockage sur volume disque **derrière une interface `Storage`**
- [ ] Affichage, suppression, quota par groupe

---

## Lot 2 — Les différenciateurs (8 j)

C'est ce qui fait exister le produit. Ne pas rogner ici.

### Profils de répartition mémorisés
- [ ] Créer, nommer, modifier un profil
- [ ] L'appliquer en un geste depuis l'écran de dépense
- [ ] Profil par défaut du groupe
- [ ] Demi-parts

### Dépenses récurrentes
- [ ] Créer un modèle : montant fixe ou variable, jour du mois, répartition
- [ ] Génération automatique côté serveur, tâche quotidienne
- [ ] Notification dans l'application, validation ou correction avant clôture
- [ ] Suspendre, reprendre, supprimer

### Clôture de période
- [ ] Écran de période : dépenses, totaux, soldes
- [ ] Aperçu avant clôture
- [ ] Événement `period.closed` : gel, archivage, report du solde
- [ ] Verrouillage des événements antérieurs, message clair en cas de tentative de modification
- [ ] Réouverture avec trace
- [ ] Récapitulatif de période, PDF

### Exports
- [ ] CSV complet des dépenses et remboursements
- [ ] PDF lisible d'une période
- [ ] **Export intégral** du groupe en JSON, gratuit, accessible à tous

---

## Lot 3 — Hors ligne et fiabilité (6 j)

- [ ] Écriture locale immédiate, envoi différé
- [ ] File d'attente persistante, relance à la reconnexion
- [ ] Indicateur d'état de synchronisation, discret mais présent
- [ ] Gestion des rejets serveur : quota, période close, groupe supprimé
- [ ] Amorçage d'un nouvel appareil par `snapshot` puis rattrapage
- [ ] **Scénarios à tester en dur** : mode avion pendant 3 jours puis retour ; deux appareils modifiant la même dépense hors ligne ; onglet fermé en pleine synchronisation ; horloge du téléphone fausse de 2 jours
- [ ] Purge des événements locaux anciens, conservation des projections
- [ ] Journalisation des erreurs vers Sentry

---

## Lot 4 — Monétisation et conformité (6 j)

- [ ] Stripe : produits, tarifs mensuel, annuel, à vie
- [ ] Parcours d'abonnement web, abonnement porté par le **groupe**
- [ ] Webhooks : activation, échec de paiement, expiration
- [ ] Verrous de fonctions, avec message honnête, jamais de blocage en lecture
- [ ] Les trois moments de proposition : première clôture, vingtième justificatif, export
- [ ] Ajouter l'abonnement comme dépense partagée du groupe
- [ ] **Bouton de résiliation sur la page tarifs**, conforme L215-1-1
- [ ] Email de rappel avant renouvellement automatique
- [ ] Suppression de compte et de groupe, réelle, avec export proposé avant
- [ ] CGU, CGV, politique de confidentialité, mentions légales
- [ ] Registre des traitements RGPD
- [ ] Micro-entreprise créée, SIRET obtenu

---

## Lot 5 — Finition, bêta, lancement (8 j)

### Produit
- [ ] Parcours de premier lancement : créer le groupe, inviter, première dépense, en moins de 90 secondes
- [ ] États vides soignés, ce sont les écrans les plus vus au début
- [ ] Accessibilité : contrastes, tailles de cible, navigation clavier
- [ ] Passage complet sur petit écran et sur connexion lente
- [ ] Budget de poids de la page d'entrée : moins de 200 Ko

### Site
- [ ] Astro statique sur l'hébergement mutualisé
- [ ] Page d'accueil, titre **« Chaque mois, on repart à zéro. »**
- [ ] Page tarifs avec le bouton de résiliation visible
- [ ] Page « pourquoi pas de publicité » qui porte les cinq principes
- [ ] Formulaire de contact et adresse de support

### Bêta
- [ ] 10 testeurs recrutés, dont au moins deux colocations réelles
- [ ] 3 semaines d'usage réel, aucune fonction ajoutée pendant cette période
- [ ] Correction des bugs bloquants uniquement

### Lancement
- [ ] Sauvegardes vérifiées une dernière fois, restauration testée
- [ ] Sentry actif, alertes configurées
- [ ] Publication
- [ ] Annonce dans les groupes de colocataires, sur Indie Hackers, sur les forums français
- [ ] Réponse personnelle à chaque retour, pendant le premier mois

---

## 2. Définition de « fini » pour la V1

À cocher intégralement avant d'annoncer quoi que ce soit.

- [ ] Un inconnu crée un groupe, invite trois personnes et ajoute une dépense sans aide
- [ ] Un invité ouvre le lien sur son téléphone sans installer ni créer de compte
- [ ] L'application fonctionne intégralement en mode avion, puis se resynchronise
- [ ] Une clôture mensuelle complète a été faite sur un vrai mois de données
- [ ] Un export intégral a été produit et relu
- [ ] Un abonnement a été souscrit, puis résilié, par une vraie personne
- [ ] La base a été restaurée à partir d'une sauvegarde, sur une machine vide
- [ ] La somme des soldes vaut zéro sur tous les groupes de test
- [ ] Les mentions légales, CGV et politique de confidentialité sont en ligne

---

## 3. Ce qu'on coupe en premier, dans l'ordre

En cas de retard, on sacrifie dans cet ordre exact :

1. Le QR code de virement → un simple copier-coller d'IBAN suffit
2. L'export PDF → le CSV suffit
3. Les justificatifs photo → repoussés en V1.1, ce qui allège aussi le stockage
4. Les catégories de dépenses
5. Les dépenses récurrentes à montant variable → garder uniquement le montant fixe

**Jamais coupés :** la clôture de période, le lien d'invitation sans compte, le fonctionnement hors ligne, l'export des données, les sauvegardes.

---

## 4. Après le lancement

Pas de développement pendant **un mois**. Uniquement du support, des corrections et des conversations avec les utilisateurs. C'est la phase la plus rentable du projet et celle que tout le monde saute.

Puis, par ordre :

**V1.1** — prorata d'arrivée et de départ d'un colocataire, récapitulatif par email pour les membres sans application, duplication de groupe, notifications réglables par groupe.

**V1.2** — budget prévisionnel, cagnotte commune, prêts entre membres, multi-payeurs sur une dépense.

**V2** — multidevises, appels de fonds, contributions non monétaires, répartition au prorata des revenus, rôles et permissions, packaging Capacitor pour les stores.

---

## 5. Les cinq indicateurs à suivre

Deux suffiraient, mais ceux-là racontent toute l'histoire.

| Indicateur | Ce qu'il dit | Seuil qui doit t'alerter |
|---|---|---|
| Groupes créés par semaine | acquisition | — |
| Taux de groupes atteignant 3 membres actifs | **adoption de groupe, ton risque n°1** | sous 40 % |
| Taux de groupes encore actifs à 30 jours | rétention | sous 25 % |
| Taux de groupes ayant fait une clôture | ton différenciateur est-il compris | sous 20 % |
| Conversion en abonnement | revenu | sous 2 % |

Si le deuxième est mauvais, le problème est dans le parcours d'invitation, pas dans le produit. Si le quatrième est mauvais, ton argument principal n'est pas compris et c'est la page d'accueil qu'il faut refaire, pas le code.
