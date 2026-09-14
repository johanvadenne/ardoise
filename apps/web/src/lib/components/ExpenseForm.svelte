<script lang="ts">
	import { untrack } from 'svelte';
	import { computeSplit, money, type SplitInput } from '@zero/core';
	import { formatMoney } from '$lib/format.js';
	import { formStateToSplitInput, splitInputToFormState } from '$lib/split-form.js';
	import SplitModePicker from './SplitModePicker.svelte';

	export interface ExpenseFormValues {
		label: string;
		date: string;
		amountCents: number;
		payerId: string;
		category?: string;
		split: SplitInput;
	}

	export interface SplitProfileOption {
		profileId: string;
		name: string;
		definition: SplitInput;
	}

	interface Props {
		members: { memberId: string; name: string }[];
		currency: string;
		initial?: ExpenseFormValues;
		profiles?: SplitProfileOption[];
		/** Applied on mount for a brand-new expense (section "Profils de répartition mémorisés": "profil par défaut du groupe"). Ignored once `initial` is set — editing shows the expense's own ventilation instead. */
		defaultProfileId?: string;
		submitLabel: string;
		submittingLabel: string;
		onSubmit: (values: ExpenseFormValues) => Promise<void>;
	}

	let {
		members,
		currency,
		initial,
		profiles = [],
		defaultProfileId,
		submitLabel,
		submittingLabel,
		onSubmit,
	}: Props = $props();

	const memberIds = $derived(members.map((m) => m.memberId));

	// `initial` seeds the form once and is deliberately never re-read after
	// that — this is an uncontrolled form, not a live mirror of the prop.
	let label = $state(untrack(() => initial?.label ?? ''));
	let date = $state(untrack(() => initial?.date ?? new Date().toISOString().slice(0, 10)));
	let amount = $state(untrack(() => (initial ? (initial.amountCents / 100).toFixed(2) : '')));
	let payerId = $state(untrack(() => initial?.payerId ?? members[0]?.memberId ?? ''));
	let category = $state(untrack(() => initial?.category ?? ''));

	let formState = $state(
		untrack(() => {
			if (initial) return splitInputToFormState(initial.split, memberIds);
			const defaultProfile = profiles.find((p) => p.profileId === defaultProfileId);
			return splitInputToFormState(defaultProfile?.definition ?? null, memberIds);
		}),
	);

	let error = $state<string | null>(null);
	let submitting = $state(false);

	const amountCents = $derived(Math.round((parseFloat(amount.replace(',', '.')) || 0) * 100));
	const splitInput = $derived(formStateToSplitInput(formState, memberIds));

	const preview = $derived.by(() => {
		if (!splitInput || amountCents <= 0) return null;
		try {
			return computeSplit(money(amountCents), splitInput);
		} catch {
			return null;
		}
	});

	function applyProfile(profileId: string) {
		const profile = profiles.find((p) => p.profileId === profileId);
		if (profile) formState = splitInputToFormState(profile.definition, memberIds);
	}

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		error = null;

		if (!label.trim()) {
			error = 'Ajoutez un libellé.';
			return;
		}
		if (amountCents <= 0) {
			error = 'Montant invalide.';
			return;
		}
		if (!splitInput || !preview) {
			error = 'La répartition ne correspond pas au montant.';
			return;
		}

		submitting = true;
		try {
			await onSubmit({
				label: label.trim(),
				date,
				amountCents,
				payerId,
				split: splitInput,
				...(category.trim() ? { category: category.trim() } : {}),
			});
		} catch (err) {
			error = err instanceof Error ? err.message : 'Une erreur est survenue.';
		} finally {
			submitting = false;
		}
	}
</script>

<form onsubmit={handleSubmit}>
	<label>
		Libellé
		<input type="text" bind:value={label} placeholder="Courses" required />
	</label>

	<div class="row">
		<label>
			Montant ({currency})
			<input type="text" inputmode="decimal" bind:value={amount} placeholder="0,00" required />
		</label>

		<label>
			Date
			<input type="date" bind:value={date} required />
		</label>
	</div>

	<label>
		Payé par
		<select bind:value={payerId}>
			{#each members as member (member.memberId)}
				<option value={member.memberId}>{member.name}</option>
			{/each}
		</select>
	</label>

	<label>
		Catégorie (optionnel)
		<input type="text" bind:value={category} placeholder="Alimentation" />
	</label>

	{#if profiles.length > 0}
		<label>
			Profil de répartition
			<select onchange={(e) => applyProfile(e.currentTarget.value)}>
				<option value="">Choisir…</option>
				{#each profiles as profile (profile.profileId)}
					<option value={profile.profileId}>{profile.name}</option>
				{/each}
			</select>
		</label>
	{/if}

	<SplitModePicker {members} {currency} bind:formState />

	{#if preview}
		<section class="preview">
			<h2>Aperçu</h2>
			<ul>
				{#each members as member (member.memberId)}
					{@const share = preview.get(member.memberId)}
					{#if share !== undefined}
						<li><span>{member.name}</span><span>{formatMoney(share, currency)}</span></li>
					{/if}
				{/each}
			</ul>
		</section>
	{/if}

	{#if error}
		<p class="error">{error}</p>
	{/if}

	<button type="submit" disabled={submitting}>
		{submitting ? submittingLabel : submitLabel}
	</button>
</form>

<style>
	form {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		margin-top: 1rem;
	}

	.row {
		display: flex;
		gap: 1rem;
	}

	.row label {
		flex: 1;
	}

	label {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		font-size: 0.9rem;
	}

	input,
	select {
		padding: 0.5rem 0.6rem;
		border: 1px solid #ccc;
		border-radius: 0.4rem;
		font-size: 1rem;
	}

	.preview ul {
		list-style: none;
		padding: 0;
		margin: 0.5rem 0 0;
	}

	.preview li {
		display: flex;
		justify-content: space-between;
		padding: 0.3rem 0;
		font-size: 0.9rem;
		color: #444;
	}

	.error {
		color: #b00020;
		font-size: 0.9rem;
	}

	button {
		padding: 0.6rem 1.2rem;
		background: #111;
		color: #fff;
		border: none;
		border-radius: 0.5rem;
		font-size: 1rem;
		cursor: pointer;
	}

	button:disabled {
		opacity: 0.6;
		cursor: default;
	}
</style>
