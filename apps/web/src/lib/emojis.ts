/**
 * Les émojis proposés pour étiqueter une catégorie de dépense.
 *
 * Pourquoi une liste écrite à la main plutôt qu'un sélecteur complet : le jeu
 * Unicode compte plusieurs milliers de caractères, dont l'immense majorité
 * n'étiquettera jamais une dépense. Les faire défiler coûterait un écran
 * entier et une bibliothèque de plusieurs centaines de kilo-octets, pour
 * choisir entre « 🛒 » et « 🍺 ».
 *
 * Aucune dépendance, donc, et un rendu instantané hors ligne.
 */
export interface EmojiGroup {
	readonly label: string;
	readonly emojis: readonly string[];
}

export const EMOJI_GROUPS: readonly EmojiGroup[] = [
	{
		label: 'Maison',
		emojis: ['🏠', '🛋️', '🛏️', '🚿', '🧹', '🧺', '🔧', '🪴', '🕯️', '📦', '🔑', '🚪'],
	},
	{
		label: 'Courses et repas',
		emojis: ['🛒', '🥖', '🥦', '🍎', '🧀', '🍕', '🍔', '🍜', '🍳', '☕', '🍺', '🍷'],
	},
	{
		label: 'Factures',
		emojis: ['💡', '🔥', '💧', '📶', '📱', '📺', '🗑️', '🧾', '🏦', '📄', '🛡️', '💶'],
	},
	{
		label: 'Déplacements',
		emojis: ['🚗', '⛽', '🚆', '🚌', '🚲', '✈️', '🅿️', '🛵', '🚕', '🛣️', '🧳', '🗺️'],
	},
	{
		label: 'Loisirs',
		emojis: ['🎬', '🎮', '🎧', '🎉', '⚽', '🏋️', '🏕️', '🎨', '📚', '🎲', '🏖️', '🎟️'],
	},
	{
		label: 'Divers',
		emojis: ['🏷️', '🎁', '💊', '🐾', '👕', '✂️', '🧸', '🌱', '⭐', '❤️', '❓', '💼'],
	},
];

/** L'émoji posé par défaut sur une catégorie dont on n'a rien choisi. */
export const DEFAULT_CATEGORY_EMOJI = '🏷️';
