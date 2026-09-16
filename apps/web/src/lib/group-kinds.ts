/**
 * Les types de groupe (V2.1).
 *
 * **Une étiquette, et rien de plus.** Le type ne change aucun calcul, ne masque
 * aucun écran et n'active aucune règle : il sert à reconnaître ses groupes d'un
 * coup d'œil quand on en a cinq. C'est un choix délibéré — faire dépendre le
 * comportement du type reviendrait à construire trois produits dans un seul, et
 * à piéger un groupe qui évolue (une coloc qui part en vacances ensemble).
 *
 * Ce qui est stocké est l'`id`, jamais l'émoji ni le libellé : les deux peuvent
 * changer, l'identifiant non. Même règle que les catégories de dépense.
 */
export interface GroupKind {
  readonly id: string;
  readonly emoji: string;
  readonly label: string;
}

export const GROUP_KINDS: readonly GroupKind[] = [
  { id: 'coloc', emoji: '🏠', label: 'Colocation' },
  { id: 'couple', emoji: '💞', label: 'Couple' },
  { id: 'vacances', emoji: '🏖️', label: 'Vacances' },
  { id: 'weekend', emoji: '🎒', label: 'Week-end' },
  { id: 'cagnotte', emoji: '🎁', label: 'Cagnotte' },
  { id: 'famille', emoji: '👨‍👩‍👧', label: 'Famille' },
  { id: 'amis', emoji: '🍻', label: 'Entre amis' },
  { id: 'projet', emoji: '🛠️', label: 'Projet' },
  { id: 'autre', emoji: '📁', label: 'Autre' },
];

/** Le type correspondant à cet identifiant, ou `null` s'il n'y en a pas. */
export function resolveGroupKind(id: string | undefined | null): GroupKind | null {
  if (!id) return null;
  const known = GROUP_KINDS.find((kind) => kind.id === id);
  if (known) return known;
  // Un identifiant inconnu n'est jamais effacé : il devient un type générique,
  // exactement comme une catégorie héritée. Même raisonnement, même traitement.
  return { id, emoji: '📁', label: id };
}
