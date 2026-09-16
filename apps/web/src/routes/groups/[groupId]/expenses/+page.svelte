<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { formatMinorUnits, type SerializedProjections } from '@zero/core';
	import { EXPENSE_CATEGORIES, resolveCategory } from '$lib/categories.js';
	import { currencyName } from '$lib/currencies.js';
	import { describePayers, formatDateShort, formatMoney, formatMonth } from '$lib/format.js';
	import { loadProjections } from '$lib/replay.js';
	import { getSession } from '$lib/session.js';

	const groupId = page.params.groupId as string;

	let projections = $state<SerializedProjections | null>(null);
	let search = $state('');
	let memberFilter = $state('');
	let monthFilter = $state('');
	let categoryFilter = $state('');
	// Les deux filtres secondaires restent repliés par défaut : ils servent
	// rarement, et affichés en permanence ils repoussaient la première dépense
	// sous la ligne de flottaison sur un téléphone.
	let showFilters = $state(false);

	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const members = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const memberNameById = $derived(new Map(members.map((m) => [m.memberId, m.name])));

	const hasAnyExpenses = $derived((projections?.expenses ?? []).length > 0);

	/**
	 * Le filtre ne propose que les catégories réellement employées dans ce
	 * groupe : offrir les quatorze du catalogue mènerait à choisir « Voyage »
	 * pour obtenir une liste vide.
	 */
	const usedCategories = $derived.by(() => {
		const ids = new Set(
			(projections?.expenses ?? [])
				.map((e) => resolveCategory(e.category)?.id)
				.filter((id): id is string => !!id),
		);
		const known = EXPENSE_CATEGORIES.filter((c) => ids.has(c.id));
		// Les catégories libres héritées ne sont pas dans le catalogue : on les
		// ajoute derrière, sinon elles deviendraient infiltrables.
		const legacy = [...ids]
			.filter((id) => !EXPENSE_CATEGORIES.some((c) => c.id === id))
			.map((id) => resolveCategory(id)!);
		return [...known, ...legacy];
	});

	const activeFilterCount = $derived(
		(memberFilter ? 1 : 0) + (monthFilter ? 1 : 0) + (categoryFilter ? 1 : 0),
	);
	const hasActiveFilters = $derived(search.trim() !== '' || activeFilterCount > 0);
	// L'écran le plus vu au tout début (aucune dépense du tout) mérite un
	// message différent d'une recherche qui ne trouve rien.
	const emptyStateIsFilterMiss = $derived(hasAnyExpenses && hasActiveFilters);

	const filteredExpenses = $derived(
		(projections?.expenses ?? [])
			.filter((e) => !search.trim() || e.label.toLowerCase().includes(search.trim().toLowerCase()))
			.filter(
				(e) =>
					!memberFilter ||
					e.payers[memberFilter] !== undefined ||
					e.shares[memberFilter] !== undefined,
			)
			.filter((e) => !monthFilter || e.date.startsWith(monthFilter))
			.filter((e) => !categoryFilter || resolveCategory(e.category)?.id === categoryFilter)
			.sort((a, b) => (a.date < b.date ? 1 : -1)),
	);

	const filteredTotal = $derived(filteredExpenses.reduce((sum, e) => sum + e.amount, 0));

	/**
	 * Une liste plate de dépenses ne dit rien du rythme des mois. Les regrouper
	 * avec leur sous-total redonne l'information que l'utilisateur cherche
	 * vraiment quand il fait défiler : « on a dépensé combien en août ? ».
	 */
	const months = $derived.by(() => {
		const groups = new Map<string, { month: string; total: number; expenses: typeof filteredExpenses }>();
		for (const expense of filteredExpenses) {
			const month = expense.date.slice(0, 7);
			const bucket = groups.get(month) ?? { month, total: 0, expenses: [] };
			bucket.total += expense.amount;
			bucket.expenses.push(expense);
			groups.set(month, bucket);
		}
		return [...groups.values()];
	});

	/**
	 * La vue par devise (V2, lot B2), à côté du total consolidé déjà affiché
	 * au-dessus.
	 *
	 * Elle répond à une question que le total en euros ne peut pas trancher :
	 * « combien a-t-on dépensé en livres pendant le week-end ? ». Les sommes par
	 * devise ne s'additionnent évidemment pas entre elles — c'est bien pour ça
	 * qu'elles sont présentées séparément, et jamais comme un second total.
	 *
	 * Elle n'apparaît que s'il y a vraiment plusieurs devises : un groupe qui
	 * n'a jamais rien payé à l'étranger ne doit pas voir une ligne « EUR » qui
	 * répète le total.
	 */
	const byCurrency = $derived.by(() => {
		const totals = new Map<string, { currency: string; total: number; count: number }>();
		for (const expense of filteredExpenses) {
			const code = expense.original?.currency ?? currency;
			const amount = expense.original?.amount ?? expense.amount;
			const bucket = totals.get(code) ?? { currency: code, total: 0, count: 0 };
			bucket.total += amount;
			bucket.count += 1;
			totals.set(code, bucket);
		}
		return totals.size > 1 ? [...totals.values()] : [];
	});

	function clearFilters() {
		search = '';
		memberFilter = '';
		monthFilter = '';
		categoryFilter = '';
	}

	onMount(async () => {
		if (!getSession(groupId)) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
	});
