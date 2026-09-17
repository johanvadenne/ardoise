En France, la DSP2 permet, avec le consentement de l'utilisateur, à un service d'accéder aux données de son compte bancaire. ([ACPR][1])

### Le fonctionnement que je viserais

Exemple : voyage à 4.

**1. L'utilisateur rejoint le voyage**

> Voyage Espagne — 4 personnes

**2. Il connecte son compte bancaire**

> « Connecter ma banque »

Il choisit sa banque et autorise ton application à accéder aux transactions.

**3. Ton backend récupère les transactions**

Par exemple :

```text
17/09  19:42
CARREFOUR MARKET
-42,80 €
```

**4. Ton application détecte automatiquement que c'est probablement une dépense**

Elle peut créer :

```text
🛒 Carrefour
42,80 €

Payé par : Johan
Participants :
☑ Johan
☑ Thomas
☑ Lucas
☑ Maxime
```

Il reste simplement à confirmer.

---

## Et tu peux aller beaucoup plus loin

L'objectif pourrait être de réduire l'intervention humaine à **un simple swipe/confirmation**.

Par exemple :

```text
       NOUVELLE DÉPENSE

       🍕 Pizzeria Napoli

          64,00 €

       Payé par Johan

       ┌─────────────────┐
       │ Tout le groupe  │
       └─────────────────┘

       ← Ignorer    Ajouter →
```

Et pour les dépenses récurrentes :

```text
Carrefour
42,80 €

☑ Johan
☑ Thomas
☑ Lucas
☑ Maxime

Mémoriser pour ce commerçant
```

La prochaine fois :

```text
CARREFOUR MARKET
-38,20 €

→ automatiquement ajouté au voyage
```

---

# Techniquement, tu n'as pas besoin de connecter chaque banque

C'est là que ça devient intéressant.

Des acteurs comme Powens fournissent une API d'agrégation bancaire. Leur service annonce actuellement **1 800+ banques et plateformes européennes**, avec récupération et normalisation des transactions. ([Powens][2])

Tu aurais donc :

```text
                 TON APPLICATION
                       │
                       ▼
                ┌──────────────┐
                │    Powens    │
                └──────┬───────┘
                       │
          ┌────────────┼────────────┐
          ▼            ▼            ▼
       BNP          Crédit        Banque X
                   Agricole
```

Ton application ne s'occupe donc pas directement des centaines d'API bancaires.

