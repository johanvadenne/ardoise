<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { splitInputFromJSON } from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import ExpenseForm, {
		type ExpenseFormValues,
		type SplitProfileOption,
	} from '$lib/components/ExpenseForm.svelte';
	import { createExpense } from '$lib/commands/expenses.js';
	import { loadCachedProjections } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;
	// Present when arriving from a "confirm this month's variable recurring
	// expense" reminder — see the group page's pending-confirmations banner.
	const fromRecurringId = page.url.searchParams.get('fromRecurring');

	let session = $state<GroupSession | null>(null);
	let currency = $state('EUR');
	let members = $state<{ memberId: string; name: string }[]>([]);
	let profiles = $state<SplitProfileOption[]>([]);
	let defaultProfileId = $state<string | undefined>(undefined);
	let initialValues = $state<ExpenseFormValues | undefined>(undefined);
	let ready = $state(false);

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}

		const cached = await loadCachedProjections(groupId);
		currency = cached?.groups[0]?.currency ?? 'EUR';
		members = (cached?.members ?? []).filter((m) => !m.removed);
		profiles = (cached?.splitProfiles ?? []).map((p) => ({
			profileId: p.profileId,
			name: p.name,
			definition: splitInputFromJSON(p.definition),
		}));
		defaultProfileId = cached?.groups[0]?.defaultSplitProfileId;

		if (fromRecurringId) {
			const template = cached?.recurringExpenses.find((r) => r.recurringId === fromRecurringId);
			if (template) {
				initialValues = {
					label: template.label,
					date: new Date().toISOString().slice(0, 10),
					amountCents: 0,
					payerId: template.payerId,
					split: splitInputFromJSON(template.split),
				};
			}
		}

		ready = true;
	});

	async function handleSubmit(values: ExpenseFormValues) {
		await createExpense({
			groupId,
			...values,
			...(fromRecurringId ? { recurringId: fromRecurringId } : {}),
		});

		if (session) {
			const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
			syncGroup(groupId, api).catch(() => {
				// Offline is expected — the expense is already visible locally.
			});
		}

		await goto(`/groups/${groupId}`);
	}
</script>

<svelte:head>
	<title>Ajouter une dépense — Zéro</title>
</svelte:head>

<main>
	<a class="back" href="/groups/{groupId}">← Retour</a>
	<h1>{fromRecurringId ? 'Confirmer la dépense récurrente' : 'Ajouter une dépense'}</h1>
	{#if fromRecurringId}
		<p class="hint">Montant variable — indiquez le montant de ce mois.</p>
	{/if}

	{#if ready}
		<ExpenseForm
			{members}
			{currency}
			{profiles}
			{defaultProfileId}
			initial={initialValues}
			submitLabel="Ajouter"
			submittingLabel="Ajout…"
			onSubmit={handleSubmit}
		/>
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

	.hint {
		color: #666;
		font-size: 0.9rem;
	}
</style>
