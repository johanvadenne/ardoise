<script lang="ts">
	import { sharePercentages } from '@zero/core';
	import { formatMoney } from '$lib/format.js';
	import InfoHint from './InfoHint.svelte';
	import type { SplitFormState, SplitMode } from '$lib/split-form.js';

	interface Props {
		members: { memberId: string; name: string }[];
		currency: string;
		formState: SplitFormState;
		/**
		 * Montant total de la dépense, en centimes, quand il est connu. Sert
		 * uniquement à afficher « il reste tant à répartir » sous les modes
		 * pourcentage et montants fixes. Absent sur l'écran des profils de
		 * répartition, où la répartition est définie sans montant.
		 */
		amountCents?: number;
		/**
		 * Les poids relatifs en vigueur à la date de la dépense (V2, lot B1).
		 *
		 * Ils ne sont **jamais** saisis ici : chacun règle le sien sur son propre
		 * écran, et ce composant ne fait que montrer le pourcentage qui en
		 * découle. Absent, le mode « au prorata » n'est pas proposé du tout —
		 * l'écran des profils de répartition, lui, n'a pas de date.
		 */
		prorataWeights?: ReadonlyMap<string, number>;
		/** Qui regarde l'écran : la seule personne dont on puisse régler la part. */
		meId?: string | undefined;
		/**
		 * Enregistre **sa propre** part. Absent, le mode prorata reste en lecture
		 * et renvoie vers l'écran « Ma part ».
		 */
		onSetOwnWeight?: ((weight: number) => Promise<void>) | undefined;
	}

	let {
		members,
		currency,
		formState = $bindable(),
		amountCents,
		prorataWeights,
		meId,
		onSetOwnWeight,
	}: Props = $props();

	/**
	 * Régler sa part sans quitter la saisie.
	 *
	 * La règle de confidentialité du lot B1 tient toujours : on ne peut régler
	 * **que la sienne**, et on saisit des parts, jamais un revenu. Ce qui change,
	 * c'est qu'il n'est plus nécessaire d'abandonner une dépense à moitié remplie
	 * pour aller changer un chiffre sur un autre écran.
	 */
	let ownWeightInput = $state('');
	let savingWeight = $state(false);
	let weightError = $state<string | null>(null);

	const myWeight = $derived(meId ? (prorataWeights?.get(meId) ?? 1) : null);

	$effect(() => {
		// Suit le poids en vigueur tant qu'on n'est pas en train d'en saisir un.
		if (!savingWeight && myWeight !== null) ownWeightInput = String(myWeight);
	});

	async function saveOwnWeight() {
		if (!onSetOwnWeight) return;
		const parsed = parseFloat(ownWeightInput.replace(',', '.'));
		if (!(parsed > 0) || !Number.isFinite(parsed)) {
			weightError = 'Indiquez un nombre de parts strictement positif.';
			return;
		}
		savingWeight = true;
		weightError = null;
		try {
			await onSetOwnWeight(parsed);
		} catch (err) {
			weightError = err instanceof Error ? err.message : 'Impossible d’enregistrer cette part.';
		} finally {
			savingWeight = false;
		}
	}

	const MODES: readonly { mode: SplitMode; label: string }[] = [
		{ mode: 'equal', label: 'Parts égales' },
		{ mode: 'weighted', label: 'Pondérée' },
		{ mode: 'percentage', label: 'Pourcentages' },
		{ mode: 'fixed', label: 'Montants fixes' },
		{ mode: 'prorata', label: 'Au prorata' },
	];

	/**
	 * Le mode prorata n'apparaît que là où une date existe. Le proposer sur
	 * l'écran des profils reviendrait à figer des poids au jour où le profil a
	 * été créé — exactement ce que la règle de non-rétroactivité interdit.
	 */
	const availableModes = $derived(
		MODES.filter((option) => option.mode !== 'prorata' || prorataWeights !== undefined),
	);

	/** Ce que le groupe voit : des pourcentages. Jamais un revenu, jamais un poids brut. */
	const prorataShares = $derived.by(() => {
		if (!prorataWeights) return null;
		const participating = members.filter((m) => formState.participating[m.memberId]);
		if (participating.length === 0) return null;
		return sharePercentages(
			new Map(participating.map((m) => [m.memberId, prorataWeights.get(m.memberId) ?? 1])),
		);
	});

	/** Tout le monde au même poids : le prorata ne changerait alors rien. */
	const prorataIsFlat = $derived.by(() => {
		if (!prorataShares || prorataShares.size < 2) return false;
		const values = [...prorataShares.values()];
		return values.every((v) => Math.abs(v - values[0]!) < 0.05);
	});

	function setMode(mode: SplitMode) {
		formState = { ...formState, mode };
	}

	function toNumber(value: string | undefined): number {
		return parseFloat((value ?? '').replace(',', '.')) || 0;
	}

	const participatingCount = $derived(members.filter((m) => formState.participating[m.memberId]).length);
	const allParticipating = $derived(participatingCount === members.length && members.length > 0);

	function toggleAll() {
		const next = !allParticipating;
		formState = {
			...formState,
			participating: Object.fromEntries(members.map((m) => [m.memberId, next])),
		};
	}

	/**
	 * Le récapitulatif vivant sous la liste. C'est de la prévention d'erreur :
	 * avant, un total à 90 % ou 5 € manquants ne se voyait qu'au moment de
	 * valider, sous la forme d'un message d'erreur en bas de formulaire.
	 * Maintenant l'écart s'affiche pendant la saisie, là où on le corrige.
	 */
	const summary = $derived.by((): { text: string; ok: boolean } | null => {
		switch (formState.mode) {
			case 'equal': {
				if (members.length === 0) return null;
				return {
					text:
						participatingCount === 0
							? 'Personne n’est sélectionné'
							: `Partagé entre ${participatingCount} ${participatingCount > 1 ? 'personnes' : 'personne'}`,
					ok: participatingCount > 0,
				};
			}
			case 'weighted': {
				const total = members.reduce((sum, m) => sum + toNumber(formState.weights[m.memberId]), 0);
				return {
					text: total > 0 ? `${total} part${total > 1 ? 's' : ''} au total` : 'Aucune part saisie',
					ok: total > 0,
				};
			}
			case 'percentage': {
				const total = members.reduce((sum, m) => sum + toNumber(formState.percentages[m.memberId]), 0);
				const rounded = Math.round(total * 100) / 100;
				if (rounded === 100) return { text: 'Total : 100 %', ok: true };
				const gap = Math.round((100 - rounded) * 100) / 100;
				return {
					text:
						gap > 0
							? `Total : ${rounded} % — il manque ${gap} %`
							: `Total : ${rounded} % — ${-gap} % de trop`,
					ok: false,
				};
			}
			case 'prorata': {
				if (participatingCount === 0) return { text: 'Personne n’est sélectionné', ok: false };
				if (prorataIsFlat) {
					return {
						text: 'Tout le monde porte la même part : réglez vos poids pour que ça change quelque chose.',
						ok: false,
					};
				}
				return {
					text: `Réparti entre ${participatingCount} ${participatingCount > 1 ? 'personnes' : 'personne'}, selon les poids en vigueur à cette date`,
					ok: true,
				};
			}
			case 'fixed': {
				const total = members.reduce(
					(sum, m) => sum + Math.round(toNumber(formState.fixedAmounts[m.memberId]) * 100),
					0,
				);
				if (amountCents === undefined || amountCents <= 0) {
					return { text: `Total réparti : ${formatMoney(total, currency)}`, ok: total > 0 };
				}
				const gap = amountCents - total;
				if (gap === 0) return { text: 'Le total correspond au montant', ok: true };
				return {
					text:
						gap > 0
							? `Il reste ${formatMoney(gap, currency)} à répartir`
							: `${formatMoney(-gap, currency)} de trop`,
					ok: false,
				};
			}
		}
	});
