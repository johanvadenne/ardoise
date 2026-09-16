/** Renders an integer-cents amount as a localized currency string. */
export function formatMoney(cents: number, currency: string): string {
	return new Intl.NumberFormat('fr-FR', { style: 'currency', currency }).format(cents / 100);
}

/**
 * Dates are stored as plain `YYYY-MM-DD` strings and were, until now, shown
 * raw. « 2026-09-14 » is a machine format : personne ne lit une date comme ça
 * dans une liste de courses. On la rend en français, et on la parse à la main
 * plutôt que via `new Date(iso)` — ce dernier interprète la chaîne en UTC et
 * décale la date d'un jour pour tout fuseau à l'ouest de Greenwich.
 */
function parseIsoDate(iso: string): Date {
	const [year, month, day] = iso.split('-').map(Number);
	return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
}

/** « 14 septembre 2026 » — pour une fiche, où la place ne manque pas. */
export function formatDate(iso: string): string {
	return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' }).format(parseIsoDate(iso));
}

/** « 14 sept. » — pour une ligne de liste, où chaque caractère compte. */
export function formatDateShort(iso: string): string {
	return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' }).format(
		parseIsoDate(iso),
	);
}

/** « septembre 2026 » depuis un mois `YYYY-MM`. */
export function formatMonth(month: string): string {
	return new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(
		parseIsoDate(`${month}-01`),
	);
}

/** Décale un mois `YYYY-MM` de N mois, sans jamais passer par un fuseau. */
export function shiftMonth(month: string, delta: number): string {
	const [year, monthNumber] = month.split('-').map(Number);
	const base = new Date((year ?? 1970), (monthNumber ?? 1) - 1 + delta, 1);
	return `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * « Alice », « Léa et Marc », « Léa, Marc et Chloé ».
 *
 * Une dépense peut être avancée par plusieurs personnes (V1.2, lot A) : la
 * liste doit rester lisible d'un coup d'œil dans une ligne de liste, pas
 * devenir un tableau. Au-delà de trois, on abrège plutôt que de déborder.
 */
export function describePayers(
  payers: Record<string, number>,
  nameById: ReadonlyMap<string, string>,
): string {
  const names = Object.keys(payers).map((id) => nameById.get(id) ?? '?');
  if (names.length === 0) return '?';
  if (names.length === 1) return names[0] as string;
  if (names.length > 3) return `${names[0]} et ${names.length - 1} autres`;
  return `${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}`;
}

/** Ce que ce membre a avancé sur une dépense, en centimes. */
export function advancedByMember(payers: Record<string, number>, memberId: string): number {
  return payers[memberId] ?? 0;
}
