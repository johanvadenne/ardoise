# Ardoise — Documentation produit et technique

> Nom de code provisoire : **Ardoise**. Remplacer partout le jour où le nom définitif est choisi.

**Slogan : « Chaque mois, on repart à zéro. »**

---

## 1. En un coup d'œil

| | |
|---|---|
| **Quoi** | Application de gestion de dépenses partagées |
| **Pour qui** | Colocations et foyers, c'est-à-dire la vie commune qui dure |
| **Contre qui** | Tricount, Splitwise, Sesterce |
| **Promesse** | Des comptes qui se clôturent chaque mois au lieu de s'accumuler indéfiniment |
| **Modèle** | Gratuit pour l'usage ponctuel, abonnement pour l'usage continu, payé par une seule personne du groupe |
| **Forme** | Application web installable (PWA), puis stores via Capacitor |

**Pitch en trois phrases.** Les applications de partage de dépenses sont conçues pour des voyages qui se terminent. En colocation, la liste grossit pendant des mois, personne ne sait plus ce qui a été soldé, et les comptes deviennent une source de tension. Ardoise clôture les comptes chaque mois, reporte le solde, archive la période, et vous repartez d'une page propre.

---

## 2. Le problème

Constats issus des retours publics d'utilisateurs de Tricount (avis stores, Trustpilot, forums) :

1. Impossible d'arrêter les comptes et de faire des totaux sur une période donnée.
2. Pas de dépenses récurrentes : loyer, box, électricité, assurance sont à ressaisir chaque mois.
3. Depuis la refonte de 2024, les répartitions personnalisées ne sont plus mémorisées et les demi-parts ont disparu.
4. Aucune gestion de l'arrivée ou du départ d'un colocataire en cours de mois.
5. Export détaillé accessible uniquement depuis la version web.
6. N'importe qui peut modifier une dépense ancienne sans laisser de trace.
7. L'application s'est chargée de fonctions bancaires (carte, eSIM, partage de photos) sans améliorer son cœur de métier.

Le point 7 est le plus structurant : Tricount appartient à une banque et sert d'entonnoir d'acquisition bancaire. Le partage de dépenses n'est pas leur produit, c'est leur appât.

---

## 3. Cible et positionnement

**Cible primaire.** Colocations de 2 à 6 personnes, et couples qui partagent les charges courantes.

**Cible secondaire, non adressée en V1.** Parents séparés qui partagent les frais d'enfants. Le moteur de calcul sera identique, le discours sera différent. À traiter comme un second produit plus tard, pas comme une extension de celui-ci.

**Hors cible assumé.** Le week-end entre amis et le voyage. Ils restent gratuits et servent de canal d'acquisition, mais la page d'accueil ne leur parle pas.

**Positionnement en une ligne.**
> Une application de comptes partagés. Rien d'autre. Pas de carte, pas de publicité, pas de banque.

---

## 4. Principes produit

Ces cinq règles sont non négociables et doivent pouvoir être opposées à n'importe quelle décision future.

1. **Aucune friction artificielle.** On ne limite jamais l'ajout de dépenses, l'ajout de membres ou la consultation pour pousser à payer. On facture ce qui coûte, jamais une douleur fabriquée.
2. **Les données ne sont jamais prises en otage.** Lecture, export et suppression complets restent gratuits, à vie, pour tout le monde.
3. **Aucune dégradation rétroactive.** Ce qui est gratuit aujourd'hui le reste pour ceux qui l'utilisent déjà.
4. **Zéro publicité, zéro traceur tiers, zéro affiliation bancaire.**
5. **Un seul membre doit pouvoir faire fonctionner le groupe.** Les autres n'ont ni compte à créer, ni application à installer.

---

## 5. Concepts du domaine

