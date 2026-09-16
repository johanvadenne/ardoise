<script lang="ts">
	interface Slice {
		readonly label: string;
		readonly emoji: string;
		readonly total: number;
	}

	interface Props {
		slices: readonly Slice[];
		/** Rend un montant en centimes, dans la devise du groupe. */
		format: (cents: number) => string;
	}

	let { slices, format }: Props = $props();

	/**
	 * Tracé en SVG à la main, sans bibliothèque de graphiques.
	 *
	 * Un anneau, c'est une suite d'arcs : quelques lignes de trigonométrie
	 * suffisent, alors qu'une bibliothèque coûterait des dizaines de kilo-octets
	 * sur une page qu'on ouvre une fois par mois. Le budget de poids de
	 * l'application (section 9 du document produit) ne le justifie pas.
	 *
	 * Un anneau plutôt qu'un camembert plein : le trou du milieu porte le total,
	 * qui est justement le chiffre qu'on cherche en regardant la répartition.
	 */
	const RADIUS = 60;
	const THICKNESS = 26;
	const CENTER = 70;

	/**
	 * Une palette fixe, dans l'ordre. Les parts sont déjà triées par montant
	 * décroissant : la plus grosse reçoit donc toujours la même couleur, ce qui
	 * rend deux mois comparables d'un coup d'œil.
	 */
	const COLORS = [
		'#4f7cff',
		'#f2994a',
		'#27ae60',
		'#9b51e0',
		'#eb5757',
		'#2d9cdb',
		'#f2c94c',
		'#56ccf2',
	];

	const total = $derived(slices.reduce((sum, slice) => sum + slice.total, 0));

	const arcs = $derived.by(() => {
		if (total <= 0) return [];
		let startAngle = -Math.PI / 2; // midi, et non trois heures
		return slices.map((slice, index) => {
			const sweep = (slice.total / total) * Math.PI * 2;
			const endAngle = startAngle + sweep;
			const path = arcPath(startAngle, endAngle);
			startAngle = endAngle;
			return {
				...slice,
				path,
				color: COLORS[index % COLORS.length] as string,
				percent: Math.round((slice.total / total) * 1000) / 10,
			};
		});
	});

	function pointOn(angle: number, radius: number): string {
		return `${CENTER + radius * Math.cos(angle)} ${CENTER + radius * Math.sin(angle)}`;
	}

	function arcPath(start: number, end: number): string {
		const inner = RADIUS - THICKNESS;
		// Une part qui fait le tour complet ne peut pas se tracer avec un seul
		// arc (début et fin confondus) : on recule d'un cheveu pour que le
		// segment reste un arc et non un point.
		const safeEnd = end - start >= Math.PI * 2 ? end - 0.0001 : end;
		const large = safeEnd - start > Math.PI ? 1 : 0;
		return [
			`M ${pointOn(start, RADIUS)}`,
			`A ${RADIUS} ${RADIUS} 0 ${large} 1 ${pointOn(safeEnd, RADIUS)}`,
			`L ${pointOn(safeEnd, inner)}`,
			`A ${inner} ${inner} 0 ${large} 0 ${pointOn(start, inner)}`,
			'Z',
		].join(' ');
	}
</script>

{#if arcs.length > 0}
	<div class="donut">
		<svg viewBox="0 0 140 140" role="img" aria-label="Répartition des dépenses par catégorie">
			{#each arcs as arc (arc.label)}
				<path d={arc.path} fill={arc.color} />
			{/each}
			<text x={CENTER} y={CENTER - 4} text-anchor="middle" class="total">{format(total)}</text>
			<text x={CENTER} y={CENTER + 12} text-anchor="middle" class="caption">au total</text>
		</svg>

		<!-- La légende n'est pas décorative : sans elle, le graphique n'est
		     lisible que par quelqu'un qui distingue huit couleurs, et il ne dit
		     aucun chiffre exact. -->
		<ul class="legend">
			{#each arcs as arc (arc.label)}
				<li>
					<span class="dot" style="background:{arc.color}" aria-hidden="true"></span>
					<span class="name">
						{#if arc.emoji}<span aria-hidden="true">{arc.emoji}</span>{/if}
						{arc.label}
					</span>
					<span class="pct tabular">{arc.percent.toLocaleString('fr-FR')} %</span>
					<span class="value tabular">{format(arc.total)}</span>
				</li>
			{/each}
		</ul>
	</div>
{/if}

<style>
	/* Centré et large : le graphique est la raison d'être de ce bloc, pas une
	   vignette posée à côté d'une légende. Il passe au-dessus sur téléphone, et
	   ne se met à côté de la légende que quand l'écran est assez large pour les
	   deux sans rétrécir ni l'un ni l'autre. */
	.donut {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 1.25rem;
	}

	svg {
		flex: none;
		width: min(17rem, 72vw);
		height: auto;
	}

	@media (min-width: 44rem) {
		.donut {
			flex-direction: row;
			justify-content: center;
			gap: 2rem;
		}

		svg {
			width: 15rem;
		}
	}

	.total {
		font-size: 12px;
		font-weight: 700;
		fill: var(--ink);
	}

	.caption {
		font-size: 8px;
		fill: var(--faint);
		letter-spacing: 0.06em;
		text-transform: uppercase;
	}

	.legend {
		width: 100%;
		max-width: 22rem;
		min-width: 0;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.legend li {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.25rem 0;
		font-size: 0.85rem;
	}

	.dot {
		flex: none;
		width: 0.65rem;
		height: 0.65rem;
		border-radius: 50%;
	}

	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink-2);
	}

	.pct {
		flex: none;
		color: var(--muted);
		font-size: 0.8rem;
	}

	.value {
		flex: none;
		font-weight: 600;
	}
</style>
