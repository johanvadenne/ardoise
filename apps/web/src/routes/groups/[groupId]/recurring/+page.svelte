<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { gateRecurringExpenses, splitInputFromJSON, type SerializedProjections } from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import SplitModePicker from '$lib/components/SplitModePicker.svelte';
	import {
		createRecurring,
		deleteRecurring,
		setRecurringSuspended,
		updateRecurring,
	} from '$lib/commands/recurring.js';
	import { formatMoney } from '$lib/format.js';
	import { formStateToSplitInput, splitInputToFormState, type SplitFormState } from '$lib/split-form.js';
	import { loadCachedProjections, replayGroup } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';
	import { getCachedSubscription } from '$lib/subscription.js';

	const groupId = page.params.groupId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);

	const members = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const memberIds = $derived(members.map((m) => m.memberId));
	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const memberNameById = $derived(new Map(members.map((m) => [m.memberId, m.name])));

	let editingId = $state<string | null>(null);
	let label = $state('');
	let payerId = $state('');
	let variableAmount = $state(false);
	let amount = $state('');
	let dayOfMonth = $state('1');
	let formState = $state<SplitFormState>(splitInputToFormState(null, []));
	let saving = $state(false);
	let error = $state<string | null>(null);

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {
			// Offline is expected — the change is already visible locally.
		});
	}

	function startCreate() {
		editingId = null;
		label = '';
		payerId = members[0]?.memberId ?? '';
		variableAmount = false;
		amount = '';
		dayOfMonth = '1';
		formState = splitInputToFormState(null, memberIds);
		error = null;
	}

	function startEdit(recurringId: string) {
		const template = projections?.recurringExpenses.find((r) => r.recurringId === recurringId);
		if (!template) return;
		editingId = recurringId;
		label = template.label;
		payerId = template.payerId;
		variableAmount = template.amount === null;
		amount = template.amount !== null ? (template.amount / 100).toFixed(2) : '';
		dayOfMonth = String(template.dayOfMonth);
		formState = splitInputToFormState(splitInputFromJSON(template.split), memberIds);
		error = null;
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadCachedProjections(groupId);
		startCreate();
	});

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		error = null;

		const splitInput = formStateToSplitInput(formState, memberIds);
		const day = Math.round(parseFloat(dayOfMonth) || 0);
		const amountCents = variableAmount ? null : Math.round((parseFloat(amount.replace(',', '.')) || 0) * 100);

		if (!label.trim() || !payerId || !splitInput || day < 1 || day > 28) {
			error = 'Vérifiez le libellé, le payeur, le jour du mois (1-28) et la répartition.';
			return;
		}
		if (!variableAmount && (amountCents === null || amountCents <= 0)) {
			error = 'Montant invalide.';
			return;
		}

		// Seule la création est réservée aux groupes premium (section 8) — un
		// modèle déjà existant reste modifiable même si l'abonnement a expiré.
		if (!editingId) {
			const lock = gateRecurringExpenses(await getCachedSubscription(groupId), new Date());
			if (lock.locked) {
				error = lock.reason ?? 'Fonction réservée aux groupes premium.';
				return;
			}
		}

		saving = true;
		try {
			if (editingId) {
				await updateRecurring(groupId, editingId, {
					label: label.trim(),
					payerId,
					amountCents,
					dayOfMonth: day,
					split: splitInput,
					suspended: projections?.recurringExpenses.find((r) => r.recurringId === editingId)?.suspended ?? false,
				});
			} else {
				await createRecurring(groupId, {
					label: label.trim(),
					payerId,
					amountCents,
					dayOfMonth: day,
					split: splitInput,
				});
			}
			projections = await replayGroup(groupId);
			syncInBackground();
			startCreate();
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
		if (!confirm('Supprimer ce modèle de dépense récurrente ?')) return;
		await deleteRecurring(groupId, recurringId);
		projections = await replayGroup(groupId);
		syncInBackground();
		if (editingId === recurringId) startCreate();
	}
</script>

<svelte:head>
	<title>Dépenses récurrentes — Zéro</title>
</svelte:head>

