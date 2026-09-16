# Stratégie de compactage du journal d'événements

> Écrite au lot D de la V1.1, **avant** d'en avoir besoin — c'est tout l'intérêt.
> Aucune de ces mesures n'est à appliquer aujourd'hui : ce document existe pour
> qu'on n'ait pas à réfléchir dans l'urgence le jour où la table `events` devient
> un problème.

## 1. Ce qu'on mesure, et à partir de quand on s'inquiète

Le journal est append-only : il ne fait que grossir. Trois grandeurs à relever,
pas une de plus.

| Grandeur | Comment la relever | Seuil d'alerte |
|---|---|---|
| Nombre d'événements du plus gros groupe | `SELECT group_id, count(*) FROM events GROUP BY 1 ORDER BY 2 DESC LIMIT 5` | 50 000 |
| Taille de la table `events` | `SELECT pg_size_pretty(pg_total_relation_size('events'))` | 5 Go |
| Durée du rejeu complet du plus gros groupe | chronométrer `computeProjections` sur ses événements | 2 s |

Le seuil qui compte vraiment est le **troisième**. Les deux premiers ne sont que
des indicateurs avancés : une table de 5 Go dont le rejeu tient en 200 ms n'est
pas un problème, c'est juste une grosse table.

**Mesure actuelle** : `packages/core/test/replay-performance.test.ts` rejoue
20 000 événements synthétiques (une colocation de 5 personnes, 10 dépenses par
jour pendant 5 ans) en quelques dizaines de millisecondes. On a donc deux ordres
de grandeur de marge. Ce test n'est pas la mesure demandée par la feuille de
route — celle-ci exige des données de production — mais il attrape une
régression algorithmique (un `O(n²)` glissé dans une projection) avant qu'elle
n'atteigne qui que ce soit.

## 2. Ce qu'on fait avant de compacter

Dans l'ordre, du moins coûteux au plus coûteux. Chaque étape peut suffire ; on
ne passe à la suivante que si la précédente n'a pas ramené le rejeu sous le
budget.

1. **Vérifier l'index.** `events_group_id_seq_idx` couvre déjà `(group_id, seq)`.
   Un rejeu lent malgré cet index n'est pas un problème de volume mais de code.
2. **Servir les projections en cache.** Elles sont déjà persistées côté serveur
   et côté client ; le rejeu complet ne devrait servir qu'à les reconstruire, pas
   à répondre à une requête. Si un chemin de requête rejoue tout le journal,
   c'est ce chemin qu'il faut corriger, pas le journal.
3. **Purger ce qui est déjà purgeable.** `packages/core/src/purge.ts` existe
   pour ça. À relire avant d'inventer quoi que ce soit.

## 3. Le compactage proprement dit

Si et seulement si les trois étapes ci-dessus n'ont pas suffi.

### Principe : un instantané scellé, jamais une réécriture

On ne supprime **jamais** d'événement du journal, et on n'en modifie aucun —
c'est la règle non négociable du produit, et elle ne s'assouplit pas parce que
la table est grosse. Le compactage consiste à **ajouter** un instantané, pas à
retirer de l'histoire.

Mécanique proposée :

1. Choisir une borne : la dernière période **clôturée** d'un groupe, et elle
   seule. Une période ouverte peut encore bouger ; une période clôturée est déjà
   figée par `period-lock.ts`. La clôture mensuelle, différenciateur du produit,
   est aussi ce qui rend le compactage sûr — c'est heureux, et ce n'est pas un
   hasard.
2. Écrire une ligne dans une table `event_snapshots` : `(group_id, up_to_seq,
   projections_json, balances_json, created_at)`. Cette table est une projection
   comme les autres : **jetable et reconstructible** par rejeu.
3. Le rejeu part alors de l'instantané le plus récent et n'applique que les
   événements de `seq` supérieur.
4. Les événements antérieurs restent en base, intacts. On peut, plus tard, les
   déplacer vers une table froide (`events_archive`) ou un stockage objet, mais
   **seulement après** avoir vérifié qu'une restauration complète depuis
   sauvegarde les ramène.

### Ce qu'il ne faut pas faire

- **Ne pas compacter une période ouverte.** Un événement en retard arrivant
  après l'instantané le rendrait faux.
- **Ne pas compacter un groupe dont une période a été rouverte** depuis
  l'instantané : la réouverture remet en jeu des événements qu'il englobait.
- **Ne pas faire confiance à l'instantané comme source de vérité.** S'il diverge
  du rejeu, c'est l'instantané qui a tort, toujours. Prévoir une commande de
  vérification qui recalcule et compare avant de s'y fier en production.

## 4. Volume disque et projection à six mois

À relever quand il y aura de vrais groupes. Le calcul est simple : une dépense
pèse environ 400 octets en JSONB (payload + enveloppe + index). Une colocation
active produit de l'ordre de 300 dépenses par mois, soit ~120 Ko par mois et par
groupe, ~1,5 Mo par an. **Mille groupes actifs représentent donc environ 1,5 Go
par an** — un ordre de grandeur qui ne justifie aucun stockage externe avant
longtemps.

Les justificatifs photo pèsent bien plus lourd que le journal : ~150 Ko par
image, plafonnés à 500 par groupe par `MAX_ATTACHMENTS_PER_GROUP`, soit jusqu'à
75 Mo par groupe. **C'est le stockage de fichiers qu'il faudra surveiller en
premier, pas la base.**