</script>

<svelte:head>
	<title>Dépenses — Ardoise</title>
</svelte:head>

<main class="page">
	<div class="head">
		<h1>Dépenses</h1>
		<a class="btn btn-accent btn-sm" href="/groups/{groupId}/expenses/new">+ Ajouter</a>
	</div>

	{#if hasAnyExpenses}
		<p class="lede tabular">
			{filteredExpenses.length}
			{filteredExpenses.length > 1 ? 'dépenses' : 'dépense'} · {formatMoney(filteredTotal, currency)}
			{#if hasActiveFilters}<span class="filtered">après filtrage</span>{/if}
		</p>

		{#if byCurrency.length > 0}
			<section class="card currencies">
				<h2>Par devise de paiement</h2>
				<ul>
					{#each byCurrency as bucket (bucket.currency)}
						<li>
							<span class="code">{bucket.currency}</span>
							<span class="who">{currencyName(bucket.currency)}</span>
							<span class="sum tabular">
								{formatMinorUnits(bucket.total, bucket.currency)}
								{bucket.currency}
							</span>
						</li>
					{/each}
				</ul>
				<p class="hint">
					Ces sommes ne s'additionnent pas entre elles. Le total du groupe, lui, reste en
					{currency} : chaque dépense y a été convertie au taux de sa propre date.
				</p>
			</section>
		{/if}

		<div class="search-row">
			<input
				type="search"
				placeholder="Rechercher un libellé…"
				aria-label="Rechercher une dépense"
				bind:value={search}
			/>
			<button
				class="btn btn-secondary filters-toggle"
				aria-expanded={showFilters}
				onclick={() => (showFilters = !showFilters)}
			>
				Filtres
				{#if activeFilterCount > 0}<span class="count">{activeFilterCount}</span>{/if}
			</button>
		</div>

		{#if showFilters}
			<div class="filters card">
				<label class="field">
					Membre concerné
					<select bind:value={memberFilter}>
						<option value="">Tous les membres</option>
						{#each members as member (member.memberId)}
							<option value={member.memberId}>{member.name}</option>
						{/each}
					</select>
				</label>
				<label class="field">
					Mois
					<input type="month" bind:value={monthFilter} />
				</label>
				{#if usedCategories.length > 0}
					<label class="field">
						Catégorie
						<select bind:value={categoryFilter}>
							<option value="">Toutes les catégories</option>
							{#each usedCategories as category (category.id)}
								<option value={category.id}>{category.emoji} {category.label}</option>
							{/each}
						</select>
					</label>
				{/if}
				{#if hasActiveFilters}
					<button class="btn btn-ghost" onclick={clearFilters}>Tout effacer</button>
				{/if}
			</div>
		{/if}
	{/if}

	{#if months.length > 0}
		{#each months as group (group.month)}
			<div class="section-head">
				<h2>{formatMonth(group.month)}</h2>
				<span class="month-total tabular">{formatMoney(group.total, currency)}</span>
			</div>
			<ul class="rows card expenses">
				{#each group.expenses as expense (expense.expenseId)}
					{@const category = resolveCategory(expense.category)}
					<li>
						<a href="/groups/{groupId}/expenses/{expense.expenseId}">
							{#if category}
								<!-- `role="img"` + `aria-label` : l'émoji seul est muet au
								     lecteur d'écran, et « 🛒 » n'a pas de nom évident. -->
								<span class="emoji" role="img" aria-label={category.label}>{category.emoji}</span>
							{:else}
								<span class="emoji none" aria-hidden="true"></span>
							{/if}
							<span class="text">
								<span class="label">{expense.label}</span>
								<span class="meta">
									{formatDateShort(expense.date)} · {describePayers(expense.payers, memberNameById)}
									{#if expense.original}
										<!-- Ce qui a réellement été payé, à côté du converti : sans
										     ça, une liste de dépenses de voyage devient illisible,
										     parce qu'aucun des montants ne correspond aux tickets. -->
										· {formatMinorUnits(expense.original.amount, expense.original.currency)}
										{expense.original.currency}
									{/if}
								</span>
							</span>
							<span class="amount tabular">{formatMoney(expense.amount, currency)}</span>
						</a>
					</li>
				{/each}
			</ul>
		{/each}
	{:else}
		<div class="card empty-card">
			{#if emptyStateIsFilterMiss}
				<p class="empty">Aucune dépense ne correspond à ces filtres.</p>
				<button class="btn btn-secondary" onclick={clearFilters}>Effacer les filtres</button>
			{:else}
				<p class="empty">
					Aucune dépense pour l'instant. Ajoutez la première, et les soldes commenceront à se
					calculer.
				</p>
				<a class="btn btn-accent" href="/groups/{groupId}/expenses/new">Ajouter une dépense</a>
			{/if}
		</div>
	{/if}
</main>

<style>
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
	}

	.filtered {
		color: var(--faint);
	}

	.search-row {
		display: flex;
		gap: 0.5rem;
		margin-bottom: 0.5rem;
	}

	.search-row input {
		flex: 1;
		min-width: 0;
	}

	.filters-toggle {
		flex: none;
		gap: 0.4rem;
	}

	.count {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 1.25rem;
		height: 1.25rem;
		padding-inline: 0.3rem;
		border-radius: var(--r-full);
		background: var(--accent);
		color: var(--surface);
		font-size: 0.75rem;
	}

	.filters {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		padding: 1rem;
		margin-bottom: 0.5rem;
	}

	.month-total {
		font-size: 0.8rem;
		font-weight: 700;
		color: var(--faint);
	}

	.expenses > li {
		padding: 0;
	}

	.expenses a {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		width: 100%;
		min-height: 3.5rem;
		padding: 0.6rem 1rem;
		color: var(--ink);
		text-decoration: none;
	}

	.expenses a:hover {
		background: var(--surface-3);
	}

	/* Sinon la pastille, du même gris que la ligne survolée, se fondrait dedans. */
	.expenses a:hover .emoji:not(.none) {
		background: var(--surface);
	}

	/* Pastille de tête : c'est elle qu'on balaie du regard pour retrouver une
	   ligne dans une liste longue — bien avant de lire le libellé. */
	.emoji {
		display: flex;
		align-items: center;
		justify-content: center;
		flex: none;
		width: 2.25rem;
		height: 2.25rem;
		border-radius: var(--r-full);
		background: var(--surface-3);
		font-size: 1.1rem;
		line-height: 1;
	}

	/* Sans catégorie, la pastille s'efface mais garde sa place : les libellés
	   restent alignés d'une ligne à l'autre. */
	.emoji.none {
		background: transparent;
		border: 1px dashed var(--line);
	}

	.expenses .text {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-width: 0;
	}

	.expenses .label {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.expenses .meta {
		color: var(--muted);
		font-size: 0.8rem;
	}

	.expenses .amount {
		flex: none;
		font-weight: 600;
	}

	.currencies {
		padding: 0.85rem 1rem 1rem;
		margin-bottom: 1rem;
	}

	.currencies h2 {
		margin: 0 0 0.5rem;
		font-size: 0.8rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--faint);
	}

	.currencies ul {
		list-style: none;
		padding: 0;
		margin: 0;
	}

	.currencies li {
		display: flex;
		align-items: baseline;
		gap: 0.6rem;
		padding: 0.35rem 0;
		font-size: 0.9rem;
	}

	.currencies li + li {
		border-top: 1px solid var(--line);
	}

	.currencies .code {
		flex: none;
		font-weight: 700;
		color: var(--ink-2);
	}

	.currencies .who {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--muted);
	}

	.currencies .sum {
		flex: none;
		font-weight: 600;
	}

	.empty-card {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.5rem;
		padding: 0.5rem 1rem 1.25rem;
		margin-top: 1rem;
	}
</style>