<main>
	<a class="back" href="/groups/{groupId}">← Retour</a>
	<h1>Dépenses récurrentes</h1>

	<ul class="templates">
		{#each projections?.recurringExpenses ?? [] as template (template.recurringId)}
			<li>
				<div class="template-info">
					<span class="label">{template.label}</span>
					<span class="meta">
						{template.amount !== null ? formatMoney(template.amount, currency) : 'Montant variable'} · le {template.dayOfMonth} · payé par {memberNameById.get(template.payerId) ?? '?'}
						{#if template.suspended}· <span class="badge">suspendu</span>{/if}
					</span>
				</div>
				<div class="template-actions">
					<button class="link-button" onclick={() => startEdit(template.recurringId)}>Modifier</button>
					<button class="link-button" onclick={() => handleToggleSuspended(template.recurringId, !template.suspended)}>
						{template.suspended ? 'Reprendre' : 'Suspendre'}
					</button>
					<button class="link-button danger" onclick={() => handleDelete(template.recurringId)}>
						Supprimer
					</button>
				</div>
			</li>
		{:else}
			<li class="empty">
			Aucune dépense récurrente pour l'instant — utile pour un loyer ou un abonnement qui revient chaque mois.
		</li>
		{/each}
	</ul>

	<h2>{editingId ? 'Modifier le modèle' : 'Nouveau modèle'}</h2>
	<form onsubmit={handleSubmit}>
		<label>
			Libellé
			<input type="text" bind:value={label} placeholder="Loyer" required />
		</label>

		<div class="row">
			<label>
				Payé par
				<select bind:value={payerId}>
					{#each members as member (member.memberId)}
						<option value={member.memberId}>{member.name}</option>
					{/each}
				</select>
			</label>
			<label>
				Jour du mois
				<input type="number" min="1" max="28" bind:value={dayOfMonth} required />
			</label>
		</div>

		<label class="checkbox-label">
			<input type="checkbox" bind:checked={variableAmount} />
			Montant variable (confirmé chaque mois, pas généré automatiquement)
		</label>

		{#if !variableAmount}
			<label>
				Montant ({currency})
				<input type="text" inputmode="decimal" bind:value={amount} placeholder="0,00" />
			</label>
		{/if}

		<SplitModePicker {members} {currency} bind:formState />

		{#if error}
			<p class="error">{error}</p>
		{/if}

		<div class="form-actions">
			<button type="submit" disabled={saving}>
				{saving ? 'Enregistrement…' : editingId ? 'Enregistrer' : 'Créer'}
			</button>
			{#if editingId}
				<button type="button" class="secondary" onclick={startCreate}>Annuler</button>
			{/if}
		</div>
	</form>
</main>

<style>
	main {
		max-width: 32rem;
		margin: 0 auto;
		padding: 2rem 1.5rem;
		font-family: system-ui, sans-serif;
	}

	.back {
		color: #666;
		text-decoration: none;
		font-size: 0.9rem;
	}

	.templates {
		list-style: none;
		padding: 0;
		margin: 1rem 0 2rem;
	}

	.templates li {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 0.6rem 0;
		border-bottom: 1px solid #eee;
		gap: 1rem;
	}

	.templates li.empty {
		color: #666;
		font-size: 0.9rem;
	}

	.template-info {
		display: flex;
		flex-direction: column;
	}

	.meta {
		color: #666;
		font-size: 0.8rem;
	}

	.badge {
		color: #b00020;
	}

	.template-actions {
		display: flex;
		gap: 0.75rem;
		flex-shrink: 0;
	}

	.link-button {
		background: none;
		border: none;
		padding: 0;
		color: #666;
		font-size: 0.85rem;
		cursor: pointer;
	}

	.link-button.danger {
		color: #b00020;
	}

	form {
		display: flex;
		flex-direction: column;
		gap: 1rem;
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

	.checkbox-label {
		flex-direction: row;
		align-items: center;
		gap: 0.5rem;
	}

	input,
	select {
		padding: 0.5rem 0.6rem;
		border: 1px solid #ccc;
		border-radius: 0.4rem;
		font-size: 1rem;
	}

	.form-actions {
		display: flex;
		gap: 0.5rem;
	}

	.error {
		color: #b00020;
		font-size: 0.9rem;
	}

	button[type='submit'] {
		padding: 0.6rem 1.2rem;
		background: #111;
		color: #fff;
		border: none;
		border-radius: 0.5rem;
		font-size: 1rem;
		cursor: pointer;
	}

	button.secondary {
		padding: 0.6rem 1.2rem;
		background: transparent;
		border: 1px solid #ccc;
		border-radius: 0.5rem;
		font-size: 1rem;
		cursor: pointer;
	}

	button:disabled {
		opacity: 0.6;
		cursor: default;
	}
</style>
