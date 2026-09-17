<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import {
		computeProratedShares,
		computeSplit,
		gateRecurringExpenses,
		money,
		splitInputFromJSON,
		type SerializedProjections,
	} from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import PremiumBadge from '$lib/components/PremiumBadge.svelte';
	import InfoHint from '$lib/components/InfoHint.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import SplitModePicker from '$lib/components/SplitModePicker.svelte';
	import {
		createRecurring,
		deleteRecurring,
		setRecurringSuspended,
		updateRecurring,
	} from '$lib/commands/recurring.js';
	import { formatMoney, formatMonth } from '$lib/format.js';
	import { formStateToSplitInput, splitInputToFormState, type SplitFormState } from '$lib/split-form.js';
	import { loadProjections, replayGroup } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';
	import { ensureEntitled } from '$lib/gate.js';
	import { getCachedSubscription, isGroupEntitled } from '$lib/subscription.js';

	const groupId = page.params.groupId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);

	const members = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const memberIds = $derived(members.map((m) => m.memberId));
	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const memberNameById = $derived(new Map(members.map((m) => [m.memberId, m.name])));
	const templates = $derived(projections?.recurringExpenses ?? []);

	let editingId = $state<string | null>(null);
	// Même raisonnement que pour les profils : ce formulaire est long, il ne
	// s'affiche que quand on vient réellement créer ou modifier un modèle.
	let formOpen = $state(false);
	let confirmingDeleteId = $state<string | null>(null);
	let label = $state('');
	let payerId = $state('');
	let variableAmount = $state(false);
	let amount = $state('');
	let dayOfMonth = $state('1');
	let formState = $state<SplitFormState>(splitInputToFormState(null, []));
	let saving = $state(false);
	let error = $state<string | null>(null);
	// Comme pour les profils : seule la création est payante, un modèle déjà
	// enregistré reste modifiable et suspendable sans abonnement.
	let entitled = $state(true);

	const amountCents = $derived(
		variableAmount ? undefined : Math.round((parseFloat(amount.replace(',', '.')) || 0) * 100),
	);

	/**
	 * Ce que ce modèle donnerait sur le mois en cours, prorata compris.
	 *
	 * La feuille de route l'exige mot pour mot : « aperçu détaillé du prorata,
	 * jours comptés visibles, aucune boîte noire ». Quelqu'un qui verra 312,90 €
	 * tomber sur son solde doit pouvoir vérifier d'où sort le chiffre avant même
	 * que la dépense soit générée.
	 */
	const currentMonth = new Date().toISOString().slice(0, 7);

	const proratedPreview = $derived.by(() => {
		if (variableAmount || !amountCents || amountCents <= 0) return null;
		const splitInput = formStateToSplitInput(formState, memberIds);
		if (!splitInput) return null;
		try {
			const full = computeSplit(money(amountCents), splitInput);
			const detail = computeProratedShares(money(amountCents), full, members, currentMonth);
			// Rien à montrer si personne n'a de présence partielle : l'aperçu
			// répéterait simplement la répartition déjà affichée au-dessus.
			return detail.some((d) => d.daysPresent < d.daysInMonth) ? detail : null;
		} catch {
			return null;
		}
	});

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {
			// Offline is expected — the change is already visible locally.
		});
	}

	function resetForm() {
		editingId = null;
		label = '';
		payerId = session?.memberId ?? members[0]?.memberId ?? '';
		variableAmount = false;
		amount = '';
		dayOfMonth = '1';
		formState = splitInputToFormState(null, memberIds);
		error = null;
	}

	function startCreate() {
		resetForm();
		formOpen = true;
	}

	function closeForm() {
		resetForm();
		formOpen = false;
	}

	function startEdit(recurringId: string) {
		const template = templates.find((r) => r.recurringId === recurringId);
		if (!template) return;
		editingId = recurringId;
		label = template.label;
		payerId = template.payerId;
		variableAmount = template.amount === null;
		amount = template.amount !== null ? (template.amount / 100).toFixed(2) : '';
		dayOfMonth = String(template.dayOfMonth);
		formState = splitInputToFormState(splitInputFromJSON(template.split), memberIds);
		error = null;
		formOpen = true;
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
		entitled = await isGroupEntitled(groupId);
		resetForm();
	});

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		error = null;

		const splitInput = formStateToSplitInput(formState, memberIds);
		const day = Math.round(parseFloat(dayOfMonth) || 0);
		const cents = variableAmount ? null : Math.round((parseFloat(amount.replace(',', '.')) || 0) * 100);

		if (!label.trim() || !payerId || !splitInput || day < 1 || day > 28) {
			error = 'Vérifiez le libellé, le payeur, le jour du mois (1-28) et la répartition.';
			return;
		}
		if (!variableAmount && (cents === null || cents <= 0)) {
			error = 'Montant invalide.';
			return;
		}

		// Seule la création est réservée aux groupes premium (section 8) — un
		// modèle déjà existant reste modifiable même si l'abonnement a expiré.
		if (!editingId) {
			const lock = gateRecurringExpenses(await getCachedSubscription(groupId), new Date());
			if (!(await ensureEntitled(groupId, lock))) return;
		}

		saving = true;
		try {
			if (editingId) {
				await updateRecurring(groupId, editingId, {
					label: label.trim(),
					payerId,
					amountCents: cents,
					dayOfMonth: day,
					split: splitInput,
					suspended: templates.find((r) => r.recurringId === editingId)?.suspended ?? false,
				});
			} else {
				await createRecurring(groupId, {
					label: label.trim(),
					payerId,
					amountCents: cents,
					dayOfMonth: day,
					split: splitInput,
				});
			}
			projections = await replayGroup(groupId);
			syncInBackground();
			closeForm();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Une erreur est survenue.';
		} finally {
			saving = false;
		}
	}

	async function handleToggleSuspended(recurringId: string, suspended: boolean) {
		await setRecurringSuspended(groupId, recurringId, suspended);
		projections = await replayGroup(groupId);
		syncInBackground();
	}

	async function handleDelete(recurringId: string) {
		confirmingDeleteId = null;
		await deleteRecurring(groupId, recurringId);
		projections = await replayGroup(groupId);
		syncInBackground();
		if (editingId === recurringId) closeForm();
	}