| Concept | Définition |
|---|---|
| **Groupe** | Unité de partage. Contient des membres, des dépenses, des périodes. Possède une devise principale. |
| **Membre** | Une personne dans un groupe. Peut exister sans compte utilisateur et sans appareil. |
| **Appareil** | Un navigateur ou un téléphone rattaché à un membre. Un membre peut avoir plusieurs appareils. |
| **Dépense** | Une somme avancée par un membre, répartie entre plusieurs membres. |
| **Répartition** | La façon dont une dépense est ventilée : parts égales, parts pondérées, pourcentages, montants fixes. |
| **Profil de répartition** | Une répartition nommée et réutilisable. Exemple : « Courses = 40/40/20 ». |
| **Dépense récurrente** | Un modèle qui génère automatiquement une dépense à date fixe. |
| **Période** | Un intervalle de temps, par défaut un mois calendaire. |
| **Clôture** | Action qui fige une période, calcule les soldes définitifs, archive, et reporte le reliquat. |
| **Solde** | Montant net qu'un membre doit ou qu'on lui doit. Jamais stocké, toujours recalculé. |
| **Remboursement** | Transfert d'argent d'un membre vers un autre, qui réduit les soldes. |
| **Événement** | Unité atomique du journal. Tout changement d'état est un événement. |

---

## 6. Règles métier

### 6.1 Argent

- Tous les montants sont des **entiers en centimes**. Jamais de nombre à virgule flottante, nulle part, ni en base, ni en mémoire, ni sur le réseau.
- La devise est portée par le groupe. Le multidevises n'est pas en V1.

### 6.2 Répartition

Quatre modes :

| Mode | Saisie | Exemple sur 100 € à 3 |
|---|---|---|
| Parts égales | rien | 33,34 / 33,33 / 33,33 |
| Parts pondérées | un entier ou demi-entier par membre | 2 / 1 / 1 → 50 / 25 / 25 |
| Pourcentages | un pourcentage par membre, somme = 100 | 40 / 40 / 20 |
| Montants fixes | un montant par membre, somme = total | 60 / 25 / 15 |

**Gestion du reste.** Après division entière, le ou les centimes restants sont attribués de façon déterministe, par ordre croissant d'identifiant de membre. Le résultat de la ventilation est **stocké dans l'événement**, jamais recalculé après coup, pour qu'un changement d'algorithme ne modifie pas l'historique.

### 6.3 Soldes et règlement

- Le solde d'un membre est la somme de ce qu'il a avancé, moins la somme de ce qui lui est imputé, plus ou moins les remboursements.
- La somme des soldes d'un groupe vaut toujours zéro. C'est un invariant à tester automatiquement.
- La **simplification des dettes** utilise un algorithme glouton : on trie créanciers et débiteurs, on apparie le plus gros débiteur au plus gros créancier, on itère. Elle produit le nombre minimal de virements dans la grande majorité des cas, ce qui suffit largement.

### 6.4 Clôture de période

Au moment de la clôture :

1. Tous les événements de la période sont figés et deviennent non modifiables.
2. Les soldes de la période sont calculés et archivés.
3. Un solde reporté est créé en ouverture de la période suivante.
4. Un récapitulatif exportable est généré.

Une clôture peut être **annulée** par un événement de réouverture, qui laisse une trace. On n'efface jamais.

### 6.5 Traçabilité

Toute modification ou suppression est un événement ajouté au journal, jamais une réécriture. L'historique des modifications d'une dépense est donc disponible par construction, avec l'auteur et la date.

---

## 7. Périmètre de la V1

### Dans la V1

- Création de groupe, devise, membres
- Lien d'invitation ouvrant le groupe **sans compte ni installation**
- Ajout, modification, suppression de dépenses
- Les quatre modes de répartition, avec demi-parts
- Profils de répartition mémorisés et réutilisables
- Dépenses récurrentes
- Clôture de période mensuelle avec report de solde
- Soldes en temps réel et simplification des dettes
- Remboursements, avec QR code de virement européen
- Justificatif photo par dépense, compressé côté client
- Historique des modifications
- Fonctionnement hors ligne complet et synchronisation par lots
- Export CSV et PDF depuis n'importe quelle plateforme
- Abonnement Stripe et parcours de résiliation conforme
- Suppression de compte et export intégral

