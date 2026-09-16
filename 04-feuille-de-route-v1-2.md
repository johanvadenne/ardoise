# Ardoise — Feuille de route V1.2

> À lire après `03-feuille-de-route-v1-1.md`.

**Thème de la V1.2 : tout l'argent du groupe.**

Jusqu'ici le produit ne sait représenter qu'une seule chose : une dépense, un payeur, des parts. Or l'argent d'une colocation ne tient pas dans cette case. On paie à deux, on met dans un pot commun, on se dépanne de 200 €, on essaie de ne pas dépasser un budget. La V1.2 élargit le modèle pour couvrir ces cas.

---

## ⚠ La version la plus risquée du projet

Les V1 et V1.1 ajoutaient des champs. **La V1.2 touche au cœur du modèle de données.** C'est la première fois qu'un bug de rejeu peut corrompre silencieusement des soldes déjà calculés chez des utilisateurs réels.

Trois conséquences non négociables :

1. **Aucun type d'événement publié n'est modifié.** On crée des versions. `expense.created` v1 continue d'exister et de se rejouer, pour toujours.
2. **Rejeu complet validé sur une copie de la production** avant tout déploiement, avec comparaison des soldes avant et après. Un seul centime d'écart annule le déploiement.
3. **Plan de retour arrière écrit** avant de commencer, pas pendant l'incident.

Si tu ne fais qu'une chose de cette feuille de route, fais le lot E.

---

## 0. Charge et découpage

| Lot | Contenu | Charge |
|---|---|---|
| A | Multi-payeurs sur une dépense | 5 j |
| B | Cagnotte commune | 6 j |
| C | Prêts entre membres | 4 j |
| D | Budget prévisionnel | 5 j |
| E | Sûreté du modèle et migration | 4 j |

**Total : 24 jours.** C'est trop pour une version mineure.

**Découpage recommandé :**

| Version | Lots | Charge |
|---|---|---|
| **V1.2** | A + C + E | 13 j |
| **V1.3** | B + D + E allégé | 12 j |

A et C corrigent des cas que ton modèle représente **faussement** aujourd'hui. B et D ajoutent des fonctions nouvelles. On corrige avant d'ajouter.

Si tu tiens à tout livrer d'un bloc, assume trois mois et une seule occasion de communiquer au lieu de deux.

---

## 1. Ce qui décide du contenu

| Si… | Alors… |
|---|---|
| Les tickets de support parlent surtout de « on a payé à deux » | Lot A en priorité, et il suffit pour une version |
| Des utilisateurs bricolent une cagnotte en créant un faux membre | Lot B remonte devant le lot C |
| Personne ne mentionne le budget en un an d'usage | Supprimer le lot D, pas le repousser |
| La rétention est retombée sous 25 % | Aucun développement, retour aux conversations |

Le lot D est le seul des quatre qui ne touche pas au calcul des soldes. C'est donc le moins risqué, et aussi le premier à sacrifier.

---

## Lot A — Multi-payeurs (5 j)

Le resto à 180 € : l'un met 120 € en carte, l'autre complète 60 € en espèces. Aujourd'hui il faut créer deux dépenses artificielles, ce qui casse la lecture et empêche d'attacher un seul justificatif.

### Règles métier

1. Une dépense porte désormais une liste d'**avances** : `[{membre, montant}]`.
2. La somme des avances est strictement égale au montant total. Contrôle bloquant à la saisie.
3. La répartition des **charges** reste totalement indépendante des avances. On peut avancer sans être imputé, et l'inverse.
4. Une dépense V1 est équivalente à une dépense avec une seule avance couvrant 100 % du montant. La migration est donc une simple lecture, pas une réécriture.

### Événements

```
expense.created   v2   → payload.payers: [{member_id, amount_cents}]
expense.updated   v2   → idem
```

La v1 garde son champ `payer_id` unique. Le moteur de rejeu gère les deux versions et normalise en interne vers la forme `payers[]`.

### Tâches

