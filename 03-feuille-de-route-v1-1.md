# Ardoise — Feuille de route V1.1

> À lire après `02-feuille-de-route.md`. Ne s'ouvre qu'une fois la V1 publiée et le mois d'observation terminé.

**Thème de la V1.1 : la coloc qui bouge.**

Une colocation n'est pas stable. Quelqu'un part en juin, un autre arrive en septembre, et c'est précisément le moment où toutes les applications concurrentes obligent à sortir un tableur. C'est aussi le moment de l'année où les colocations se cherchent un outil.

**Charge estimée : 17 à 22 jours.** Une version mineure doit rester mineure. Si elle dépasse 25 jours, c'est qu'elle contient une V1.2 déguisée.

---

## 0. Les trois portes d'entrée

La V1.1 ne démarre pas tant que les trois conditions suivantes ne sont pas remplies.

1. **Un mois complet sans développement** après la publication. Support, corrections bloquantes, et conversations avec les utilisateurs uniquement.
2. **Dix conversations réelles** avec des utilisateurs, notées dans un fichier. Pas des retours d'amis.
3. **Les indicateurs relevés** et confrontés au tableau ci-dessous.

---

## 1. Ce qui décide du contenu

Cette feuille de route est un plan par défaut, pas un contrat. Les chiffres décident.

| Si… | Alors la V1.1 devient… |
|---|---|
| Groupes atteignant 3 membres actifs **sous 40 %** | Le lot C passe en priorité absolue, le lot B est repoussé. Ton produit ne se diffuse pas, rien d'autre ne compte. |
| Groupes ayant fait une clôture **sous 20 %** | Aucun développement. Tu refais la page d'accueil et le parcours de première clôture. Ton argument n'est pas compris. |
| Rétention à 30 jours **sous 25 %** | Aucun développement. Tu appelles dix utilisateurs partis et tu écoutes. |
| Conversion **sous 2 %** mais rétention correcte | Tu déplaces la frontière gratuit/payant, tu ne codes rien. |
| Tous les indicateurs au-dessus des seuils | La feuille de route ci-dessous s'applique telle quelle. |

**Règle générale :** un mauvais indicateur ne se répare jamais en ajoutant une fonctionnalité.

---

## 2. À faire avant, dans la V1

Ces trois points coûtent dix minutes maintenant et une migration pénible plus tard. À intégrer dans les payloads de la V1 **même si l'interface ne les expose pas encore**.

- [ ] `member.added` porte un champ `effective_date`, par défaut la date de création du groupe
- [ ] `member.removed` porte un champ `effective_date`, par défaut la date de l'événement
- [ ] Le calcul des soldes ignore déjà les membres non présents à la date d'une dépense, même si aucune interface ne permet encore de créer ce cas

Sans ça, la V1.1 impose de rejouer tout le journal avec des dates inventées.

---

## 3. Vue d'ensemble des lots

| Lot | Contenu | Charge |
|---|---|---|
| A | Reprise des coupes de la V1 | 0 à 5 j, conditionnel |
| B | Entrées et sorties de colocataires | 8 j |
| C | Adoption de groupe | 5 j |
| D | Dette technique et fiabilité | 4 j |

---

## Lot A — Reprise des coupes (0 à 5 j)

À faire uniquement si ces éléments ont réellement été sacrifiés pour tenir la date de la V1. Dans l'ordre de remise.

- [ ] Justificatifs photo, si repoussés
- [ ] Export PDF de période
- [ ] QR code de virement européen
- [ ] Catégories de dépenses
- [ ] Dépenses récurrentes à montant variable

Ne remets pas ce dont personne ne s'est plaint pendant le mois d'observation. Une fonction coupée que personne ne réclame est une fonction que tu n'avais pas besoin d'écrire.

---

## Lot B — Entrées et sorties de colocataires (8 j)

### Règles métier à figer avant de coder

1. Un membre possède une **date d'entrée** et, éventuellement, une **date de sortie**.
2. Une dépense n'est répartissable qu'entre les membres présents à sa date.
3. Une dépense récurrente mensuelle est calculée **au prorata des jours de présence** sur le mois concerné. Le reste en centimes suit la même règle déterministe que la répartition classique.
4. La sortie d'un membre ne le supprime pas. Il reste visible, en lecture, dans l'historique des périodes où il était présent.
5. Un membre sortant avec un solde non nul conserve ce solde. La sortie ne solde rien automatiquement.

### Nouveaux types d'événements

```
member.joined            member.left           member.rejoined
deposit.paid             deposit.refunded
```

### Tâches

**Présence datée**
- [ ] Interface de saisie des dates d'entrée et de sortie
- [ ] Filtrage automatique des membres éligibles à une dépense selon sa date
- [ ] Message clair lorsqu'on tente de répartir sur un membre absent à cette date
- [ ] Réintégration d'un membre parti, sans doublon

