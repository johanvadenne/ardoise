<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { computeBalances, gateDetailedExport, gatePeriodClosure, type Money, type SerializedProjections } from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import { closePeriod, reopenPeriod } from '$lib/commands/periods.js';
	import { downloadTextFile, projectionsToCsv, projectionsToExportJson } from '$lib/export.js';
	import { formatMoney } from '$lib/format.js';
	import { loadCachedProjections, loadDomainEventsForBalances, replayGroup } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';
	import { getCachedSubscription } from '$lib/subscription.js';

	const groupId = page.params.groupId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let balances = $state<Map<string, Money>>(new Map());
	let selectedMonth = $state(new Date().toISOString().slice(0, 7));
	let working = $state(false);
	let error = $state<string | null>(null);

	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const activeMembers = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const memberNameById = $derived(new Map(activeMembers.map((m) => [m.memberId, m.name])));
	const periodExpenses = $derived(
		(projections?.expenses ?? []).filter((e) => e.date.startsWith(selectedMonth)),
	);
	const periodTotal = $derived(periodExpenses.reduce((sum, e) => sum + e.amount, 0));
	const periodInfo = $derived(projections?.periods.find((p) => p.periodId === selectedMonth));
	const isClosed = $derived(periodInfo?.closed ?? false);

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
		projections = await loadCachedProjections(groupId);
		balances = computeBalances(await loadDomainEventsForBalances(groupId));
	});

	async function handleClose() {
		const lock = gatePeriodClosure(await getCachedSubscription(groupId), new Date());
		if (lock.locked) {
			error = lock.reason ?? 'Fonction réservée aux groupes premium.';
			return;
		}

		const summary = `${periodExpenses.length} dépense(s), total ${formatMoney(periodTotal, currency)}.`;
		if (!confirm(`Clôturer la période ${selectedMonth} ?\n${summary}`)) return;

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
		if (!confirm('Rouvrir cette période ? Les dépenses redeviendront modifiables.')) return;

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
	<title>Période {selectedMonth} — Zéro</title>
</svelte:head>

<main>
	<a class="back no-print" href="/groups/{groupId}">← Retour</a>
	<h1>Période {selectedMonth}</h1>

	<label class="no-print month-picker">
		Mois
		<input type="month" bind:value={selectedMonth} />
	</label>

	{#if isClosed}
		<p class="status closed">Clôturée</p>
	{/if}

	<section>
		<h2>Récapitulatif</h2>
		<p>{periodExpenses.length} dépense(s) — total {formatMoney(periodTotal, currency)}</p>
		<ul class="expenses">
			{#each periodExpenses as expense (expense.expenseId)}
				<li>
					<span>{expense.label}</span>
					<span>{formatMoney(expense.amount, currency)}</span>
				</li>
			{:else}
				<li class="empty">Aucune dépense ce mois-ci.</li>
			{/each}
		</ul>
	</section>

	<section>
		<h2>Soldes actuels</h2>
		<ul class="balances">
			{#each activeMembers as member (member.memberId)}
				{@const amount = balances.get(member.memberId) ?? 0}
				<li>
					<span>{member.name}</span>
					<span>
						{#if amount === 0}réglé{:else if amount > 0}doit recevoir {formatMoney(amount, currency)}{:else}doit {formatMoney(-amount, currency)}{/if}
					</span>
				</li>
			{/each}
		</ul>
	</section>

	<section class="no-print">
		<h2>Actions</h2>
		{#if error}
			<p class="error">{error}</p>
		{/if}
		<div class="actions">
			{#if isClosed}
				<button class="secondary" onclick={handleReopen} disabled={working}>
					{working ? '…' : 'Rouvrir'}
				</button>
			{:else}
				<button onclick={handleClose} disabled={working}>
					{working ? 'Clôture…' : 'Clôturer ce mois'}
				</button>
			{/if}
			<button class="secondary" onclick={handleExportCsv}>Exporter en CSV</button>
			<button class="secondary" onclick={handleExportJson}>Exporter tout en JSON</button>
			<button class="secondary" onclick={handlePrintPdf}>Imprimer / PDF</button>
		</div>
	</section>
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

	.month-picker {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		font-size: 0.9rem;
		margin: 1rem 0;
		max-width: 10rem;
	}

	.month-picker input {
		padding: 0.5rem 0.6rem;
		border: 1px solid #ccc;
		border-radius: 0.4rem;
		font-size: 1rem;
	}

	.status.closed {
		display: inline-block;
		color: #b00020;
		border: 1px solid #b00020;
		border-radius: 1rem;
		padding: 0.15rem 0.6rem;
		font-size: 0.85rem;
	}

	section {
		margin-top: 2rem;
	}

	.expenses,
	.balances {
		list-style: none;
		padding: 0;
		margin: 0.5rem 0;
	}

	.expenses li,
	.balances li {
		display: flex;
		justify-content: space-between;
		padding: 0.4rem 0;
		border-bottom: 1px solid #eee;
	}

	.expenses li.empty {
		color: #666;
		font-size: 0.9rem;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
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

	button.secondary {
		background: transparent;
		color: #111;
		border: 1px solid #ccc;
	}

	button:disabled {
		opacity: 0.6;
		cursor: default;
	}

	@media print {
		.no-print {
			display: none !important;
		}
	}
</style>
