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
	import { EXPENSE_CATEGORIES } from '$lib/categories.js';
	import { categoryIdFrom, setGroupCategories } from '$lib/commands/categories.js';
	import { setMemberWeight } from '$lib/commands/members.js';
	import { loadProjections, replayGroup } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;
	const expenseId = page.params.expenseId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let expense = $state<ExpenseProjectionJSON | null>(null);
	let loaded = $state(false);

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
			payers: sharesFromJSON(expense.payers),
			...(expense.category ? { category: expense.category } : {}),
			// La provenance repart telle quelle, taux compris (V2, lot B2) :
			// corriger un libellé ne doit pas reconvertir la dépense au cours du
			// jour, ce qui ferait bouger un solde qu'on ne pensait pas toucher.
			...(expense.original ? { original: expense.original } : {}),
			split: { mode: 'fixed', amounts: sharesFromJSON(expense.shares) },
		};
	});

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}

		projections = await loadProjections(groupId);
		expense = projections?.expenses.find((e) => e.expenseId === expenseId) ?? null;
		loaded = true;
	});

	const locked = $derived(
		projections !== null && expense !== null && isDateLocked(projections, expense.date),
	);

	/**
	 * Règle **sa propre** part relative, sans quitter la saisie (V2, lot B1).
	 * Le rejeu met à jour les poids que le formulaire relit, donc les
	 * pourcentages se réajustent aussitôt.
	 */
	/** Crée une catégorie pour ce groupe, depuis le sélecteur (point 3). */
	async function handleCreateCategory(emoji: string, label: string) {
		const id = categoryIdFrom(label);
		if (!id) throw new Error('Ce nom ne donne pas d’identifiant utilisable.');
		const group = projections?.groups[0];
		const existing = group?.customCategories ?? [];
		if ([...existing, ...EXPENSE_CATEGORIES].some((c) => c.id === id)) {
			throw new Error('Une catégorie porte déjà ce nom.');
		}
		const created = { id, emoji, label };
		await setGroupCategories(groupId, [...existing, created], group?.disabledCategories ?? []);
		projections = await replayGroup(groupId);
		return created;
	}

	async function handleSetOwnWeight(weight: number) {
		if (!session) return;
		await setMemberWeight(groupId, session.memberId, weight);
		projections = await replayGroup(groupId);
	}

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
	<title>Modifier une dépense · Ardoise</title>
</svelte:head>

<main class="page">
	<h1>Modifier la dépense</h1>

	{#if locked}
		<p class="alert alert-error" role="alert">
			Cette dépense appartient à une période clôturée. Rouvrez la période pour la modifier.
		</p>
		<a class="btn btn-secondary" href="/groups/{groupId}/period">Aller à la période</a>
	{:else if initialValues}
		<ExpenseForm
			{members}
			group={projections?.groups[0] ?? null}
			meId={session?.memberId}
			onSetOwnWeight={handleSetOwnWeight}
			onCreateCategory={handleCreateCategory}
			{currency}
			{profiles}
			initial={initialValues}
			submitLabel="Enregistrer les modifications"
			submittingLabel="Enregistrement…"
			onSubmit={handleSubmit}
		/>
	{:else if loaded}
		<p class="empty">Cette dépense est introuvable : elle a peut-être été supprimée.</p>
		<a class="btn btn-secondary" href="/groups/{groupId}/expenses">Revenir aux dépenses</a>
	{/if}
</main>