### Explicitement hors V1

Multidevises, prorata d'arrivée et de départ de colocataire, budget prévisionnel, appels de fonds, prêts entre membres, cagnotte commune, soldes croisés entre groupes, regroupement de membres, répartition au prorata des revenus, multi-payeurs, contributions non monétaires, rapprochement bancaire, temps réel, notifications push.

---

## 8. Modèle économique

**Principe.** C'est le **groupe** qui est premium, pas l'utilisateur. Une seule personne paie, tous les membres en profitent. La grande majorité des utilisateurs ne voit jamais d'écran de vente.

| Gratuit, sans limite de temps ni de membres | Payant |
|---|---|
| Créer un groupe | Dépenses récurrentes |
| Ajouter des dépenses | Clôture de période et archives |
| Tous les modes de répartition | Historique au-delà de 12 mois |
| Voir les soldes | Justificatifs photo au-delà de 20 |
| Solder les comptes | Exports détaillés |
| Exporter et supprimer ses données | Profils de répartition mémorisés |

**Tarifs.** 2,50 €/mois, 20 €/an, ou 39 € à vie. L'abonnement du groupe peut être ajouté comme une dépense partagée dans l'application elle-même, ce qui le fait retomber à 3 ou 4 € par personne et par an.

**Quand on propose.** Jamais avant d'avoir rendu service. Les trois bons moments : à la fin du premier mois d'utilisation quand on propose la première clôture, au vingtième justificatif, au moment d'un export.

**Facturation sur le web**, via Stripe, pour éviter la commission des stores.

---

## 9. Architecture technique

### 9.1 Pile

| Couche | Choix |
|---|---|
| Client | Svelte + SvelteKit, build statique, PWA installable |
| Base locale | Dexie (IndexedDB) |
| Stores mobiles | Capacitor, après la V1, même base de code |
| Logique métier | Paquet TypeScript pur, partagé client et serveur |
| API | Hono (TypeScript) |
| Base serveur | PostgreSQL 16 |
| Accès base | Drizzle ou Kysely, pool limité à 10 connexions |
| Fichiers | Volume disque local, derrière une interface `Storage` |
| Proxy | Caddy, HTTPS automatique |
| Conteneurs | Docker Compose, 3 conteneurs |
| Hébergement | VPS Infomaniak, 1 vCPU / 2 Go / 20 Go, 2 Go de swap |
| Build | GitHub Actions, image poussée sur le registre, `pull` sur le VPS |
| Sauvegardes | `pg_dump` chiffré `age` quotidien vers dépôt Git privé, `rsync` des photos vers machine personnelle |
| Paiement | Stripe |
| Emails | Resend ou Brevo |
| Erreurs | Sentry |
| Site vitrine | Astro statique, hébergement mutualisé, projet séparé |

### 9.2 Cinq principes d'architecture

1. **Journal d'événements en ajout seul.** Rien n'est modifié en place. Les soldes sont recalculés, jamais stockés comme vérité.
2. **Toute lecture est locale.** L'interface n'attend jamais le réseau pour afficher.
3. **Synchronisation par lots**, à l'ouverture de l'application et au retour au premier plan. Pas de websockets en V1.
4. **Le serveur fait autorité** sur tous les calculs d'argent. Le client calcule pour l'affichage immédiat, le serveur tranche.
5. **Événements idempotents**, identifiant UUID v7 généré par le client. Rejouer deux fois le même lot est sans effet.

### 9.3 Pourquoi pas de CRDT

Sur de l'argent, la fusion automatique de deux modifications concurrentes est sémantiquement fausse. On veut que les deux modifications existent, horodatées, et que la dernière l'emporte explicitement. Un journal en ajout seul procure les propriétés utiles d'un CRDT sans dépendre d'une bibliothèque tierce.

---

## 10. Modèle de données

### 10.1 Table maîtresse

