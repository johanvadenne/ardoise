/**
 * Catalogue des catégories de dépense.
 *
 * Pourquoi ici et pas dans `packages/core` : une catégorie est du vocabulaire
 * d'interface (un émoji, un mot français), pas une règle métier — le serveur
 * n'a aucune raison de la connaître, et `category` reste pour lui une chaîne
 * optionnelle quelconque. Le jour où un deuxième paquet en a besoin, c'est le
 * moment de la remonter dans `@zero/core`, comme l'a été `PRICING_CENTS`.
 *
 * Ce qui est **stocké dans l'événement** est l'`id`, jamais l'émoji ni le
 * libellé : un identifiant stable survit à un changement d'émoji ou à une
 * traduction, et le type d'événement publié n'a pas à bouger d'un octet.
 */

export interface ExpenseCategory {
	/** Valeur réellement écrite dans `expense.category`. Ne change jamais. */
	readonly id: string;
	readonly emoji: string;
	readonly label: string;
}

/**
 * Quatorze entrées : assez pour que chacun retrouve la sienne, assez peu pour
 * que la grille tienne sur un écran sans faire réfléchir (loi de Hick — chaque
 * choix supplémentaire coûte du temps de décision).
 */
export const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = [
	{ id: 'courses', emoji: '🛒', label: 'Courses' },
	{ id: 'restaurant', emoji: '🍽️', label: 'Restaurant' },
	{ id: 'logement', emoji: '🏠', label: 'Logement' },
	{ id: 'energie', emoji: '💡', label: 'Énergie' },
	{ id: 'internet', emoji: '📶', label: 'Internet' },
	{ id: 'transport', emoji: '🚗', label: 'Transport' },
	{ id: 'sante', emoji: '💊', label: 'Santé' },
	{ id: 'loisirs', emoji: '🎬', label: 'Loisirs' },
	{ id: 'voyage', emoji: '✈️', label: 'Voyage' },
	{ id: 'menage', emoji: '🧽', label: 'Ménage' },
	{ id: 'animaux', emoji: '🐾', label: 'Animaux' },
	{ id: 'cadeaux', emoji: '🎁', label: 'Cadeaux' },
	{ id: 'abonnements', emoji: '🔁', label: 'Abonnements' },
	{ id: 'autre', emoji: '📦', label: 'Autre' },
];

/** Émoji des catégories libres saisies avant l'existence de ce catalogue. */
const LEGACY_EMOJI = '🏷️';

/** Minuscules, sans accent : « Énergie », « energie » et « ÉNERGIE » se valent. */
function normalize(value: string): string {
	return value
		.trim()
		.toLowerCase()
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '');
}

const BY_KEY = new Map<string, ExpenseCategory>();
for (const category of EXPENSE_CATEGORIES) {
	BY_KEY.set(normalize(category.id), category);
	BY_KEY.set(normalize(category.label), category);
}

/**
 * Retrouve la catégorie derrière la valeur stockée.
 *
 * Trois cas, dans cet ordre :
 *  1. rien de stocké → `null` ;
 *  2. la valeur correspond à un `id` **ou** à un libellé du catalogue → cette
 *     catégorie. Reconnaître aussi le libellé fait que les dépenses saisies en
 *     texte libre avant ce catalogue (« Courses », « alimentation » non, mais
 *     « Transport » oui) récupèrent leur émoji sans aucune migration de
 *     données — et le journal d'événements reste intouché, ce qu'il doit
 *     rester ;
 *  3. valeur inconnue → une catégorie synthétique qui garde le texte d'origine
 *     tel quel. On n'efface jamais ce que quelqu'un a saisi sous prétexte
 *     qu'on ne le reconnaît plus.
 */
export function resolveCategory(raw: string | undefined | null): ExpenseCategory | null {
	if (!raw || !raw.trim()) return null;
	return BY_KEY.get(normalize(raw)) ?? { id: raw, emoji: LEGACY_EMOJI, label: raw };
}

/** `true` si la valeur stockée ne vient pas du catalogue (saisie libre héritée). */
export function isLegacyCategory(raw: string | undefined | null): boolean {
	if (!raw || !raw.trim()) return false;
	return !BY_KEY.has(normalize(raw));
}

/** Libellé lisible pour un export : « Courses », jamais « courses ». */
export function categoryLabel(raw: string | undefined | null): string {
	return resolveCategory(raw)?.label ?? '';
}

/**
 * La configuration de catégories d'un groupe (V2.1).
 *
 * Exactement ce que porte `GroupProjection` : ce que le groupe a ajouté, ce
 * qu'il a écarté.
 */
export interface GroupCategoryConfig {
	readonly customCategories?: readonly ExpenseCategory[] | undefined;
	readonly disabledCategories?: readonly string[] | undefined;
}

/**
 * Les catégories réellement proposées à ce groupe : le catalogue de base moins
 * ce qu'il a désactivé, plus ce qu'il a ajouté.
 *
 * Les siennes viennent en tête : elles ont été créées exprès, elles sont donc
 * plus probables que « Animaux » dans un groupe qui n'a pas d'animal.
 */
export function categoriesFor(group: GroupCategoryConfig | undefined | null): ExpenseCategory[] {
	const disabled = new Set(group?.disabledCategories ?? []);
	const custom = group?.customCategories ?? [];
	return [...custom, ...EXPENSE_CATEGORIES.filter((c) => !disabled.has(c.id))];
}

/**
 * Comme `resolveCategory`, mais en connaissant aussi les catégories du groupe.
 *
 * **Résout même une catégorie désactivée**, et c'est délibéré : désactiver
 * retire du sélecteur, ça n'efface pas les dépenses déjà étiquetées. Une
 * dépense ne doit pas perdre son émoji parce que le groupe a changé d'avis
 * trois mois plus tard.
 */
export function resolveCategoryIn(
	group: GroupCategoryConfig | undefined | null,
	raw: string | undefined | null,
): ExpenseCategory | null {
	if (!raw || !raw.trim()) return null;
	const key = normalize(raw);
	const own = (group?.customCategories ?? []).find(
		(c) => normalize(c.id) === key || normalize(c.label) === key,
	);
	return own ?? resolveCategory(raw);
}