- [ ] Champ `v` lu et respecté par le moteur de rejeu
- [ ] Normalisation v1 → forme interne, sans réécriture du journal
- [ ] Saisie : un payeur par défaut, bascule « payé à plusieurs » repliée
- [ ] Contrôle de somme en direct, avec le reste à affecter affiché
- [ ] Bouton de répartition automatique du reste entre les payeurs
- [ ] Affichage lisible dans la liste : « avancé par Léa et Marc »
- [ ] Calcul des soldes adapté, invariant somme = zéro revérifié
- [ ] Exports CSV et PDF mis à jour
- [ ] Tests de rejeu mixte : un groupe contenant des événements v1 et v2

### Gratuit ou payant

**Gratuit.** Ce n'est pas une fonctionnalité, c'est une correction de justesse. Le facturer violerait le principe n°1.

---

## Lot B — Cagnotte commune (6 j)

Chacun met 50 € dans un pot, on paie les courses avec, et le resto reste chacun pour soi. Aujourd'hui les utilisateurs bricolent en créant la cagnotte comme si c'était une personne.

### Règles métier

1. Un groupe peut avoir une ou plusieurs cagnottes, chacune avec son solde.
2. Une cagnotte est alimentée par des **versements** de membres. Le versement n'est pas une dépense.
3. Une dépense peut être avancée par un membre **ou par une cagnotte**. La répartition des charges reste inchangée.
4. Quand une cagnotte avance, le solde de la cagnotte diminue, et les charges sont imputées normalement aux membres.
5. La **part de chaque membre dans la cagnotte** est proportionnelle à ses versements.
6. À la fermeture, le reliquat est redistribué au prorata des versements, et cette redistribution est un événement, pas un calcul volatil.
7. Une cagnotte traverse les clôtures de période. Son solde est reporté, comme un solde de membre.

### Événements

```
kitty.created        kitty.updated       kitty.closed
kitty.contributed    kitty.distributed
```

### Tâches

- [ ] Création d'une cagnotte, nom, objectif optionnel
- [ ] Versement d'un membre, avec date
- [ ] Sélection de la cagnotte comme source d'avance sur une dépense
- [ ] Refus, avec message clair, si le solde est insuffisant
- [ ] Alerte lorsque la cagnotte passe sous un seuil réglable
- [ ] Écran de cagnotte : solde, versements par membre, dépenses payées
- [ ] Fermeture et redistribution au prorata
- [ ] Prise en compte dans la clôture de période et dans le report
- [ ] Tests : versements inégaux, cagnotte vidée à zéro, dépense annulée après paiement par la cagnotte

### Gratuit ou payant

**Payant.** C'est un usage de groupe organisé, cohérent avec la frontière existante.

---

## Lot C — Prêts entre membres (4 j)

« Je te dépanne de 200 €, tu me rends quand tu peux. » Aujourd'hui les gens créent une fausse dépense imputée à 100 % sur une personne, ce qui pollue tous les totaux du groupe.

### Règles métier

1. Un prêt relie **deux membres**, un prêteur et un emprunteur. Aucune répartition.
2. Un prêt admet des **remboursements partiels** et un échéancier optionnel.
3. Un prêt n'entre **pas** dans les totaux de dépenses du groupe, jamais.
4. Par défaut, les prêts sont affichés **séparément** des soldes de charges courantes. Une option permet de les fusionner dans le solde net, désactivée par défaut.
5. Un prêt survit à la clôture de période. Il n'est pas soldé automatiquement.

Le point 4 est le plus important. Mélanger un dépannage personnel avec les charges du mois rend la lecture du solde inexploitable.

### Événements

```
loan.created      loan.repaid      loan.updated      loan.cancelled
```

### Tâches

- [ ] Créer un prêt : prêteur, emprunteur, montant, date, note
- [ ] Échéance optionnelle
- [ ] Enregistrer un remboursement partiel, solde restant affiché
- [ ] Rappel à l'échéance, neutre, désactivable
- [ ] Écran dédié, séparé des soldes de charges
- [ ] Option de fusion dans le solde net, désactivée par défaut
- [ ] Inclusion dans les exports, sur une section distincte
- [ ] Tests : remboursement supérieur au prêt, prêt entre membres dont l'un est sorti

### Gratuit ou payant

**Gratuit jusqu'à 3 prêts actifs par groupe**, payant au-delà. Le dépannage occasionnel reste libre, le suivi régulier relève de l'usage continu.

