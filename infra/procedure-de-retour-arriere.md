# Procédure de retour arrière — déploiement V1.2

> Écrite **avant** le déploiement, comme l'exige le lot E de la V1.2 : « plan de
> retour arrière écrit avant de commencer, pas pendant l'incident ».
>
> Le jour où on en a besoin, on n'a ni le calme ni le temps de réfléchir. Ce
> document se lit et s'exécute, il ne se discute pas.

## Ce qui rend ce retour arrière possible

**Le journal d'événements n'est jamais réécrit.** La V1.2 n'a migré aucune
donnée : elle a ajouté une façon de lire (`expense.created` v2) à côté de
l'ancienne (v1), qui continue d'exister. Il n'y a donc **rien à défaire dans les
données** — seulement du code à remettre.

La seule asymétrie à connaître : une version antérieure à la V1.2 ne sait pas
lire un événement **v2**. Toute dépense saisie après le déploiement serait
invisible pour elle. C'est ce qui fixe le délai maximal ci-dessous.

## Délai maximal de décision : 2 heures

Passé ce délai, des événements v2 auront été écrits par de vrais utilisateurs.
Revenir en arrière les rendrait alors invisibles, ce qui est pire que le
problème qu'on cherchait à fuir — l'argent semblerait avoir disparu.

**Au-delà de 2 heures, on ne revient pas en arrière : on corrige en avant.**
C'est pourquoi la fenêtre de surveillance rapprochée est la première chose à
tenir après le déploiement.

## Avant de déployer

1. Sauvegarde manuelle de la base, en plus de la sauvegarde automatique.
   Noter son identifiant et son horodatage ici même, dans le ticket de
   déploiement.
2. Noter l'étiquette de l'image précédente (`ghcr.io/…/api:<tag>` et
   `…/web:<tag>`). Sans ce numéro, le retour arrière commence par une fouille.
3. Relever les soldes de tous les groupes **avant** déploiement, et les
   conserver : c'est la référence de comparaison.
4. Déployer hors période de forte activité. Pas un vendredi soir, pas la veille
   d'un week-end, pas le 1er du mois — c'est le moment où les loyers tombent.

## Signaux qui déclenchent le retour arrière

Un seul suffit.

- La somme des soldes d'un groupe ne vaut plus zéro.
- Un solde diffère de la référence d'avant déploiement, d'un centime ou plus.
- Le rejeu échoue sur un groupe, quel qu'il soit.
- Le taux d'erreurs Sentry sort de l'ordinaire sur les routes d'événements.

## La procédure

1. **Arrêter les écritures.** Mettre l'API en lecture seule si le mécanisme
   existe, sinon arrêter le service. Une minute d'indisponibilité vaut mieux
   qu'un journal qui continue de grossir pendant qu'on décide.
2. **Redéployer l'image précédente**, API puis web, par leurs étiquettes notées
   plus haut.
3. **Ne pas restaurer la base** si aucun événement v2 n'a été écrit — ce qui est
   le cas normal dans la fenêtre de 2 heures. Le journal est intact ; le
   restaurer ne ferait que perdre les événements v1 légitimes écrits entre-temps.
4. **Restaurer la base uniquement** si des événements v2 ont été écrits **et**
   qu'on accepte de les perdre. Depuis la sauvegarde manuelle de l'étape 1 du
   pré-déploiement. Prévenir les utilisateurs concernés : ils ont saisi des
   choses qui vont disparaître.
5. **Vider les caches de projection.** Côté serveur, les tables de projection se
   reconstruisent par rejeu. Côté client, `PROJECTIONS_SCHEMA_VERSION` dans
   `apps/web/src/lib/replay.ts` rend inutilisable tout cache d'une autre forme :
   **revenir en arrière suppose donc de redescendre aussi ce numéro**, sinon les
   appareils garderont un cache que l'ancienne version ne sait pas relire.
6. **Revérifier les soldes** contre la référence. Ardoise écart toléré.

## Après

- Écrire ce qui s'est passé pendant que c'est frais, avant de chercher le
  correctif.
- Ne pas redéployer le même jour.

## Piège de déploiement : `docker compose up -d` ne suffit pas toujours

Une image reconstruite sous la même étiquette (`zero-web:latest`) ne
provoque pas systématiquement la recréation du conteneur : Compose a répondu
« Started » sans rien remplacer, et le serveur a continué de servir l'ancien
build pendant plusieurs minutes. Le symptôme est trompeur : le fichier
attendu répond 200, mais avec le contenu de la coquille HTML, parce que le
`try_files` de Caddy renvoie `index.html` pour tout ce qu'il ne trouve pas.

En cas de doute après un déploiement :

```bash
docker compose up -d --force-recreate web
docker exec infra-web-1 ls -la /srv/web/ | head
```

Vérifier le **contenu** servi, pas seulement le code HTTP.