```sql
CREATE TABLE events (
  id              UUID PRIMARY KEY,          -- UUID v7 généré par le client
  group_id        UUID NOT NULL,
  seq             BIGSERIAL NOT NULL,        -- ordre serveur, curseur de synchro
  type            TEXT NOT NULL,
  payload         JSONB NOT NULL,
  actor_member_id UUID,
  device_id       UUID,
  client_ts       TIMESTAMPTZ NOT NULL,      -- horloge du client, informatif
  server_ts       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON events (group_id, seq);
```

`seq` est l'ordre de vérité. `client_ts` sert uniquement à l'affichage et au départage en cas d'égalité.

### 10.2 Projections

Reconstructibles intégralement depuis `events`. Si elles sont perdues ou corrompues, on les rejoue.

`groups`, `members`, `devices`, `expenses`, `expense_shares`, `settlements`, `recurring_expenses`, `split_profiles`, `periods`, `attachments`

### 10.3 Tables hors journal

`invites` (jeton haché, groupe, expiration), `subscriptions` (groupe, identifiants Stripe, statut, échéance), `users` (optionnel, sert seulement à retrouver ses groupes).

### 10.4 Types d'événements de la V1

```
group.created            group.updated
member.added             member.updated           member.removed
device.linked
expense.created          expense.updated          expense.deleted
settlement.created       settlement.deleted
recurring.created        recurring.updated        recurring.deleted
split_profile.created    split_profile.updated    split_profile.deleted
attachment.added         attachment.removed
period.closed            period.reopened
```

**Règle d'or.** Un type d'événement, une fois publié, n'est jamais modifié ni supprimé. Toute évolution passe par un nouveau type ou par un champ optionnel ajouté au `payload`. Prévoir un champ `v` dans chaque `payload` dès le premier jour.

---

## 11. API de synchronisation

Trois routes suffisent.

| Route | Rôle |
|---|---|
| `POST /v1/groups/:id/events` | Pousser un lot d'événements. Idempotent sur `id`. Retourne le `seq` attribué à chacun. |
| `GET /v1/groups/:id/events?since=<seq>` | Tirer tout ce qui est postérieur au curseur local. |
| `GET /v1/groups/:id/snapshot` | Amorçage d'un nouvel appareil : état projeté + `seq` courant. |

Le client conserve un `seq` par groupe et une file d'événements non encore acceptés. Cycle de synchronisation : pousser la file, puis tirer depuis le curseur, puis rejouer localement.

**Authentification.** Jeton signé porté par le lien d'invitation, échangé contre un jeton d'appareil à longue durée de vie, stocké localement.

---

## 12. Sécurité, confidentialité, obligations

- **Accès par lien.** Quiconque détient le lien voit les finances du groupe. Prévoir la révocation du lien et un verrouillage optionnel par code.
- **RGPD.** Base légale contractuelle. Export intégral et suppression réelle disponibles dès la V1. Données hébergées en Europe. Registre des traitements et politique de confidentialité à rédiger avant la mise en ligne.
- **Résiliation en trois clics.** Obligatoire depuis le 1<sup>er</sup> juin 2023 pour tout abonnement souscrit en ligne, article L215-1-1 du code de la consommation. Bouton accessible en permanence, sans appel ni justificatif. Sanction jusqu'à 15 000 € pour une personne physique. À placer directement sur la page tarifs, pas caché dans les réglages.
- **Statut.** Micro-entreprise à créer avant l'ouverture du compte Stripe, pas la veille du lancement.
- **Sauvegardes.** Automatiques dès le premier utilisateur, et **une restauration complète testée** avant l'ouverture au public.

---

## 13. Après la V1

Ordre indicatif, à réévaluer selon les retours réels :

**V1.1** — prorata d'arrivée et de départ, récapitulatif par email pour les membres sans application, duplication de groupe.

**V1.2** — budget prévisionnel, cagnotte commune, prêts entre membres, multi-payeurs sur une dépense.

**V2** — multidevises sérieux, appels de fonds, contributions non monétaires, répartition au prorata des revenus, rôles et permissions.

**Jamais sans preuve de demande** — soldes croisés entre groupes, rapprochement bancaire. Les deux sont des puits sans fond.