**Prorata**
- [ ] Calcul au prorata des jours pour les dépenses récurrentes
- [ ] Aperçu détaillé du prorata, jours comptés visibles, aucune boîte noire
- [ ] Tests : entrée le 1er, sortie le 31, sortie le 15, entrée et sortie dans le même mois, mois de février, années bissextiles

**Solde de tout compte**
- [ ] Écran de départ : ce que le sortant doit ou ce qu'on lui doit, sur toutes les périodes
- [ ] Document PDF de solde de tout compte
- [ ] Clôture partielle limitée au membre sortant, sans clôturer la période du groupe

**Dépôt de garantie**
- [ ] Registre distinct des dépenses : montant versé par membre, date
- [ ] Restitution partielle ou totale à la sortie, avec motif
- [ ] Le dépôt n'entre jamais dans le calcul des soldes courants

**Duplication de groupe**
- [ ] Recréer un groupe avec ses profils de répartition, ses catégories et ses dépenses récurrentes
- [ ] Choix des membres à reprendre
- [ ] Aucune dépense ni aucun solde repris

---

## Lot C — Adoption de groupe (5 j)

Ce lot attaque directement l'indicateur le plus à risque du produit.

**Récapitulatif par email**
- [ ] Un membre peut être rattaché à une adresse email sans installer quoi que ce soit
- [ ] Email mensuel à la clôture : son solde, ses dépenses, le total du groupe
- [ ] Lien de consultation en lecture seule, sans compte
- [ ] Désinscription en un clic, obligatoire

**Relance de saisie**
- [ ] Détection des membres sans aucune dépense depuis 14 jours
- [ ] Rappel unique, neutre, jamais culpabilisant
- [ ] Désactivable par le membre lui-même, pas seulement par l'administrateur

**Notifications réglables**
- [ ] Préférences par groupe et non globales
- [ ] Trois niveaux : tout, clôtures et soldes uniquement, rien
- [ ] Nouvel événement `member.notification_prefs_updated`

**Parcours d'invitation**
- [ ] Mesure du taux d'abandon entre l'ouverture du lien et la première action
- [ ] Simplification de l'écran d'arrivée en fonction de ce qui est observé
- [ ] Relance de l'invitant si aucun invité n'a rejoint après 48 h

---

## Lot D — Dette technique et fiabilité (4 j)

- [ ] Correction de tout ce que la V1 a révélé et qui a été contourné plutôt que réglé
- [ ] Vérification du volume disque et projection à 6 mois, décision sur le stockage externe
- [ ] Taille du journal d'événements : mesurer, et écrire la stratégie de compactage avant d'en avoir besoin
- [ ] Vérification que le rejeu complet du journal reste sous 2 secondes sur le plus gros groupe existant
- [ ] Nouvelle restauration complète testée depuis une sauvegarde
- [ ] Revue des erreurs Sentry accumulées, correction des trois plus fréquentes
- [ ] Mise à jour des dépendances

---

## 4. Définition de « fini » pour la V1.1

- [ ] Une colocation réelle a fait entrer et sortir un membre en cours de mois, et le prorata est juste au centime
- [ ] Un membre parti a reçu son solde de tout compte en PDF
- [ ] Un membre sans application a reçu son récapitulatif mensuel par email et a pu le consulter
- [ ] Un groupe a été dupliqué pour la rentrée suivante
- [ ] La somme des soldes vaut toujours zéro, y compris avec des membres sortis
- [ ] Le rejeu du journal a été validé sur toutes les données de production

---

## 5. Ce qu'on coupe en premier

1. La réintégration d'un membre parti
2. Le dépôt de garantie
3. La duplication de groupe
4. La relance de saisie

**Jamais coupés :** le prorata, le solde de tout compte, le récapitulatif par email.

---

## 6. Communiquer la mise à jour

Une version mineure est une occasion de parler, pas seulement de livrer. C'est même la principale raison de livrer par petites versions.

- [ ] Page de nouveautés sur le site, avec captures
- [ ] Email à tous les groupes existants, une fois, court
- [ ] Message dans les groupes de colocataires où la V1 a été annoncée
- [ ] Angle à retenir : « votre coloc change de membres cet été, vos comptes suivent »
- [ ] Calage si possible sur **mai ou juin**, avant la saison des changements de colocation

---

## 7. Ce qui n'entre pas en V1.1

Budget prévisionnel, cagnotte commune, prêts entre membres, multi-payeurs, multidevises, appels de fonds, contributions non monétaires, répartition au prorata des revenus, rôles et permissions, packaging Capacitor.

Tout ça reste en V1.2 et V2. Si l'une de ces fonctions est réclamée par plus de cinq utilisateurs pendant le mois d'observation, elle peut remonter, mais alors elle **remplace** un élément du lot B. Elle ne s'y ajoute pas.
