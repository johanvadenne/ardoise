<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import {
		computeBalances,
		gateDetailedExport,
		gatePeriodClosure,
		type Money,
		type SerializedProjections,
	} from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import PremiumBadge from '$lib/components/PremiumBadge.svelte';
	import { resolveCategoryIn } from '$lib/categories.js';
	import CategoryDonut from '$lib/components/CategoryDonut.svelte';
	import { closePeriod, reopenPeriod } from '$lib/commands/periods.js';
	import { downloadTextFile, projectionsToCsv, projectionsToExportJson } from '$lib/export.js';
	import { formatDateShort, formatMoney, formatMonth, shiftMonth } from '$lib/format.js';
	import { loadProjections, loadDomainEventsForBalances, replayGroup } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';
	import { getCachedSubscription, isGroupEntitled } from '$lib/subscription.js';

	const groupId = page.params.groupId as string;
	const currentMonth = new Date().toISOString().slice(0, 7);

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let balances = $state<Map<string, Money>>(new Map());
	let selectedMonth = $state(currentMonth);
	let working = $state(false);
	let error = $state<string | null>(null);
	// Clôturer est l'action la plus lourde de conséquence de l'application :
	// elle verrouille un mois entier. Elle passe donc par un panneau de
	// confirmation qui récapitule ce qui va être figé, et non par un
	// `confirm()` natif dont le texte est illisible sur mobile.
	let confirmingClose = $state(false);
	let confirmingReopen = $state(false);
	let entitled = $state(true);

	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const activeMembers = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const memberNameById = $derived(new Map(activeMembers.map((m) => [m.memberId, m.name])));
	const periodExpenses = $derived(
		(projections?.expenses ?? [])
			.filter((e) => e.date.startsWith(selectedMonth))
			.sort((a, b) => (a.date < b.date ? 1 : -1)),
	);
	const periodTotal = $derived(periodExpenses.reduce((sum, e) => sum + e.amount, 0));

	/**
	 * « On a dépensé combien, et en quoi ? » — la deuxième moitié de la question
	 * n'avait aucune réponse dans l'application. Le total par catégorie la donne
	 * d'un coup d'œil, et c'est aussi ce qui rend le fait de catégoriser une
	 * dépense payant plutôt que décoratif.
	 */
	const byCategory = $derived.by(() => {
		const buckets = new Map<string, { emoji: string; label: string; total: number }>();
		for (const expense of periodExpenses) {
			const category = resolveCategoryIn(projections?.groups[0], expense.category);
			const key = category?.id ?? '';
			const bucket = buckets.get(key) ?? {
				emoji: category?.emoji ?? '',
				label: category?.label ?? 'Sans catégorie',
				total: 0,
			};
			bucket.total += expense.amount;
			buckets.set(key, bucket);
		}
		return [...buckets.values()].sort((a, b) => b.total - a.total);
	});

	// Une seule ligne à 100 % n'apprend rien : on n'affiche la répartition que
	// quand il y a réellement quelque chose à comparer.
	const showBreakdown = $derived(byCategory.length > 1 && periodTotal > 0);
	const periodInfo = $derived(projections?.periods.find((p) => p.periodId === selectedMonth));
	const isClosed = $derived(periodInfo?.closed ?? false);
	const isFuture = $derived(selectedMonth > currentMonth);

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {
			// Offline is expected — the change is already visible locally.
		});
	}

	async function refresh() {
		balances = computeBalances(await loadDomainEventsForBalances(groupId));
		projections = await replayGroup(groupId);
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
		balances = computeBalances(await loadDomainEventsForBalances(groupId));
		entitled = await isGroupEntitled(groupId);
	});

	function step(delta: number) {
		selectedMonth = shiftMonth(selectedMonth, delta);
		confirmingClose = false;
		confirmingReopen = false;
		error = null;
	}

	async function handleClose() {
		confirmingClose = false;
		const lock = gatePeriodClosure(await getCachedSubscription(groupId), new Date());
		if (lock.locked) {
			error = lock.reason ?? 'Fonction réservée aux groupes premium.';
			return;
		}

		working = true;
		error = null;
		try {
			await closePeriod(groupId, selectedMonth);
			await refresh();
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de clôturer la période.';
		} finally {
			working = false;
		}
	}

	async function handleReopen() {
		confirmingReopen = false;
		working = true;
		error = null;
		try {
			await reopenPeriod(groupId, selectedMonth);
			await refresh();
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de rouvrir la période.';
		} finally {
			working = false;
		}
	}

	// Seul l'export JSON intégral reste gratuit sans limite (section 2 : garantie
	// de portabilité des données) — CSV et PDF sont les « exports détaillés »
	// réservés aux groupes premium (section 8).
	async function withExportGate(action: () => void) {
		const lock = gateDetailedExport(await getCachedSubscription(groupId), new Date());
		if (lock.locked) {
			error = lock.reason ?? 'Fonction réservée aux groupes premium.';
			return;
		}
		action();
	}

	function handleExportCsv() {
		if (!projections) return;
		void withExportGate(() =>
			downloadTextFile(`zero-${selectedMonth}.csv`, projectionsToCsv(projections!, memberNameById), 'text/csv'),
		);
	}

	function handlePrintPdf() {
		void withExportGate(() => window.print());
	}

	function handleExportJson() {
		if (!projections) return;
		downloadTextFile(`zero-export.json`, projectionsToExportJson(projections), 'application/json');
	}
