<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import {
		sharesFromJSON,
		splitInputFromJSON,
		type ExpenseProjectionJSON,
		type SerializedProjections,
	} from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import ExpenseForm, {
		type ExpenseFormValues,
		type SplitProfileOption,
	} from '$lib/components/ExpenseForm.svelte';
	import { updateExpense } from '$lib/commands/expenses.js';
	import { isDateLocked } from '$lib/period-lock.js';
	import { loadCachedProjections } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;
	const expenseId = page.params.expenseId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let expense = $state<ExpenseProjectionJSON | null>(null);

	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const members = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const profiles = $derived.by((): SplitProfileOption[] =>
		(projections?.splitProfiles ?? []).map((p) => ({
			profileId: p.profileId,
			name: p.name,
			definition: splitInputFromJSON(p.definition),
		})),
	);

	// Only the final ventilation is ever stored (section 6.2 of the product
	// doc) — never the split mode that produced it. Editing starts from
	// exactly those amounts as a "fixed" split; switching mode recomputes.
	const initialValues = $derived.by((): ExpenseFormValues | undefined => {
		if (!expense) return undefined;
		return {
			label: expense.label,
			date: expense.date,
			amountCents: expense.amount,
			payerId: expense.payerId,
			...(expense.category ? { category: expense.category } : {}),
			split: { mode: 'fixed', amounts: sharesFromJSON(expense.shares) },
		};
	});

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}

		projections = await loadCachedProjections(groupId);
		expense = projections?.expenses.find((e) => e.expenseId === expenseId) ?? null;
	});

	const locked = $derived(
		projections !== null && expense !== null && isDateLocked(projections, expense.date),
	);

	async function handleSubmit(values: ExpenseFormValues) {
		// Checked against the expense's *original* date, matching what the
		// server actually locks on (the creation event's seq) — not the new
		// date the user may have just typed into the form.
		if (expense && projections && isDateLocked(projections, expense.date)) {
			throw new Error('Cette période est clôturée. Rouvrez-la pour modifier cette dépense.');
		}
		await updateExpense({ groupId, expenseId, ...values });

		if (session) {
			const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
			syncGroup(groupId, api).catch(() => {
				// Offline is expected — the change is already visible locally.
			});
		}

		await goto(`/groups/${groupId}/expenses/${expenseId}`);
	}
</script>

<svelte:head>
	<title>Modifier une dépense — Zéro</title>
</svelte:head>

<main>
	<a class="back" href="/groups/{groupId}/expenses/{expenseId}">← Retour</a>
	<h1>Modifier la dépense</h1>

	{#if locked}
		<p class="status closed">
			Cette dépense appartient à une période clôturée. Rouvrez la période pour la modifier.
		</p>
	{:else if initialValues}
		<ExpenseForm
			{members}
			{currency}
			{profiles}
			initial={initialValues}
			submitLabel="Enregistrer"
			submittingLabel="Enregistrement…"
			onSubmit={handleSubmit}
		/>
	{:else if expense === null}
		<p>Dépense introuvable.</p>
	{/if}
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

	.status.closed {
		color: #b00020;
		font-size: 0.9rem;
	}
</style>
