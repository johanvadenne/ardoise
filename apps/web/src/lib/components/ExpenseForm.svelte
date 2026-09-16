<script lang="ts">
	import { untrack } from 'svelte';
	import {
		computeSplit,
		convertToGroupCurrency,
		currencyDecimals,
		formatMinorUnits,
		isMemberPresentOn,
		money,
		parseAmountToMinorUnits,
		weightsOn,
		type ForeignAmount,
		type MemberProjection,
		type SplitInput,
	} from '@zero/core';
	import type { GroupCategoryConfig } from '$lib/categories.js';
	import { currencyChoices } from '$lib/currencies.js';
	import { referenceRateFor } from '$lib/rates.js';
	import { formatMoney } from '$lib/format.js';
	import { formStateToSplitInput, splitInputToFormState } from '$lib/split-form.js';
	import CategoryPicker from './CategoryPicker.svelte';
	import InfoHint from './InfoHint.svelte';
	import SplitModePicker from './SplitModePicker.svelte';

	export interface ExpenseFormValues {
		label: string;
		date: string;
		/** Toujours dans la devise du groupe, déjà converti le cas échéant. */
		amountCents: number;
		/** Les avances : qui a sorti combien, dans la devise du groupe. */
		payers: Map<string, number>;
		category?: string;
		split: SplitInput;
		/** Renseigné seulement si la dépense a été payée dans une autre devise. */
		original?: ForeignAmount;
	}

	/** Le taux retenu et sa provenance, avant d'être figé dans l'événement. */
	interface ForeignAmountRate {
		rate: number;
		rateSource: ForeignAmount['rateSource'];
		rateAsOf?: string;
	}

	export interface SplitProfileOption {
		profileId: string;
		name: string;
		definition: SplitInput;
	}

	interface Props {
		/**
		 * Tous les membres actifs. Le formulaire écarte lui-même ceux qui
		 * n'étaient pas là à la date saisie (V1.1, lot B, règle 2) — l'appelant
		 * n'a pas à le faire, et ne doit pas : le filtre dépend d'un champ du
		 * formulaire, qui change sous les doigts.
		 */
		members: MemberProjection[];
		currency: string;
		/** Les catégories du groupe (V2.1) : les siennes en plus, les masquées en moins. */
		group?: GroupCategoryConfig | null;
		/** Qui saisit : permet de régler sa propre part en mode prorata. */
		meId?: string | undefined;
		/** Enregistre **sa** part relative, sans quitter la saisie (V2, lot B1). */
		onSetOwnWeight?: ((weight: number) => Promise<void>) | undefined;
		/** Crée une catégorie pour le groupe depuis le sélecteur. */
		onCreateCategory?: ((emoji: string, label: string) => Promise<{ id: string; emoji: string; label: string }>) | undefined;
		initial?: ExpenseFormValues;
		profiles?: SplitProfileOption[];
		/** Applied on mount for a brand-new expense (section "Profils de répartition mémorisés": "profil par défaut du groupe"). Ignored once `initial` is set — editing shows the expense's own ventilation instead. */
		defaultProfileId?: string;
		/** Qui paie, par défaut, pour une nouvelle dépense : la personne qui tient le téléphone. Sans elle, le formulaire retombait sur le premier membre du groupe — c'est-à-dire, huit fois sur dix, quelqu'un d'autre. */
		defaultPayerId?: string;
		submitLabel: string;
		submittingLabel: string;
		onSubmit: (values: ExpenseFormValues) => Promise<void>;
	}

	let {
		members,
		currency,
		group = null,
		meId,
		onSetOwnWeight,
		onCreateCategory,
		initial,
		profiles = [],
		defaultProfileId,
		defaultPayerId,
		submitLabel,
		submittingLabel,
		onSubmit,
	}: Props = $props();

	// `initial` seeds the form once and is deliberately never re-read after
	// that — this is an uncontrolled form, not a live mirror of the prop.
	let label = $state(untrack(() => initial?.label ?? ''));
	let date = $state(untrack(() => initial?.date ?? new Date().toISOString().slice(0, 10)));
	// Le champ montre ce qui a été **payé**, pas ce qui a été converti : rouvrir
	// une dépense en francs doit afficher des francs, sinon on ne reconnaît plus
	// son propre ticket de caisse.
	let amount = $state(
		untrack(() => {
			if (!initial) return '';
			if (initial.original) {
				return formatMinorUnits(initial.original.amount, initial.original.currency);
			}
			return formatMinorUnits(initial.amountCents, currency);
		}),
	);
	let payerId = $state(
		untrack(() => {
			if (initial) {
				const single = [...initial.payers.keys()];
				if (single.length === 1) return single[0] as string;
			}
			return defaultPayerId ?? members[0]?.memberId ?? '';
		}),
	);

	// « Payé à plusieurs » reste replié : la très grande majorité des dépenses
	// n'a qu'un payeur, et l'écran ne doit pas faire payer à tous le cas rare.
	let multiPayer = $state(untrack(() => (initial ? initial.payers.size > 1 : false)));
	// Saisie texte par membre, comme les montants fixes de la répartition.
	let advances = $state<Record<string, string>>(
		untrack(() => {
			const initialAdvances: Record<string, string> = {};
			for (const [id, cents] of initial?.payers ?? []) initialAdvances[id] = (cents / 100).toFixed(2);
			return initialAdvances;
		}),
	);
	let category = $state(untrack(() => initial?.category ?? ''));
	let appliedProfileId = $state('');
	/**
	 * Le libellé a-t-il été saisi à la main ?
	 *
	 * Vrai d'emblée en modification : un libellé déjà écrit appartient à celui
	 * qui l'a écrit, et changer de catégorie ne doit pas l'effacer.
	 */
	let labelTouched = $state(untrack(() => Boolean(initial?.label)));

	/**
	 * Le change (V2, lot B2). Trois états, et leur ordre de priorité est toute
	 * la logique du lot :
	 *
	 * 1. Un taux saisi à la main l'emporte sur tout — la banque a prélevé ce
	 *    qu'elle a prélevé.
	 * 2. Sinon, pour une dépense qu'on **modifie**, on garde le taux déjà inscrit
	 *    dans l'événement. Corriger un libellé un mois plus tard ne doit pas
	 *    faire bouger un solde parce que l'euro a changé entre-temps.
	 * 3. Sinon seulement, on va chercher le taux de référence de la date saisie.
	 */
	let expenseCurrency = $state(untrack(() => initial?.original?.currency ?? currency));
	const keptRate = untrack(() => initial?.original ?? null);
	let rateInput = $state(untrack(() => (keptRate ? String(keptRate.rate) : '')));
	let rateEdited = $state(false);
	/** Redemander le taux du jour, à la demande explicite — jamais tout seul. */
	let refreshRequested = $state(false);
	let referenceRate = $state<{ rate: number; asOf: string } | null>(null);
	let rateLoading = $state(false);

	const isForeign = $derived(expenseCurrency !== currency);

	/**
	 * Ne va chercher un taux que s'il en manque vraiment un. Sans cette
	 * condition, ouvrir l'écran de modification d'une vieille dépense
	 * réécrirait son taux avec celui d'aujourd'hui — silencieusement.
	 */
	const needsLookup = $derived(
		isForeign &&
			(refreshRequested || !keptRate || keptRate.currency !== expenseCurrency),
	);

	$effect(() => {
		if (!needsLookup) {
			referenceRate = null;
			return;
		}
		const from = expenseCurrency;
		const on = date;
		let cancelled = false;
		rateLoading = true;
		referenceRateFor(from, currency, on)
			.then((found) => {
				if (!cancelled) referenceRate = found;
			})
			.finally(() => {
				if (!cancelled) rateLoading = false;
			});
		return () => {
			cancelled = true;
		};
	});

	/** Le taux effectivement appliqué, et d'où il vient. `null` : il en manque un. */
	const effectiveRate = $derived.by((): ForeignAmountRate | null => {
		if (!isForeign) return null;
		if (rateEdited) {
			const typed = parseFloat(rateInput.replace(',', '.'));
			return typed > 0 && Number.isFinite(typed) ? { rate: typed, rateSource: 'manual' } : null;
		}
		if (keptRate && keptRate.currency === expenseCurrency && !refreshRequested) {
			return {
				rate: keptRate.rate,
				rateSource: keptRate.rateSource,
				...(keptRate.rateAsOf ? { rateAsOf: keptRate.rateAsOf } : {}),
			};
		}
		if (referenceRate) {
			return { rate: referenceRate.rate, rateSource: 'reference', rateAsOf: referenceRate.asOf };
		}
		return null;
	});

	/** Le montant tel qu'il a été tapé, en unités mineures de la devise choisie. */
	const amountMinor = $derived(parseAmountToMinorUnits(amount, expenseCurrency) ?? 0);

	// Tout ce qui suit travaille sur les seuls membres présents à la date saisie
	// (V1.1, lot B, règle 2). Changer la date recompose donc la répartition toute
	// seule : une dépense d'août ne concerne pas quelqu'un arrivé en septembre.
	const eligibleMembers = $derived(members.filter((m) => isMemberPresentOn(m, date)));
	const absentMembers = $derived(members.filter((m) => !isMemberPresentOn(m, date)));
	const memberIds = $derived(eligibleMembers.map((m) => m.memberId));

	let formState = $state(
		untrack(() => {
			if (initial) return splitInputToFormState(initial.split, memberIds);
			const defaultProfile = profiles.find((p) => p.profileId === defaultProfileId);
			return splitInputToFormState(defaultProfile?.definition ?? null, memberIds);
		}),
	);

	let error = $state<string | null>(null);
	let submitting = $state(false);

	// Le payeur doit lui aussi avoir été là. Si la date recule avant son arrivée,
	// on bascule sur le premier membre éligible plutôt que de laisser un
	// sélecteur pointer quelqu'un qui a disparu de la liste.
	$effect(() => {
		if (eligibleMembers.length === 0) return;
		if (!eligibleMembers.some((m) => m.memberId === payerId)) {
			payerId = eligibleMembers[0]!.memberId;
		}
	});

	/**
	 * Le montant dans la devise du groupe — c'est **lui** qui part dans
	 * l'événement, qui alimente les avances et la répartition. La conversion a
	 * donc lieu ici, une seule fois, et plus jamais ensuite.
	 */
	const amountCents = $derived.by(() => {
		if (!isForeign) return amountMinor;
		if (!effectiveRate || amountMinor <= 0) return 0;
		return convertToGroupCurrency(amountMinor, expenseCurrency, currency, effectiveRate.rate);
	});

	/** La provenance à inscrire dans l'événement, quand il y en a une à inscrire. */
	const original = $derived.by((): ForeignAmount | undefined => {
		if (!isForeign || !effectiveRate || amountMinor <= 0) return undefined;
		return {
			currency: expenseCurrency,
			amount: amountMinor,
			rate: effectiveRate.rate,
			rateSource: effectiveRate.rateSource,
			...(effectiveRate.rateAsOf ? { rateAsOf: effectiveRate.rateAsOf } : {}),
		};
	});

	/** Les avances effectives : un seul payeur, ou la saisie par membre. */
	const payers = $derived.by(() => {
		if (!multiPayer) return new Map(payerId ? [[payerId, amountCents]] : []);
		const entries = new Map<string, number>();
		for (const member of eligibleMembers) {
			const cents = Math.round((parseFloat((advances[member.memberId] ?? '').replace(',', '.')) || 0) * 100);
			if (cents > 0) entries.set(member.memberId, cents);
		}
		return entries;
	});

	const advanced = $derived([...payers.values()].reduce((total, cents) => total + cents, 0));
	/** Ce qui manque (positif) ou ce qui est en trop (négatif) pour couvrir le montant. */
	const remaining = $derived(amountCents - advanced);

	/** Verse tout le reste à affecter sur le premier membre qui n'a rien mis. */
	function absorbRemainder() {
		const target =
			eligibleMembers.find((m) => !payers.has(m.memberId)) ?? eligibleMembers[0];
		if (!target) return;
		const current = payers.get(target.memberId) ?? 0;
		advances = { ...advances, [target.memberId]: ((current + remaining) / 100).toFixed(2) };
	}
	/**
	 * Les poids en vigueur **à la date saisie**, pas ceux d'aujourd'hui (V2, lot
	 * B1). Saisir en octobre une dépense datée de mars la répartit avec les
	 * poids de mars : c'est ce qui permet de corriger son poids sans réécrire le
	 * passé. Recalculé quand la date change, comme la liste des membres éligibles.
	 */
	const prorataWeights = $derived(weightsOn(eligibleMembers, memberIds, date));
	const splitInput = $derived(formStateToSplitInput(formState, memberIds, () => prorataWeights));

	const preview = $derived.by(() => {
		if (!splitInput || amountCents <= 0) return null;
		try {
			return computeSplit(money(amountCents), splitInput);
		} catch {
			return null;
		}
	});

	/**
	 * Choisir « Courses » alors que le libellé est vide le remplit avec
	 * « Courses ». Neuf fois sur dix c'est le libellé qu'on allait taper, et
	 * dans le cas contraire il reste modifiable.
	 *
	 * Uniquement si le champ est vide : on ne réécrit jamais ce que quelqu'un a
	 * saisi. Changer d'avis sur la catégorie après avoir tapé « Pizza du
	 * vendredi » ne doit pas effacer « Pizza du vendredi ».
	 */
	function prefillLabelFrom(picked: { label: string }) {
		// Tant que personne n'a touché au libellé, il suit la catégorie : cliquer
		// « Courses » puis « Transport » affiche « Transport », et non « Courses »
		// figé par le premier clic. Dès la première frappe, le champ appartient à
		// l'utilisateur et plus rien ne le réécrit.
		if (!labelTouched) label = picked.label;
	}

	function applyProfile(profileId: string) {
		appliedProfileId = profileId;
		const profile = profiles.find((p) => p.profileId === profileId);
		if (profile) formState = splitInputToFormState(profile.definition, memberIds);
	}

	/**
	 * Ce qui empêche encore d'enregistrer, en direct.
	 *
	 * Avant, le formulaire ne disait rien tant qu'on n'avait pas cliqué, et le
	 * bouton échouait sur un seul message à la fois : on corrigeait le libellé,
	 * on recliquait, on apprenait qu'il manquait aussi la répartition. Tout est
	 * maintenant listé avant le clic, et la même liste sert de garde à l'envoi —
	 * une seule source de vérité, donc pas de message qui contredise le bouton.
	 */
	const blockers = $derived.by(() => {
		const missing: string[] = [];
		if (!label.trim()) missing.push('Ajoutez un libellé.');
		if (amountMinor <= 0) missing.push('Indiquez un montant.');
		if (isForeign && !effectiveRate) {
			missing.push(
				`Indiquez le taux de change ${expenseCurrency} → ${currency} : aucun taux de référence n'est disponible pour cette date.`,
			);
		}
		if (eligibleMembers.length === 0) {
			missing.push('Personne n’était dans le groupe à cette date : corrigez la date.');
		} else if (!splitInput) {
			missing.push('Choisissez au moins une personne dans la répartition.');
		} else if (amountCents > 0 && !preview) {
			missing.push('La répartition ne correspond pas au montant.');
		}
		if (amountCents > 0) {
			if (payers.size === 0) missing.push('Indiquez qui a avancé la dépense.');
			else if (remaining > 0) {
				missing.push(`Il reste ${formatMoney(remaining, currency)} à affecter entre les payeurs.`);
			} else if (remaining < 0) {
				missing.push(`Les avances dépassent le montant de ${formatMoney(-remaining, currency)}.`);
			}
		}
		return missing;
	});

	/**
	 * Entrée dans un champ n'enregistre plus la dépense.
	 *
	 * Le navigateur soumet un formulaire dès qu'on appuie sur Entrée dans un
	 * champ texte. Sur ce formulaire-là, c'est un piège : on tape le montant,
	 * on appuie sur Entrée par réflexe pour « valider le champ », et la dépense
	 * part avec une répartition qu'on n'avait pas fini de régler.
	 *
	 * Seul le bouton d'envoi enregistre désormais. Entrée reste actif sur ce
	 * bouton (c'est un bouton, le clavier le déclenche normalement), donc rien
	 * n'est perdu pour qui navigue au clavier.
	 */
	function blockImplicitSubmit(event: KeyboardEvent) {
		if (event.key !== 'Enter') return;
		const target = event.target as HTMLElement | null;
		if (target instanceof HTMLTextAreaElement || target instanceof HTMLButtonElement) return;
		event.preventDefault();
	}

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		error = null;

		// Le garde et l'affichage lisent la **même** liste : impossible qu'un
		// bouton refuse pour une raison que l'écran n'avait pas annoncée.
		if (blockers.length > 0 || !splitInput) {
			error = blockers[0] ?? 'La répartition ne correspond pas au montant.';
			return;
		}

		submitting = true;
		try {
			await onSubmit({
				label: label.trim(),
				date,
				amountCents,
				payers: new Map(payers),
				split: splitInput,
				...(category.trim() ? { category: category.trim() } : {}),
				...(original ? { original } : {}),
			});
		} catch (err) {
			error = err instanceof Error ? err.message : 'Une erreur est survenue.';
		} finally {
			submitting = false;
		}
	}