</script>

<svelte:head>
	<title>Période {selectedMonth} · Ardoise</title>
</svelte:head>

<main class="page">
	<!-- Un `input[type=month]` seul obligeait à ouvrir un sélecteur natif pour
	     regarder le mois d'avant. Deux flèches suffisent dans 90 % des cas ;
	     le champ natif reste là pour les sauts plus lointains. -->
	<nav class="stepper no-print" aria-label="Choix de la période">
		<button class="btn-icon" onclick={() => step(-1)} aria-label="Mois précédent">‹</button>
		<h1>{formatMonth(selectedMonth)}</h1>
		<button
			class="btn-icon"
			onclick={() => step(1)}
			aria-label="Mois suivant"
			disabled={isFuture}
		>
			›
		</button>
	</nav>

	<h1 class="print-only">Période {formatMonth(selectedMonth)}</h1>

	<div class="month-jump no-print">
		<label class="field">
			<span class="sr-only">Aller à un mois précis</span>
			<input type="month" bind:value={selectedMonth} max={currentMonth} />
		</label>
		{#if isClosed}
			<span class="badge badge-accent">Période clôturée</span>
		{:else}
			<span class="badge">En cours</span>
		{/if}
	</div>

	{#if error}
		<p class="alert alert-error no-print" role="alert">{error}</p>
	{/if}

	<section class="card totals">
		<p class="total-amount tabular">{formatMoney(periodTotal, currency)}</p>
		<p class="total-label">
			{periodExpenses.length}
			{periodExpenses.length > 1 ? 'dépenses' : 'dépense'} sur le mois
		</p>
	</section>

	{#if showBreakdown}
		<div class="section-head"><h2>Par catégorie</h2></div>
		<section class="card donut-card">
			<CategoryDonut slices={byCategory} format={(cents) => formatMoney(cents, currency)} />
		</section>
		<ul class="rows card breakdown">
			{#each byCategory as bucket (bucket.label)}
				{@const share = Math.round((bucket.total / periodTotal) * 100)}
				<li>
					<span class="cat">
						{#if bucket.emoji}
							<span class="cat-emoji" aria-hidden="true">{bucket.emoji}</span>
						{:else}
							<span class="cat-emoji none" aria-hidden="true"></span>
						{/if}
						{bucket.label}
					</span>
					<span class="cat-amount tabular">{formatMoney(bucket.total, currency)}</span>
					<span class="share tabular">{share} %</span>
					<!-- La barre double le pourcentage plutôt que de le remplacer :
					     elle se compare d'un regard, le chiffre reste exact. -->
					<span class="bar" aria-hidden="true">
						<span class="bar-fill" style="width: {share}%"></span>
					</span>
				</li>
			{/each}
		</ul>
	{/if}

	<div class="section-head"><h2>Détail</h2></div>
	<ul class="rows card">
		{#each periodExpenses as expense (expense.expenseId)}
			<li>
				<span class="day">{formatDateShort(expense.date)}</span>
				<span class="label">{expense.label}</span>
				<span class="tabular">{formatMoney(expense.amount, currency)}</span>
			</li>
		{:else}
			<li class="empty">Aucune dépense ce mois-ci.</li>
		{/each}
	</ul>

	<div class="section-head"><h2>Soldes actuels</h2></div>
	<ul class="rows card">
		{#each activeMembers as member (member.memberId)}
			{@const amount = balances.get(member.memberId) ?? 0}
			<li>
				<span class="label">{member.name}</span>
				<span
					class="tabular balance"
					class:amount-positive={amount > 0}
					class:amount-negative={amount < 0}
					class:amount-settled={amount === 0}
				>
					{#if amount === 0}
						réglé
					{:else if amount > 0}
						doit recevoir {formatMoney(amount, currency)}
					{:else}
						doit {formatMoney(-amount, currency)}
					{/if}
				</span>
			</li>
		{/each}
	</ul>

	<div class="section-head no-print">
		<h2>Clôture</h2>
		{#if !entitled}<PremiumBadge />{/if}
	</div>
	<div class="card closure no-print">
		{#if isClosed}
			<p class="explain">
				Ce mois est figé : ses dépenses ne sont plus modifiables et son solde a été reporté sur le
				mois suivant. C'est ce qui permet de repartir de zéro sans perdre l'historique.
			</p>
			{#if confirmingReopen}
				<p class="warn-text">
					Rouvrir rend ce mois modifiable à nouveau, pour tous les membres. À n'utiliser que pour
					corriger une erreur.
				</p>
				<div class="actions">
					<button class="btn btn-primary" onclick={handleReopen} disabled={working}>
						{working ? '…' : 'Rouvrir la période'}
					</button>
					<button class="btn btn-ghost" onclick={() => (confirmingReopen = false)}>Annuler</button>
				</div>
			{:else}
				<button class="btn btn-secondary" onclick={() => (confirmingReopen = true)} disabled={working}>
					Rouvrir cette période
				</button>
			{/if}
		{:else}
			<p class="explain">
				Clôturer fige les {periodExpenses.length}
				{periodExpenses.length > 1 ? 'dépenses' : 'dépense'} de ce mois et reporte les soldes sur le
				mois suivant. Rien n'est effacé : le mois reste consultable, et vous pouvez toujours le
				rouvrir.
			</p>
			{#if confirmingClose}
				<div class="recap">
					<p>
						<strong>{formatMonth(selectedMonth)}</strong> : {periodExpenses.length}
						{periodExpenses.length > 1 ? 'dépenses' : 'dépense'}, total
						{formatMoney(periodTotal, currency)}.
					</p>
				</div>
				<div class="actions">
					<button class="btn btn-accent" onclick={handleClose} disabled={working}>
						{working ? 'Clôture…' : 'Confirmer la clôture'}
					</button>
					<button class="btn btn-ghost" onclick={() => (confirmingClose = false)}>Annuler</button>
				</div>
			{:else}
				<button
					class="btn btn-accent"
					onclick={() => (confirmingClose = true)}
					disabled={working || isFuture}
				>
					Clôturer ce mois
				</button>
				{#if isFuture}
					<p class="hint">Un mois à venir ne peut pas être clôturé.</p>
				{/if}
			{/if}
		{/if}
	</div>

	<div class="section-head no-print"><h2>Exporter</h2></div>
	<div class="card exports no-print">
		<button class="btn btn-secondary" onclick={handleExportJson}>
			Tout exporter (JSON)
			<span class="free">gratuit, à vie</span>
		</button>
		<button class="btn btn-secondary" onclick={handleExportCsv}>
			Ce groupe en CSV
			{#if !entitled}<PremiumBadge compact />{/if}
		</button>
		<button class="btn btn-secondary" onclick={handlePrintPdf}>
			Imprimer ou PDF
			{#if !entitled}<PremiumBadge compact />{/if}
		</button>
	</div>
	<p class="hint no-print">
		L'export JSON contient l'intégralité de vos données et n'est jamais restreint : c'est la garantie
		que vous pouvez partir avec.
	</p>
</main>

<style>
	.stepper {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		margin-bottom: 0.75rem;
	}

	.stepper h1 {
		flex: 1;
		margin: 0;
		font-size: 1.35rem;
		text-align: center;
		/* « septembre 2026 » arrive en minuscules de `Intl`. */
		text-transform: capitalize;
	}

	.stepper .btn-icon {
		font-size: 1.5rem;
		border-color: var(--line);
		background: var(--surface);
	}

	.print-only {
		display: none;
	}

	.month-jump {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		margin-bottom: 1rem;
	}

	.month-jump .field {
		flex: 0 1 11rem;
	}

	.totals {
		padding: 1.25rem;
		text-align: center;
	}

	.total-amount {
		margin: 0;
		font-size: clamp(2rem, 10vw, 2.5rem);
		font-weight: 700;
		letter-spacing: -0.03em;
		line-height: 1.1;
	}

	.total-label {
		margin: 0.25rem 0 0;
		color: var(--muted);
		font-size: 0.9rem;
	}

	.breakdown .cat {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex: 1 1 8rem;
		min-width: 0;
		font-size: 0.95rem;
	}

	.cat-emoji {
		display: flex;
		align-items: center;
		justify-content: center;
		flex: none;
		width: 1.75rem;
		height: 1.75rem;
		border-radius: var(--r-full);
		background: var(--surface-3);
		font-size: 0.95rem;
		line-height: 1;
	}

	.cat-emoji.none {
		background: transparent;
		border: 1px dashed var(--line);
	}

	.cat-amount {
		font-weight: 600;
		font-size: 0.9rem;
	}

	.share {
		flex: none;
		width: 2.75rem;
		text-align: right;
		color: var(--muted);
		font-size: 0.8rem;
	}

	.bar {
		flex: 1 1 100%;
		height: 0.3rem;
		border-radius: var(--r-full);
		background: var(--surface-3);
		overflow: hidden;
	}

	.bar-fill {
		display: block;
		height: 100%;
		border-radius: var(--r-full);
		background: var(--accent);
	}

	.day {
		flex: none;
		width: 4.25rem;
		color: var(--muted);
		font-size: 0.8rem;
	}

	.label {
		flex: 1 1 8rem;
		min-width: 0;
	}

	.balance {
		font-size: 0.9rem;
		font-weight: 600;
	}

	.closure {
		padding: 1rem;
	}

	.explain {
		margin: 0 0 0.85rem;
		color: var(--ink-2);
		font-size: 0.9rem;
		line-height: 1.55;
	}

	.warn-text {
		margin: 0 0 0.85rem;
		padding: 0.6rem 0.75rem;
		background: var(--warn-bg);
		border: 1px solid var(--warn-line);
		border-radius: var(--r);
		color: var(--warn-ink);
		font-size: 0.85rem;
	}

	.recap {
		padding: 0.6rem 0.75rem;
		margin-bottom: 0.85rem;
		background: var(--surface-3);
		border-radius: var(--r);
	}

	.recap p {
		margin: 0;
		font-size: 0.9rem;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.exports {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 1rem;
	}

	.exports .btn {
		justify-content: space-between;
	}

	.free {
		color: var(--accent-ink);
		font-size: 0.75rem;
		font-weight: 600;
	}

	@media print {
		.no-print {
			display: none !important;
		}

		.print-only {
			display: block;
		}
	}
	.donut-card {
		padding: 1rem;
		margin-bottom: 1rem;
	}
</style>