[Powens — API Transactions](https://www.powens.com/fr/produits/transactions/?utm_source=chatgpt.com)

Il existe également Tink, qui annonce 6 000+ connexions bancaires dans 18 pays européens. ([Tink][3])

---

# Mais il y a un problème important

**Une transaction bancaire ne contient pas forcément suffisamment d'informations pour savoir qui doit payer.**

Par exemple :

```text
UBER
-27,50 €
```

Ton application sait :

* Johan a payé 27,50 €
* commerçant : Uber
* date : aujourd'hui

Mais elle ne sait pas automatiquement :

* si c'était pour tout le groupe ;
* uniquement pour Johan ;
* pour Johan + Thomas ;
* si c'était un trajet personnel ;
* etc.

Donc je ferais une distinction :

### Niveau 1 — automatique

```text
Transaction bancaire
       ↓
Détection
       ↓
Nouvelle dépense
       ↓
Utilisateur confirme
```

### Niveau 2 — intelligent

L'application apprend les habitudes :

```text
Restaurant
→ généralement tout le groupe

Supermarché
→ généralement tout le groupe

Essence
→ généralement conducteur + passagers

Achat personnel
→ généralement Johan uniquement
```

### Niveau 3 — presque totalement automatique

Après suffisamment d'utilisation :

```text
Carte bancaire
     ↓
Transaction
     ↓
Reconnaissance commerçant
     ↓
Contexte du voyage
     ↓
Règles utilisateur
     ↓
Dépense créée automatiquement
     ↓
Répartition automatique
```

Et l'utilisateur reçoit simplement :

> **Dépense ajoutée : 38,20 € chez Carrefour — 4 participants**

avec éventuellement **Annuler**.

---

# Tu peux même éviter que tout le monde connecte sa banque

C'est une architecture que je trouve particulièrement intéressante pour ton cas.

Seul **le payeur** connecte son compte bancaire.

Par exemple :

```text
Voyage
├── Johan 🔗 Banque
├── Thomas
├── Lucas
└── Maxime
```

Johan achète :

```text
Carrefour - 87 €
```

Ton application détecte :

```text
Johan a payé 87 €
```

et crée :

```text
Johan → avance 87 €

Johan       21,75 €
Thomas      21,75 €
Lucas       21,75 €
Maxime      21,75 €
```

Thomas n'a pas besoin de connecter son compte.

---

# Et tu peux ajouter une deuxième automatisation très intéressante

**La reconnaissance du voyage.**

Supposons que l'utilisateur ait plusieurs groupes :

```text
🏖️ Espagne 2026
🏠 Coloc
🎿 Ski 2027
👨‍👩‍👧 Vacances famille
```

Une transaction arrive :

```text
DECATHLON
-132 €
```

L'application pourrait demander :

> Pour quel groupe ?

```text
🏖️ Espagne 2026
🏠 Coloc
🎿 Ski 2027
❓ Personnel
```

Une fois confirmé, elle mémorise éventuellement :

```text
DECATHLON
→ ne pas automatiquement associer
```

Alors qu'un paiement effectué pendant un voyage pourrait être automatiquement rattaché au voyage actif.

---

## Attention au délai

Il ne faut pas concevoir ton UX comme :

> « Je paie par carte → l'application reçoit instantanément la transaction. »

Les API d'agrégation bancaire fonctionnent avec des synchronisations périodiques. Powens indique notamment des mises à jour quotidiennes, avec selon les établissements jusqu'à plusieurs actualisations par jour. ([Powens][2])

Donc ton produit devrait plutôt fonctionner comme :

```text
Paiement par carte
       ↓
Transaction bancaire disponible
       ↓
Synchronisation
       ↓
Détection
       ↓
Notification
       ↓
Confirmation
```

et **pas** comme un terminal bancaire temps réel.

---

# Pour ton application, je construirais donc ça comme ça

```text
                    ┌─────────────────────┐
                    │    BANQUE DU USER   │
                    └──────────┬──────────┘
                               │
                         Open Banking
                               │
                               ▼
                    ┌─────────────────────┐
                    │      POWENS         │
                    │   / autre provider  │
                    └──────────┬──────────┘
                               │
                         transactions
                               ▼
                    ┌─────────────────────┐
                    │   TON BACKEND       │
                    │                     │
                    │ • déduplication     │
                    │ • catégorisation    │
                    │ • commerçant        │
                    │ • règles            │
                    │ • groupe actif      │
                    └──────────┬──────────┘
                               │
                               ▼
                    ┌─────────────────────┐
                    │    DÉPENSE         │
                    │                     │
                    │ 42,80 €             │
                    │ Carrefour           │
                    │ Johan → 4 personnes │
                    └─────────────────────┘
```

Et avec ton orientation **Rust + PostgreSQL + frontend web**, ça colle très bien techniquement.

Le vrai sujet à étudier avant de coder cette partie n'est donc pas la difficulté technique : **c'est le coût de l'Open Banking, les obligations réglementaires/contractuelles et la gestion des données financières personnelles.** Powens, par exemple, fournit précisément une infrastructure où le consentement utilisateur et le cadre DSP2 sont pris en charge dans le service. ([Powens][2])

**À mon avis, le concept devient nettement plus intéressant si tu pousses l'idée jusqu'à “zéro saisie manuelle” : l'utilisateur connecte sa banque une fois, et ton application transforme ensuite automatiquement les transactions en dépenses de groupe, avec seulement les cas ambigus à confirmer.**

[1]: https://acpr.banque-france.fr/fr/publications-et-statistiques/publications/lopen-banking-en-france?utm_source=chatgpt.com "L’Open banking en France | Autorité de contrôle prudentiel et de résolution"
[2]: https://www.powens.com/fr/produits/transactions/?utm_source=chatgpt.com "Transaction Banking Data API | Powens"
[3]: https://tink.com/fr/produits/transactions/?utm_source=chatgpt.com "Transactions | Produit | Tink"
