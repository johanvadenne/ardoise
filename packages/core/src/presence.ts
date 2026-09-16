import type { MemberProjection } from './projections.js';

/**
 * Présence datée d'un membre (feuille de route V1.1, § 2).
 *
 * Écrit dès la V1 alors qu'aucune interface ne permet encore de créer une
 * entrée ou une sortie datée : c'est exactement ce que demande le document
 * (« le calcul des soldes ignore déjà les membres non présents à la date d'une
 * dépense, même si aucune interface ne permet encore de créer ce cas »). Le
 * jour où le lot B ouvre la saisie des dates, la règle est déjà là, testée, et
 * aucun journal n'a besoin d'être rejoué avec des dates inventées.
 *
 * Les dates sont des chaînes `YYYY-MM-DD`, comparables directement en ordre
 * lexicographique — aucune conversion en `Date`, donc aucun décalage de fuseau
 * possible.
 */

/**
 * Le membre était-il là ce jour-là ?
 *
 * Bornes **incluses** des deux côtés : quelqu'un qui arrive le 3 partage les
 * dépenses du 3, quelqu'un qui part le 28 partage celles du 28. C'est
 * l'intuition de n'importe qui remplissant un calendrier de colocation, et
 * l'inverse produirait des journées orphelines aux deux bouts.
 *
 * Une date inconnue (`null`) ne restreint rien : un membre sans date d'entrée
 * est présent depuis toujours, un membre sans date de sortie n'est jamais
 * parti. C'est ce qui fait que les groupes existants, dont aucun événement ne
 * porte ces champs, se comportent exactement comme avant.
 */
export function isMemberPresentOn(member: MemberProjection, date: string): boolean {
  // Aucun séjour enregistré : le membre vient d'un journal antérieur à ce
  // champ, il est donc présent partout.
  if (member.periods.length === 0) return true;

  return member.periods.some(
    (period) =>
      (period.from === null || date >= period.from) && (period.to === null || date <= period.to),
  );
}

/** Les membres entre lesquels une dépense datée de `date` peut être répartie. */
export function membersPresentOn(
  members: Iterable<MemberProjection>,
  date: string,
): MemberProjection[] {
  return [...members].filter((member) => isMemberPresentOn(member, date));
}
