<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { splitInputFromJSON, type MemberProjection } from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import ExpenseForm, {
		type ExpenseFormValues,
		type SplitProfileOption,
	} from '$lib/components/ExpenseForm.svelte';
	import { createExpense } from '$lib/commands/expenses.js';
	import { EXPENSE_CATEGORIES, type GroupCategoryConfig } from '$lib/categories.js';
	import { categoryIdFrom, setGroupCategories } from '$lib/commands/categories.js';
	import { setMemberWeight } from '$lib/commands/members.js';
	import { loadProjections, replayGroup } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;
	// Present when arriving from a "confirm this month's variable recurring
	// expense" reminder — see the group page's pending-confirmations banner.
	const fromRecurringId = page.url.searchParams.get('fromRecurring');

	let session = $state<GroupSession | null>(null);
	let currency = $state('EUR');
	let members = $state<MemberProjection[]>([]);
	/** La configuration de catégories du groupe (V2.1), pour le sélecteur. */
	let groupConfig = $state<GroupCategoryConfig | null>(null);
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

		const cached = await loadProjections(groupId);
		currency = cached?.groups[0]?.currency ?? 'EUR';
		groupConfig = cached?.groups[0] ?? null;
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
					// Un modèle récurrent n'a qu'un payeur : une seule avance, montant
					// à confirmer, donc zéro pour l'instant.
					payers: new Map([[template.payerId, 0]]),
					split: splitInputFromJSON(template.split),
				};
			}
		}

		ready = true;
	});

	/**
	 * Règle **sa propre** part relative, sans quitter la saisie (V2, lot B1).
	 *
	 * On ne peut régler que la sienne : c'est la règle du lot, et elle tient ici
	 * comme ailleurs. Le rejeu qui suit met à jour les poids que le formulaire
	 * relit, donc les pourcentages se réajustent tout de suite.
	 */
	/**
	 * Crée une catégorie pour ce groupe, depuis le sélecteur (point 3).
	 *
	 * La configuration est remplacée en entier, comme sur l'écran dédié : on
	 * ajoute la nouvelle à celles déjà en place, sans toucher aux masquées.
	 */
	async function handleCreateCategory(emoji: string, label: string) {
		const id = categoryIdFrom(label);
		if (!id) throw new Error('Ce nom ne donne pas d’identifiant utilisable.');
		const existing = groupConfig?.customCategories ?? [];
		if ([...existing, ...EXPENSE_CATEGORIES].some((c) => c.id === id)) {
			throw new Error('Une catégorie porte déjà ce nom.');
		}
		const created = { id, emoji, label };
		await setGroupCategories(groupId, [...existing, created], groupConfig?.disabledCategories ?? []);
		const refreshed = await replayGroup(groupId);
		groupConfig = refreshed.groups[0] ?? null;
		return created;
	}

	async function handleSetOwnWeight(weight: number) {
		if (!session) return;
		await setMemberWeight(groupId, session.memberId, weight);
		const refreshed = await replayGroup(groupId);
		members = (refreshed.members ?? []).filter((m) => !m.removed);
	}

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
	<title>Ajouter une dépense · Ardoise</title>
</svelte:head>

<main class="page">
	<h1>{fromRecurringId ? 'Confirmer la récurrente' : 'Ajouter une dépense'}</h1>
	{#if fromRecurringId}
		<p class="lede">
			Ce modèle a un montant variable : indiquez celui de ce mois-ci. Le reste est déjà prérempli.
		</p>
	{:else}
		<p class="lede">Un libellé et un montant suffisent : tout le reste a déjà une valeur.</p>
	{/if}

	{#if ready}
		<ExpenseForm
			{members}
			group={groupConfig}
			meId={session?.memberId}
			onSetOwnWeight={handleSetOwnWeight}
			onCreateCategory={handleCreateCategory}
			{currency}
			{profiles}
			{defaultProfileId}
			defaultPayerId={session?.memberId}
			initial={initialValues}
			submitLabel="Ajouter la dépense"
			submittingLabel="Ajout…"
			onSubmit={handleSubmit}
		/>
	{/if}
</main>
