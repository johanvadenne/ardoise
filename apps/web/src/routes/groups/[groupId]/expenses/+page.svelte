<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import type { SerializedProjections } from '@zero/core';
	import { formatMoney } from '$lib/format.js';
	import { loadCachedProjections } from '$lib/replay.js';
	import { getSession } from '$lib/session.js';

	const groupId = page.params.groupId as string;

	let projections = $state<SerializedProjections | null>(null);
	let search = $state('');
	let memberFilter = $state('');
	let monthFilter = $state('');

	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const members = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const memberNameById = $derived(new Map(members.map((m) => [m.memberId, m.name])));

	const hasAnyExpenses = $derived((projections?.expenses ?? []).length > 0);
	const hasActiveFilters = $derived(search.trim() !== '' || memberFilter !== '' || monthFilter !== '');
	// L'écran le plus vu au tout début (aucune dépense du tout) mérite un
	// message différent d'une recherche qui ne trouve rien.
	const emptyStateIsFilterMiss = $derived(hasAnyExpenses && hasActiveFilters);
	const filteredExpenses = $derived(
		(projections?.expenses ?? [])
			.filter((e) => !search.trim() || e.label.toLowerCase().includes(search.trim().toLowerCase()))
			.filter((e) => !memberFilter || e.payerId === memberFilter || e.shares[memberFilter] !== undefined)
			.filter((e) => !monthFilter || e.date.startsWith(monthFilter))
			.sort((a, b) => (a.date < b.date ? 1 : -1)),
	);

	onMount(async () => {
		if (!getSession(groupId)) {
			await goto('/');
			return;
		}
		projections = await loadCachedProjections(groupId);
	});
</script>

<svelte:head>
	<title>Dépenses — Zéro</title>
</svelte:head>

<main>
	<a class="back" href="/groups/{groupId}">← Retour</a>
	<h1>Dépenses</h1>

	<div class="filters">
		<input type="text" placeholder="Rechercher…" aria-label="Rechercher une dépense" bind:value={search} />
		<select aria-label="Filtrer par membre" bind:value={memberFilter}>
			<option value="">Tous les membres</option>
			{#each members as member (member.memberId)}
				<option value={member.memberId}>{member.name}</option>
			{/each}
		</select>
		<input type="month" aria-label="Filtrer par mois" bind:value={monthFilter} />
	</div>

	<ul class="expenses">
		{#each filteredExpenses as expense (expense.expenseId)}
			<li>
				<a href="/groups/{groupId}/expenses/{expense.expenseId}">
					<div>
						<span class="label">{expense.label}</span>
						<span class="meta">
							{expense.date} · {memberNameById.get(expense.payerId) ?? '?'}
							{#if expense.category}· {expense.category}{/if}
						</span>
					</div>
					<span class="amount">{formatMoney(expense.amount, currency)}</span>
				</a>
			</li>
		{:else}
			<li class="empty">
				{#if emptyStateIsFilterMiss}
					Aucune dépense ne correspond à ces filtres.
				{:else}
					Aucune dépense pour l'instant. <a href="/groups/{groupId}/expenses/new">Ajoutez la première</a>.
				{/if}
			</li>
		{/each}
	</ul>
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

	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin: 1rem 0;
	}

	.filters input[type='text'] {
		flex: 1;
		min-width: 8rem;
	}

	.filters input,
	.filters select {
		padding: 0.5rem 0.6rem;
		border: 1px solid #ccc;
		border-radius: 0.4rem;
		font-size: 0.9rem;
	}

	.expenses {
		list-style: none;
		padding: 0;
		margin: 0;
	}

	.expenses li.empty {
		color: #666;
		font-size: 0.9rem;
		padding: 1rem 0;
	}

	.expenses a {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 0.75rem 0;
		border-bottom: 1px solid #eee;
		text-decoration: none;
		color: inherit;
	}

	.label {
		display: block;
	}

	.meta {
		display: block;
		color: #666;
		font-size: 0.8rem;
	}
</style>