</script>

<svelte:head>
	<title>Dépenses récurrentes · Ardoise</title>
</svelte:head>

<main class="page">
	<h1>
		Dépenses récurrentes
		{#if !entitled}<PremiumBadge />{/if}
	</h1>
	<InfoHint label="À quoi sert une dépense récurrente">
		<p>Loyer, box internet, électricité : saisis une fois, générés automatiquement chaque mois.</p>
		<p>
			Un montant qui change tous les mois se marque « variable » : Ardoise vous demandera de le
			confirmer au lieu de l'inventer.
		</p>
	</InfoHint>

	{#if error && !formOpen}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	{#if templates.length > 0}
		<ul class="rows card templates">
			{#each templates as template (template.recurringId)}
				<li class:suspended={template.suspended}>
					{#if confirmingDeleteId === template.recurringId}
						<span class="confirm-text">Supprimer le modèle « {template.label} » ?</span>
						<button class="btn btn-danger btn-sm" onclick={() => handleDelete(template.recurringId)}>
							Supprimer
						</button>
						<button class="btn btn-ghost btn-sm" onclick={() => (confirmingDeleteId = null)}>
							Annuler
						</button>
					{:else}
						<span class="info">
							<span class="label">
								{template.label}
								{#if template.suspended}<span class="badge">suspendu</span>{/if}
							</span>
							<span class="meta">
								{template.amount !== null
									? formatMoney(template.amount, currency)
									: 'Montant variable'} · le {template.dayOfMonth} du mois · payé par
								{memberNameById.get(template.payerId) ?? '?'}
							</span>
						</span>
						<span class="actions">
							<button
								class="btn btn-ghost btn-sm"
								onclick={() => handleToggleSuspended(template.recurringId, !template.suspended)}
							>
								{template.suspended ? 'Reprendre' : 'Suspendre'}
							</button>
							<button class="btn btn-secondary btn-sm" onclick={() => startEdit(template.recurringId)}>
								Modifier
							</button>
							<button
								class="btn-icon"
								aria-label="Supprimer le modèle {template.label}"
								onclick={() => (confirmingDeleteId = template.recurringId)}
							>
								×
							</button>
						</span>
					{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="card empty">
			Aucune dépense récurrente pour l'instant. C'est le bon endroit pour le loyer, qui revient de
			toute façon tous les mois.
		</p>
	{/if}

	<button class="btn btn-accent btn-block create" onclick={startCreate}>
		+ Nouveau modèle
		{#if !entitled}<PremiumBadge compact />{/if}
	</button>

	<Modal
		open={formOpen}
		title={editingId ? 'Modifier le modèle' : 'Nouveau modèle'}
		onclose={closeForm}
	>
		<form id="recurring-form" class="form" onsubmit={handleSubmit}>
				<label class="field">
					Libellé
					<input type="text" bind:value={label} placeholder="Loyer" required />
				</label>

				<div class="field-row">
					<label class="field">
						Payé par
						<select bind:value={payerId}>
							{#each members as member (member.memberId)}
								<option value={member.memberId}>{member.name}</option>
							{/each}
						</select>
					</label>
					<label class="field">
						Jour du mois
						<input type="number" min="1" max="28" inputmode="numeric" bind:value={dayOfMonth} required />
					</label>
				</div>

				<label class="field field-check">
					<input type="checkbox" bind:checked={variableAmount} />
					<span>
						Montant variable
						<span class="check-hint">à confirmer chaque mois, jamais généré tout seul</span>
					</span>
				</label>

				{#if !variableAmount}
					<label class="field">
						Montant ({currency})
						<input type="text" inputmode="decimal" bind:value={amount} placeholder="0,00" class="tabular" />
					</label>
				{/if}

				<SplitModePicker {members} {currency} {amountCents} bind:formState />

				{#if proratedPreview}
					<section class="card prorata">
						<h3>Au prorata, pour {formatMonth(currentMonth)}</h3>
						<p class="prorata-hint">
							Quelqu'un n'a pas été là tout le mois : le montant reste dû en entier et se reporte sur
							les présents.
						</p>
						<ul>
							{#each proratedPreview as row (row.memberId)}
								<li>
									<span class="who">{memberNameById.get(row.memberId) ?? '?'}</span>
									<span class="days">{row.daysPresent} j / {row.daysInMonth}</span>
									<span class="tabular full">{formatMoney(row.fullMonthShare, currency)}</span>
									<span class="tabular final">{formatMoney(row.share, currency)}</span>
								</li>
							{/each}
						</ul>
					</section>
				{/if}

				{#if error}
					<p class="alert alert-error" role="alert">{error}</p>
				{/if}

		</form>

		{#snippet footer()}
			<button class="btn btn-accent" type="submit" form="recurring-form" disabled={saving}>
				{saving ? 'Enregistrement…' : editingId ? 'Enregistrer' : 'Créer le modèle'}
			</button>
			<button class="btn btn-ghost" type="button" onclick={closeForm} disabled={saving}>
				Annuler
			</button>
		{/snippet}
	</Modal>
</main>

<style>
	.templates .info {
		display: flex;
		flex-direction: column;
		flex: 1 1 10rem;
		min-width: 0;
	}

	.templates .label {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-weight: 600;
	}

	.templates .meta {
		color: var(--muted);
		font-size: 0.8rem;
	}

	.templates li.suspended .info {
		opacity: 0.65;
	}

	.templates .actions {
		display: flex;
		align-items: center;
		gap: 0.3rem;
	}

	.confirm-text {
		flex: 1 1 100%;
		font-size: 0.9rem;
		color: var(--ink-2);
	}

	.check-hint {
		display: block;
		color: var(--muted);
		font-size: 0.8rem;
	}

	.create {
		margin-top: 1rem;
	}




	.prorata {
		padding: 0.85rem 1rem 1rem;
	}

	.prorata h3 {
		margin: 0 0 0.3rem;
		font-size: 0.8rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--faint);
	}

	.prorata-hint {
		margin: 0 0 0.75rem;
		color: var(--muted);
		font-size: 0.82rem;
		line-height: 1.5;
	}

	.prorata ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.prorata li {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.4rem 0;
		font-size: 0.85rem;
	}

	.prorata li + li {
		border-top: 1px solid var(--line);
	}

	.prorata .who {
		flex: 1 1 5rem;
		min-width: 0;
	}

	/* Les jours comptés sont la justification du chiffre : ils restent visibles
	   à côté, pas cachés derrière une infobulle. */
	.prorata .days {
		flex: none;
		color: var(--muted);
		font-size: 0.78rem;
	}

	.prorata .full {
		flex: none;
		color: var(--muted);
		text-decoration: line-through;
	}

	.prorata .final {
		flex: none;
		font-weight: 600;
	}
</style>