</script>

<!-- Le gestionnaire est bien sur le `<form>`, et pas sur un enfant : c'est le
     formulaire lui-même dont on intercepte la soumission implicite. Le poser
     ailleurs manquerait les champs qu'on aurait oublié d'équiper — exactement
     le genre d'oubli qui ne se voit pas. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form class="form" onsubmit={handleSubmit} onkeydown={blockImplicitSubmit}>
	<label class="field">
		Libellé
		<input
			type="text"
			bind:value={label}
			oninput={() => (labelTouched = true)}
			placeholder="Courses"
			autocomplete="off"
			required
		/>
	</label>

	<div class="field-row">
		<label class="field">
			Montant
			<span class="amount-field">
				<input
					type="text"
					inputmode="decimal"
					bind:value={amount}
					placeholder={currencyDecimals(expenseCurrency) === 0 ? '0' : '0,00'}
					class="tabular"
					required
				/>
				<!-- Le sélecteur de devise vit dans le champ du montant, là où la
				     question se pose. Un menu séparé plus bas dans le formulaire se
				     serait fait oublier neuf fois sur dix, et la dépense aurait été
				     enregistrée en euros. -->
				<select
					class="currency-suffix"
					aria-label="Devise de la dépense"
					bind:value={expenseCurrency}
				>
					{#each currencyChoices(currency) as option (option.code)}
						<option value={option.code}>{option.code}</option>
					{/each}
				</select>
			</span>
		</label>

		<label class="field">
			Date
			<input type="date" bind:value={date} required />
		</label>
	</div>

	{#if isForeign}
		<fieldset class="exchange">
			<legend>Change</legend>

			<div class="rate-row">
				<label class="field rate-field">
					1 {expenseCurrency} =
					<span class="amount-field">
						<input
							type="text"
							inputmode="decimal"
							class="tabular"
							aria-label="Taux de change appliqué"
							placeholder={referenceRate ? String(referenceRate.rate) : ''}
							value={rateEdited
								? rateInput
								: (effectiveRate?.rate.toString() ?? '')}
							oninput={(e) => {
								rateInput = e.currentTarget.value;
								rateEdited = true;
							}}
						/>
						<span class="suffix" aria-hidden="true">{currency}</span>
					</span>
				</label>
			</div>

			{#if rateLoading}
				<p class="hint">Recherche du taux du {date}…</p>
			{:else if effectiveRate?.rateSource === 'manual'}
				<p class="hint">
					Taux saisi à la main. C'est celui qui compte : votre banque a prélevé ce qu'elle a
					prélevé, commission comprise.
				</p>
			{:else if effectiveRate?.rateSource === 'reference'}
				<p class="hint">
					Taux de référence de la Banque centrale européenne{effectiveRate.rateAsOf
						? ` du ${effectiveRate.rateAsOf}`
						: ''}. Il n'inclut aucune commission bancaire — si votre relevé indique autre chose,
					corrigez-le ci-dessus.
				</p>
			{:else}
				<!-- Le cas « taux indisponible » : on le dit, et on n'invente rien. -->
				<p class="alert alert-info no-rate">
					Aucun taux de référence pour cette date et cette devise. Indiquez celui de votre relevé
					bancaire — c'est de toute façon le plus juste.
				</p>
			{/if}

			{#if keptRate && keptRate.currency === expenseCurrency && !rateEdited && !refreshRequested}
				<!-- Dire qu'on a **gardé** le taux d'origine, plutôt que de le
				     remplacer en silence : sans ce message, corriger un libellé
				     pourrait sembler avoir changé le montant. -->
				<p class="hint">
					Taux d'origine de la dépense, conservé tel quel. Les soldes déjà calculés ne bougent pas.
					<button type="button" class="link-action inline" onclick={() => (refreshRequested = true)}>
						Utiliser le taux du {date}
					</button>
				</p>
			{/if}

			{#if amountCents > 0}
				<p class="converted">
					{formatMinorUnits(amountMinor, expenseCurrency)}
					{expenseCurrency} = <strong>{formatMoney(amountCents, currency)}</strong>
				</p>
				<p class="hint">
					C'est ce montant converti qui est enregistré et réparti. Le taux est figé maintenant : il
					ne sera jamais recalculé, même si la devise bouge.
				</p>
			{/if}
		</fieldset>
	{/if}

	{#if !multiPayer}
		<label class="field">
			Payé par
			<select bind:value={payerId}>
				{#each eligibleMembers as member (member.memberId)}
					<option value={member.memberId}>{member.name}</option>
				{/each}
			</select>
		</label>
		{#if eligibleMembers.length > 1}
			<button type="button" class="link-action" onclick={() => (multiPayer = true)}>
				Payé à plusieurs ?
			</button>
		{/if}
	{:else}
		<fieldset class="payers">
			<legend>Avancé par</legend>
			<InfoHint summary="Indiquez ce que chacun a réellement sorti." label="En savoir plus sur les avances">
				<p>
					Le resto à plusieurs cartes. C'est indépendant de la répartition : on peut avancer sans
					rien porter, et porter sans rien avancer.
				</p>
			</InfoHint>
			<ul>
				{#each eligibleMembers as member (member.memberId)}
					<li>
						<span class="who">{member.name}</span>
						<input
							type="text"
							inputmode="decimal"
							class="small tabular"
							aria-label="Avance de {member.name}"
							bind:value={advances[member.memberId]}
						/>
						<span class="unit">{currency}</span>
					</li>
				{/each}
			</ul>

			<!-- Le reste à affecter, en direct : c'est lui qui évite de découvrir
			     l'écart au moment de valider. -->
			<p class="remainder" class:ok={remaining === 0} aria-live="polite">
				{#if remaining === 0}
					Les avances couvrent le montant.
				{:else if remaining > 0}
					Il reste {formatMoney(remaining, currency)} à affecter.
				{:else}
					{formatMoney(-remaining, currency)} de trop.
				{/if}
			</p>

			<div class="payers-actions">
				{#if remaining !== 0 && amountCents > 0}
					<button type="button" class="btn btn-secondary btn-sm" onclick={absorbRemainder}>
						Affecter le reste
					</button>
				{/if}
				<button
					type="button"
					class="btn btn-ghost btn-sm"
					onclick={() => {
						multiPayer = false;
						advances = {};
					}}
				>
					Un seul payeur
				</button>
			</div>
		</fieldset>
	{/if}

	<CategoryPicker bind:value={category} onpick={prefillLabelFrom} {group} onCreate={onCreateCategory} />

	{#if profiles.length > 0}
		<label class="field">
			Profil de répartition <span class="optional">— facultatif</span>
			<select value={appliedProfileId} onchange={(e) => applyProfile(e.currentTarget.value)}>
				<option value="">Répartition personnalisée</option>
				{#each profiles as profile (profile.profileId)}
					<option value={profile.profileId}>{profile.name}</option>
				{/each}
			</select>
		</label>
	{/if}

	{#if absentMembers.length > 0}
		<!-- Dire pourquoi quelqu'un a disparu de la liste, plutôt que de le faire
		     disparaître en silence : sans ce message, l'écran aurait l'air d'avoir
		     oublié un colocataire. -->
		<p class="alert alert-info absent">
			{#if absentMembers.length === 1}
				<strong>{absentMembers[0]!.name}</strong> n'était pas dans le groupe à cette date : cette
				dépense ne lui est pas répartie.
			{:else}
				{absentMembers.map((m) => m.name).join(', ')} n'étaient pas dans le groupe à cette date :
				cette dépense ne leur est pas répartie.
			{/if}
		</p>
	{/if}

	{#if eligibleMembers.length === 0}
		<p class="alert alert-error" role="alert">
			Personne n'était dans le groupe à cette date. Corrigez la date, ou les dates d'entrée des
			membres.
		</p>
	{:else}
		<SplitModePicker
			members={eligibleMembers}
			{currency}
			{amountCents}
			{prorataWeights}
			{meId}
			{onSetOwnWeight}
			bind:formState
		/>
	{/if}

	{#if preview}
		<section class="preview card">
			<h2>Qui doit quoi</h2>
			<ul>
				{#each eligibleMembers as member (member.memberId)}
					{@const share = preview.get(member.memberId)}
					{#if share !== undefined}
						<li>
							<span>{member.name}</span>
							<span class="tabular">{formatMoney(share, currency)}</span>
						</li>
					{/if}
				{/each}
			</ul>
		</section>
	{/if}

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	{#if blockers.length > 0}
		<!-- Annoncé avant le clic, et non après : on voit tout ce qui manque d'un
		     coup, au lieu de le découvrir une raison à la fois. `aria-live` le dit
		     aussi au lecteur d'écran à mesure que la liste se vide. -->
		<div class="blockers" aria-live="polite">
			<p class="blockers-title">
				{blockers.length > 1 ? 'Il reste à compléter :' : 'Il reste à compléter :'}
			</p>
			<ul>
				{#each blockers as blocker (blocker)}
					<li>{blocker}</li>
				{/each}
			</ul>
		</div>
	{/if}

	<!-- Le bouton reste cliquable : désactivé, il ne dirait pas pourquoi, et un
	     bouton gris sans explication est une impasse. La liste au-dessus fait le
	     travail, et le clic redit le premier point manquant. -->
	<button class="btn btn-accent btn-block" type="submit" disabled={submitting}>
		{submitting ? submittingLabel : submitLabel}
	</button>
</form>

<style>
	.form {
		margin-top: 1rem;
	}

	.link-action {
		align-self: flex-start;
		background: none;
		border: none;
		padding: 0;
		margin-top: -0.4rem;
		color: var(--accent-ink);
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}

	.link-action:hover {
		text-decoration: underline;
	}

	.payers {
		border: 1px solid var(--line);
		border-radius: var(--r-lg);
		background: var(--surface);
		padding: 0.85rem 1rem 1rem;
		margin: 0;
	}

	.payers legend {
		padding-inline: 0.35rem;
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--ink-2);
	}


	.payers ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.payers li {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: var(--tap);
	}

	.payers li + li {
		border-top: 1px solid var(--line);
	}

	.payers .who {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		font-size: 0.95rem;
	}

	.payers input.small {
		width: 5.5rem;
		min-height: 2.25rem;
		flex: none;
		text-align: right;
	}

	.payers .unit {
		width: 2.5rem;
		flex: none;
		color: var(--muted);
		font-size: 0.8rem;
	}

	.remainder {
		margin: 0.85rem 0 0.75rem;
		padding-top: 0.75rem;
		border-top: 1px solid var(--line);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--negative);
	}

	.remainder.ok {
		color: var(--muted);
		font-weight: 500;
	}

	.payers-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.optional {
		font-weight: 400;
		color: var(--muted);
	}

	.absent {
		margin: 0;
	}

	/* La devise vit dans le champ, pas dans l'étiquette : on la voit en tapant
	   le montant, au moment exact où elle renseigne. */
	.amount-field {
		position: relative;
		display: block;
	}

	.amount-field input {
		padding-right: 3.25rem;
	}

	/* Le sélecteur se fond dans le champ : il occupe la place du suffixe de
	   devise, sans ressembler à un second contrôle posé à côté. */
	.currency-suffix {
		position: absolute;
		right: 0.35rem;
		top: 50%;
		transform: translateY(-50%);
		width: auto;
		min-height: 1.9rem;
		padding: 0 1.4rem 0 0.4rem;
		border: none;
		background: transparent;
		color: var(--muted);
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}

	.currency-suffix:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
		border-radius: var(--r-sm);
	}

	.exchange {
		border: 1px solid var(--line);
		border-radius: var(--r-lg);
		background: var(--surface);
		padding: 0.85rem 1rem 1rem;
		margin: 0;
	}

	.exchange legend {
		padding-inline: 0.35rem;
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--ink-2);
	}

	.rate-row {
		display: flex;
		gap: 0.6rem;
	}

	.rate-field {
		flex: 1;
		min-width: 0;
	}

	.no-rate {
		margin: 0.5rem 0 0;
	}

	.converted {
		margin: 0.85rem 0 0.35rem;
		padding-top: 0.75rem;
		border-top: 1px solid var(--line);
		font-size: 0.95rem;
		color: var(--ink-2);
	}

	.link-action.inline {
		margin-top: 0;
		font-size: inherit;
	}

	.suffix {
		position: absolute;
		right: 0.85rem;
		top: 50%;
		transform: translateY(-50%);
		color: var(--muted);
		font-size: 0.85rem;
		font-weight: 600;
		pointer-events: none;
	}

	.blockers {
		border: 1px solid var(--line);
		border-left: 3px solid var(--negative);
		border-radius: var(--r);
		background: var(--surface-3);
		padding: 0.7rem 0.9rem;
	}

	.blockers-title {
		margin: 0 0 0.35rem;
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--ink-2);
	}

	.blockers ul {
		margin: 0;
		padding-left: 1.1rem;
		color: var(--ink-2);
		font-size: 0.85rem;
		line-height: 1.55;
	}

	.preview {
		padding: 0.85rem 1rem 1rem;
	}

	.preview h2 {
		margin: 0 0 0.5rem;
		font-size: 0.8rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--faint);
	}

	.preview ul {
		list-style: none;
		padding: 0;
		margin: 0;
	}

	.preview li {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
		padding: 0.35rem 0;
		font-size: 0.9rem;
		color: var(--ink-2);
	}

	.preview li + li {
		border-top: 1px solid var(--line);
	}
</style>