</script>

<fieldset>
	<legend>Répartition</legend>

	<!-- Quatre boutons radio natifs de 13px, alignés en ligne avec leur
	     étiquette, étaient à la fois illisibles et impossibles à viser au
	     pouce. Le contrôle segmenté garde exactement les mêmes radios (donc le
	     clavier et le lecteur d'écran) mais leur donne une vraie surface. -->
	<div class="modes" role="radiogroup" aria-label="Mode de répartition">
		{#each availableModes as option (option.mode)}
			<label class="segment" class:active={formState.mode === option.mode}>
				<input
					type="radio"
					name="split-mode"
					class="sr-only"
					checked={formState.mode === option.mode}
					onchange={() => setMode(option.mode)}
				/>
				{option.label}
			</label>
		{/each}
	</div>

	{#if (formState.mode === 'equal' || formState.mode === 'prorata') && members.length > 1}
		<button type="button" class="toggle-all" onclick={toggleAll}>
			{allParticipating ? 'Ne sélectionner personne' : 'Sélectionner tout le monde'}
		</button>
	{/if}

	{#if formState.mode === 'prorata'}
		<!-- Dire d'où viennent ces pourcentages, sinon ils ont l'air tombés du
		     ciel. Et dire ce qu'ils ne sont pas : personne n'a saisi de salaire
		     ici, et l'application n'a nulle part où en mettre un. -->
		{#if onSetOwnWeight && meId}
			<!-- Sa propre part, réglable sans quitter la saisie. On ne peut régler
			     que la sienne : la règle du lot B1 tient, et il n'y a toujours nulle
			     part où saisir un revenu. -->
			<div class="own-weight">
				<label class="own-label" for="own-weight">Ma part</label>
				<input
					id="own-weight"
					type="text"
					inputmode="decimal"
					class="small tabular"
					bind:value={ownWeightInput}
				/>
				<span class="unit">part(s)</span>
				<button
					type="button"
					class="btn btn-secondary btn-sm"
					disabled={savingWeight || ownWeightInput === String(myWeight)}
					onclick={saveOwnWeight}
				>
					{savingWeight ? '…' : 'Enregistrer'}
				</button>
			</div>
			{#if weightError}
				<p class="summary" role="alert">{weightError}</p>
			{/if}
		{/if}

		<InfoHint summary="Vous ne réglez que votre part." label="En savoir plus sur le prorata">
			<p>
				Vous ne réglez que <strong>votre</strong> part, jamais celle des autres. Aucun revenu n'est
				demandé ni stocké : seulement un rapport, une part contre deux.
			</p>
			<p>
				Le groupe ne voit que les pourcentages ci-dessous, et ceux d'aujourd'hui ne changent rien
				aux dépenses déjà réparties.
			</p>
		</InfoHint>
	{/if}

	<ul class="split-inputs">
		{#each members as member (member.memberId)}
			<li>
				{#if formState.mode === 'equal'}
					<!-- Toute la ligne coche la case, pas seulement le carré de 18px. -->
					<label class="row-label">
						<input type="checkbox" bind:checked={formState.participating[member.memberId]} />
						<span class="member-name">{member.name}</span>
					</label>
				{:else if formState.mode === 'prorata'}
					<label class="row-label">
						<input type="checkbox" bind:checked={formState.participating[member.memberId]} />
						<span class="member-name">{member.name}</span>
					</label>
					<!-- Le pourcentage est en lecture seule : il se change chez soi,
					     pas dans le formulaire de dépense de quelqu'un d'autre. -->
					<span class="computed tabular">
						{#if formState.participating[member.memberId]}
							{prorataShares?.get(member.memberId)?.toLocaleString('fr-FR') ?? '—'} %
						{:else}
							—
						{/if}
					</span>
				{:else}
					<span class="member-name">{member.name}</span>
					{#if formState.mode === 'weighted'}
						<input
							type="text"
							inputmode="decimal"
							aria-label="Parts de {member.name}"
							bind:value={formState.weights[member.memberId]}
							class="small"
						/>
						<span class="unit">part(s)</span>
					{:else if formState.mode === 'percentage'}
						<input
							type="text"
							inputmode="decimal"
							aria-label="Pourcentage de {member.name}"
							bind:value={formState.percentages[member.memberId]}
							class="small"
						/>
						<span class="unit">%</span>
					{:else}
						<input
							type="text"
							inputmode="decimal"
							aria-label="Montant de {member.name}"
							bind:value={formState.fixedAmounts[member.memberId]}
							class="small"
						/>
						<span class="unit">{currency}</span>
					{/if}
				{/if}
			</li>
		{/each}
	</ul>

	{#if summary}
		<p class="summary" class:ok={summary.ok} aria-live="polite">{summary.text}</p>
	{/if}
</fieldset>

<style>
	fieldset {
		border: 1px solid var(--line);
		border-radius: var(--r-lg);
		background: var(--surface);
		padding: 0.85rem 1rem 1rem;
		margin: 0;
	}

	legend {
		padding-inline: 0.35rem;
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--ink-2);
	}

	/* Cinq segments ne tiennent sur aucune largeur de téléphone. Le défilement
	   horizontal qu'il y avait ici cachait la moitié des modes hors de l'écran,
	   sans rien pour signaler qu'il en restait — on ne découvrait « Au prorata »
	   que par accident. Ils passent donc à la ligne : tout est visible d'un coup
	   d'œil, quitte à prendre deux rangées. */
	.modes {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
		padding: 0.25rem;
		background: var(--surface-3);
		border-radius: var(--r);
	}

	.segment {
		/* `1 1 auto` et non `1 0 auto` : un segment peut rétrécir sous sa largeur
		   naturelle, ce qui évite qu'une rangée déborde à cause d'un seul mot. */
		flex: 1 1 auto;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 2.25rem;
		padding: 0.35rem 0.7rem;
		border-radius: var(--r-sm);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--muted);
		white-space: nowrap;
		cursor: pointer;
		transition: background 0.12s ease;
	}

	.segment:hover {
		color: var(--ink);
	}

	.segment.active {
		background: var(--surface);
		color: var(--ink);
		box-shadow: var(--shadow-1);
	}

	/* Le focus clavier vit sur la radio cachée : on le remonte visuellement
	   sur le segment, sinon il deviendrait invisible. */
	.segment:has(input:focus-visible) {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	.toggle-all {
		background: none;
		border: none;
		padding: 0.5rem 0 0;
		margin: 0;
		color: var(--accent-ink);
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}

	.toggle-all:hover {
		text-decoration: underline;
	}

	.own-weight {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
		margin-top: 0.75rem;
		padding: 0.6rem 0.75rem;
		border: 1px solid var(--line);
		border-radius: var(--r);
		background: var(--surface-3);
	}

	.own-label {
		flex: 1;
		min-width: 0;
		font-size: 0.9rem;
		font-weight: 600;
	}

	.own-weight {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
		margin-top: 0.75rem;
		padding: 0.6rem 0.75rem;
		border: 1px solid var(--line);
		border-radius: var(--r);
		background: var(--surface-3);
	}

	.own-label {
		flex: 1;
		min-width: 0;
		font-size: 0.9rem;
		font-weight: 600;
	}


	.computed {
		width: 4.5rem;
		flex: none;
		text-align: right;
		font-size: 0.9rem;
		font-weight: 600;
		color: var(--ink-2);
	}

	.split-inputs {
		list-style: none;
		padding: 0;
		margin: 0.75rem 0 0;
		display: flex;
		flex-direction: column;
	}

	.split-inputs li {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: var(--tap);
	}

	.split-inputs li + li {
		border-top: 1px solid var(--line);
	}

	.row-label {
		display: flex;
		align-items: center;
		gap: 0.65rem;
		flex: 1;
		min-height: var(--tap);
		cursor: pointer;
	}

	.member-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		font-size: 0.95rem;
	}

	input.small {
		width: 5.5rem;
		min-height: 2.25rem;
		flex: none;
		text-align: right;
	}

	.unit {
		width: 3.25rem;
		flex: none;
		color: var(--muted);
		font-size: 0.8rem;
	}

	.summary {
		margin: 0.85rem 0 0;
		padding-top: 0.75rem;
		border-top: 1px solid var(--line);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--negative);
	}

	.summary.ok {
		color: var(--muted);
		font-weight: 500;
	}
</style>