---

## Lot D — Budget prévisionnel (5 j)

Le produit enregistre le passé. Personne ne pilote le présent. Au jour 12 du mois, la question n'est pas « qui doit quoi », c'est « est-ce qu'on est en train de déraper ».

### Règles métier

1. Un budget est défini pour un groupe, par **période** et éventuellement par **catégorie**.
2. Un budget ne produit **aucun mouvement d'argent**. C'est un paramètre, pas une transaction.
3. La projection est linéaire : dépensé à ce jour, rapporté aux jours écoulés, extrapolé sur la période.
4. Un budget se reconduit d'une période à l'autre sauf modification.

### Événements

```
budget.set       budget.removed
```

### Tâches

- [ ] Définir un budget global de période
- [ ] Définir des budgets par catégorie
- [ ] Barre de progression, reste à dépenser, jours restants
- [ ] Projection de fin de période, signalée comme estimation
- [ ] Alerte à 80 % et au dépassement, en application puis par email
- [ ] Encart de budget dans le récapitulatif de clôture
- [ ] Comparaison avec la période précédente
- [ ] Reconduction automatique

### Gratuit ou payant

**Payant.** C'est une fonction d'usage continu, dans la même logique que la clôture.

---

## Lot E — Sûreté du modèle et migration (4 j)

Lot transversal, à faire **en premier**, pas en dernier.

- [ ] Champ `v` obligatoire et validé dans tous les payloads
- [ ] Moteur de rejeu multi-versions, avec une fonction de normalisation par version
- [ ] Jeu de tests de rejeu figé : un journal de référence et les soldes attendus, qui ne doit jamais bouger
- [ ] Copie anonymisée de la production en préproduction
- [ ] **Comparaison automatique des soldes avant et après migration, sur tous les groupes.** Écart toléré : zéro centime
- [ ] Mesure du temps de rejeu complet sur le plus gros groupe réel
- [ ] Mécanisme de compactage par instantané si le rejeu dépasse 2 secondes
- [ ] Procédure de retour arrière écrite et testée : image précédente, base restaurée, délai maximal
- [ ] Sauvegarde manuelle supplémentaire juste avant le déploiement
- [ ] Déploiement hors période de forte activité, pas un vendredi soir

---

## 2. Définition de « fini » pour la V1.2

- [ ] Un groupe contenant des événements v1 et v2 affiche exactement les mêmes soldes qu'avant la migration
- [ ] Une dépense a été enregistrée avec trois payeurs différents, et le solde est juste au centime
- [ ] Un prêt a été créé, remboursé en trois fois, et n'apparaît nulle part dans les totaux de dépenses
- [ ] Le rejeu complet du journal de production a été exécuté sur une copie, sans écart
- [ ] La procédure de retour arrière a été jouée en préproduction, chronométrée
- [ ] La somme des soldes vaut toujours zéro sur tous les groupes de production

---

## 3. Ce qu'on coupe en premier

1. Les budgets par catégorie, garder uniquement le budget global
2. La comparaison avec la période précédente
3. Les cagnottes multiples, en garder une seule par groupe
4. L'échéancier de prêt, garder le montant et la date simple

**Jamais coupé :** le lot E. Il n'est pas négociable, quelle que soit la pression sur la date.

---

## 4. Communiquer

Angle : « Ardoise sait maintenant représenter tout l'argent du groupe, pas seulement les dépenses partagées. »

- [ ] Page de nouveautés, avec l'exemple du resto payé à deux, qui parle à tout le monde
- [ ] Email aux groupes existants
- [ ] Insister sur le fait que le multi-payeurs est **gratuit**. C'est une correction, et le dire renforce le positionnement
- [ ] Bon calage : l'automne, quand les colocations de la rentrée ont deux mois d'usage derrière elles

---

## 5. Ce qui n'entre pas en V1.2

Multidevises, appels de fonds, contributions non monétaires, répartition au prorata des revenus, rôles et permissions, soldes croisés entre groupes, rapprochement bancaire, packaging Capacitor.

Tout cela reste en V2, qui sera la version « on élargit le public ». La V1.2 se limite à rendre juste ce qui est aujourd'hui approximatif.
