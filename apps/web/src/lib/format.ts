/** Renders an integer-cents amount as a localized currency string. */
export function formatMoney(cents: number, currency: string): string {
	return new Intl.NumberFormat('fr-FR', { style: 'currency', currency }).format(cents / 100);
}
