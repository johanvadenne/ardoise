/**
 * L'ouverture du panneau de recherche des dépenses.
 *
 * La loupe vit dans l'en-tête, qui appartient à la mise en page du groupe ;
 * le panneau lui-même vit dans la page des dépenses, seule à connaître les
 * filtres. Il faut donc un état que les deux partagent, et c'est tout ce que
 * ce module contient.
 *
 * Fermé à chaque changement d'écran : revenir aux dépenses après un détour ne
 * doit pas rouvrir un panneau qu'on avait laissé ouvert dix minutes plus tôt.
 */
let open = $state(false);

export const searchPanel = {
	get open() {
		return open;
	},
	toggle() {
		open = !open;
	},
	close() {
		open = false;
	},
};
