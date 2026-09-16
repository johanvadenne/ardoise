<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import {
		computeBalances,
		computeLoanBalances,
		computeLoans,
		computePendingRecurringConfirmations,
		mergeBalances,
		money,
		sharesFromJSON,
		simplifyDebts,
		splitInputFromJSON,
		type LoanProjection,
		type Money,
		type SerializedProjections,
	} from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import { startAutoSync } from '$lib/auto-sync.js';
	import { recordSettlement } from '$lib/commands/settlements.js';
	import Modal from '$lib/components/Modal.svelte';
	import SepaQr from '$lib/components/SepaQr.svelte';
	import { resolveCategory } from '$lib/categories.js';
	import { loadSharedIban } from '$lib/iban.js';
	import { formatMoney } from '$lib/format.js';
	import { loadProjections, loadDomainEventsForBalances, replayGroup } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup, SyncError } from '$lib/sync.js';
	import { captureError } from '$lib/sentry.js';

	const groupId = page.params.groupId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let balances = $state<Map<string, Money>>(new Map());
	let loans = $state<LoanProjection[]>([]);
	let syncing = $state(false);
	let syncError = $state<string | null>(null);

	let settlementFrom = $state('');
	let settlementTo = $state('');
	let settlementAmount = $state('');
	let recordingSettlement = $state(false);
	// Le formulaire manuel ne s'ouvre qu'à la demande : dans la très grande
	// majorité des cas, un remboursement suggéré suffit, en un bouton.
	let showSettlementForm = $state(false);

	// QR de virement : ouvert à la demande pour un seul bénéficiaire à la fois,
	// et l'IBAN n'est demandé qu'à ce moment-là — pas au chargement de l'écran.
	let qrFor = $state<string | null>(null);
	let qrIban = $state<string | null>(null);
	let qrLoading = $state(false);

	async function toggleQr(memberId: string) {
		if (qrFor === memberId) {
			qrFor = null;
			qrIban = null;
			return;
		}
		qrFor = memberId;
		qrIban = null;
		qrLoading = true;
		try {
			qrIban = session ? await loadSharedIban(groupId, memberId, session.deviceToken) : null;
		} finally {
			qrLoading = false;
		}
	}

	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');

	// "Notification ... avant clôture" (Lot 2): a variable-amount recurring
	// template whose day has passed with nothing confirming it yet.
	const pendingConfirmations = $derived.by(() => {
		if (!projections) return [];
		const recurringExpenses = projections.recurringExpenses.map((r) => ({
			...r,
			amount: r.amount === null ? null : money(r.amount),
			split: splitInputFromJSON(r.split),
		}));
		const expenses = projections.expenses.map((e) => ({
			...e,
			amount: money(e.amount),
			payers: sharesFromJSON(e.payers),
			shares: sharesFromJSON(e.shares),
		}));
		const today = new Date().toISOString().slice(0, 10);
		return computePendingRecurringConfirmations(recurringExpenses, expenses, today);
	});
	const activeMembers = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const memberNameById = $derived(new Map(activeMembers.map((m) => [m.memberId, m.name])));
	// Le réglage du groupe décide si les prêts sont fondus dans le solde affiché
	// (V1.2, lot C, règle 4). Désactivé par défaut : `balances` reste les seules
	// charges, et un dépannage personnel ne vient pas s'y glisser.
	const mergeLoans = $derived(projections?.groups[0]?.mergeLoansIntoBalance === true);
	const shownBalances = $derived(
		mergeLoans ? mergeBalances(balances, computeLoanBalances(loans)) : balances,
	);
	const suggestedTransfers = $derived(simplifyDebts(shownBalances));
	const recentExpenses = $derived((projections?.expenses ?? []).slice(0, 5));
	const expenseCount = $derived(projections?.expenses.length ?? 0);

	// Le solde de la personne qui regarde l'écran. C'est la seule chose qu'elle
	// vient vérifier : elle mérite d'être lisible d'un coup d'œil, pas noyée
	// dans une liste où toutes les lignes ont le même poids.
	const myBalance = $derived(session ? (shownBalances.get(session.memberId) ?? 0) : 0);

	/**
	 * Ce que j'ai sorti, ce que le groupe a dépensé, ce que je porte.
	 *
	 * Lus sur les dépenses et non sur les soldes, volontairement : un
	 * remboursement déjà effectué change le solde mais ne change ni ce qu'on a
	 * avancé, ni ce qu'on doit porter. Mélanger les deux donnerait des chiffres
	 * qui bougent sans qu'aucune dépense n'ait eu lieu.
	 */
	const expensesForStats = $derived(projections?.expenses ?? []);
	const groupTotal = $derived(expensesForStats.reduce((total, e) => total + e.amount, 0));
	const myAdvanced = $derived(
		session
			? expensesForStats.reduce((total, e) => total + (e.payers[session!.memberId] ?? 0), 0)
			: 0,
	);
	const myShare = $derived(
		session
			? expensesForStats.reduce((total, e) => total + (e.shares[session!.memberId] ?? 0), 0)
			: 0,
	);
	const others = $derived(activeMembers.filter((m) => m.memberId !== session?.memberId));

	async function refreshFromLocal() {
		const events = await loadDomainEventsForBalances(groupId);
		balances = computeBalances(events);
		loans = [...computeLoans(events).values()];
		projections = await replayGroup(groupId);
	}

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {
			// Offline is expected — the change is already visible locally.
		});
	}

	let stopAutoSync: (() => void) | null = null;

	async function performSync() {
		if (!session) return;
		syncing = true;
		try {
			const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
			await syncGroup(groupId, api);
			syncError = null;
			await refreshFromLocal();
		} catch (err) {
			syncError = err instanceof Error ? err.message : 'Synchronisation impossible — mode hors ligne.';
			// Expected rejections (period_locked, quota_exceeded) and plain
			// offline network failures aren't bugs — only a genuine server
			// error is worth reporting.
			if (err instanceof SyncError && (err.code === undefined || err.code === 'internal_error')) {
				captureError(err);
			}
		} finally {
			syncing = false;
		}
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}

		projections = await loadProjections(groupId);
		const events = await loadDomainEventsForBalances(groupId);
		balances = computeBalances(events);
		loans = [...computeLoans(events).values()];

		// Syncs now, then again on reconnect or when the tab regains focus
		// (Lot 3: "relance à la reconnexion").
		stopAutoSync = startAutoSync(performSync);
	});

	onDestroy(() => {
		stopAutoSync?.();
	});

	function prefillSettlement(fromMemberId: string, toMemberId: string, amount: number) {
		settlementFrom = fromMemberId;
		settlementTo = toMemberId;
		settlementAmount = (amount / 100).toFixed(2);
		showSettlementForm = true;
	}

	async function handleRecordSettlement(event: SubmitEvent) {
		event.preventDefault();
		syncError = null;
		const amountCents = Math.round((parseFloat(settlementAmount.replace(',', '.')) || 0) * 100);
		if (!settlementFrom || !settlementTo || settlementFrom === settlementTo || amountCents <= 0) {
			syncError = 'Choisissez deux membres différents et un montant valide.';
			return;
		}

		recordingSettlement = true;
		try {
			await recordSettlement(groupId, settlementFrom, settlementTo, amountCents);
			balances = computeBalances(await loadDomainEventsForBalances(groupId));
			projections = await replayGroup(groupId);
			syncInBackground();
			settlementFrom = '';
			settlementTo = '';
			settlementAmount = '';
			showSettlementForm = false;
		} catch (err) {
			syncError = err instanceof Error ? err.message : "Impossible d'enregistrer le remboursement.";
		} finally {
			recordingSettlement = false;
		}
	}
</script>

<svelte:head>
	<title>{session?.groupName || 'Groupe'} — Ardoise</title>
</svelte:head>

<main class="page">
	{#if syncError}
		<p class="alert alert-error" role="alert">{syncError}</p>
	{:else if syncing}
		<p class="status">Synchronisation…</p>
	{/if}

	{#if pendingConfirmations.length > 0}
		<div class="banner">
			{#each pendingConfirmations as pending (pending.recurringId)}
				<p>
					<strong>{pending.label}</strong> — montant variable à confirmer ce mois.
					<a href="/groups/{groupId}/expenses/new?fromRecurring={pending.recurringId}">Confirmer</a>
				</p>
			{/each}
		</div>
	{/if}

	<!-- Le chiffre qu'on vient chercher, seul, en grand, avant tout le reste. -->
	<section class="hero card">
		<!-- Trois chiffres au lieu d'un. « On vous doit 40 € » ne dit ni ce qu'on
		     a sorti, ni ce que le groupe a dépensé : on ne sait pas si 40 € est
		     beaucoup. Le solde reste le plus gros — c'est la question qu'on vient
		     poser — mais il est maintenant situé. -->
		<p class="hero-label">
			{#if myBalance === 0}
				Vous êtes à jour
			{:else if myBalance > 0}
				On vous doit
			{:else}
				Vous devez
			{/if}
		</p>
		<p
			class="hero-amount tabular"
			class:amount-positive={myBalance > 0}
			class:amount-negative={myBalance < 0}
			class:amount-settled={myBalance === 0}
		>
			{formatMoney(Math.abs(myBalance), currency)}
		</p>

		<dl class="hero-stats">
			<div>
				<dt>Vos dépenses</dt>
				<dd class="tabular">{formatMoney(myAdvanced, currency)}</dd>
			</div>
			<div>
				<dt>Total du groupe</dt>
				<dd class="tabular">{formatMoney(groupTotal, currency)}</dd>
			</div>
			<div>
				<dt>Votre part</dt>
				<dd class="tabular">{formatMoney(myShare, currency)}</dd>
			</div>
		</dl>

		<a class="btn btn-accent add-expense" href="/groups/{groupId}/expenses/new">
			+ Ajouter une dépense
		</a>
	</section>

	{#if others.length > 0}
		<section class="block">
			<div class="block-head">
				<h2>Soldes du groupe</h2>
				<a class="block-link" href="/groups/{groupId}/members">Gérer</a>
			</div>
			<ul class="balances card">
				{#each others as member (member.memberId)}
					{@const amount = shownBalances.get(member.memberId) ?? 0}
					<li>
						<span class="who">{member.name}</span>
						<span
							class="amount tabular"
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
		</section>
	{/if}

	<section class="block">
		<div class="block-head">
			<h2>Remboursements</h2>
			{#if activeMembers.length >= 2 && !showSettlementForm}
				<button class="block-link" onclick={() => (showSettlementForm = true)}>Saisir</button>
			{/if}
		</div>

		{#if activeMembers.length < 2}
			<p class="empty card">
				Invitez au moins un autre membre pour enregistrer un remboursement.
				<a href="/groups/{groupId}/members">Ajouter quelqu'un →</a>
			</p>
		{:else}
			{#if suggestedTransfers.length > 0}
				<ul class="transfers card">
					{#each suggestedTransfers as transfer (transfer.from + transfer.to)}
						<li>
							<span class="who">
								{memberNameById.get(transfer.from) ?? '?'} → {memberNameById.get(transfer.to) ?? '?'}
							</span>
							<span class="amount tabular">{formatMoney(transfer.amount, currency)}</span>
							<button
								class="btn btn-secondary small"
								onclick={() => prefillSettlement(transfer.from, transfer.to, transfer.amount)}
							>
								Enregistrer
							</button>
							{#if transfer.from === session?.memberId}
								<!-- Seul celui qui paie a besoin du QR : c'est lui qui scanne. -->
								<button class="btn btn-ghost small" onclick={() => toggleQr(transfer.to)}>
									{qrFor === transfer.to ? 'Masquer' : 'Virement'}
								</button>
							{/if}

							{#if qrFor === transfer.to}
								<div class="qr-slot">
									{#if qrIban}
										<SepaQr
											beneficiaryName={memberNameById.get(transfer.to) ?? ''}
											iban={qrIban}
											amount={transfer.amount}
											remittanceInfo={session?.groupName ?? ''}
										/>
									{:else if qrLoading}
										<p class="muted small-note">Recherche de l'IBAN…</p>
									{:else}
										<p class="muted small-note">
											{memberNameById.get(transfer.to) ?? 'Cette personne'} n'a pas partagé d'IBAN
											avec le groupe. Il ou elle peut le faire depuis « Votre IBAN », dans Plus.
										</p>
									{/if}
								</div>
							{/if}
						</li>
					{/each}
				</ul>
			{:else}
				<p class="empty card">Tout le monde est à jour. Rien à rembourser.</p>
			{/if}

		{/if}
	</section>

	<Modal
		open={showSettlementForm}
		title="Saisir un remboursement"
		onclose={() => (showSettlementForm = false)}
	>
		<form id="settlement-form" class="form" onsubmit={handleRecordSettlement}>
			<div class="field-row">
				<label class="field">
					De
					<select bind:value={settlementFrom}>
						<option value="">Choisir…</option>
						{#each activeMembers as member (member.memberId)}
							<option value={member.memberId}>{member.name}</option>
						{/each}
					</select>
				</label>
				<label class="field">
					Vers
					<select bind:value={settlementTo}>
						<option value="">Choisir…</option>
						{#each activeMembers as member (member.memberId)}
							<option value={member.memberId}>{member.name}</option>
						{/each}
					</select>
				</label>
			</div>
			<label class="field">
				Montant
				<span class="amount-field">
					<input
						type="text"
						inputmode="decimal"
						class="tabular"
						placeholder="0,00"
						bind:value={settlementAmount}
					/>
					<span class="suffix" aria-hidden="true">{currency}</span>
				</span>
			</label>
		</form>

		{#snippet footer()}
			<button
				class="btn btn-accent"
				type="submit"
				form="settlement-form"
				disabled={recordingSettlement}
			>
				{recordingSettlement ? 'Enregistrement…' : 'Enregistrer'}
			</button>
			<button class="btn btn-ghost" type="button" onclick={() => (showSettlementForm = false)}>
				Annuler
			</button>
		{/snippet}
	</Modal>

	<section class="block">
		<div class="block-head">
			<h2>Dernières dépenses</h2>
			{#if expenseCount > recentExpenses.length}
				<a class="block-link" href="/groups/{groupId}/expenses">Tout voir ({expenseCount})</a>
			{/if}
		</div>
		<ul class="expenses card">
			{#each recentExpenses as expense (expense.expenseId)}
				{@const category = resolveCategory(expense.category)}
				<li>
					<a href="/groups/{groupId}/expenses/{expense.expenseId}">
						{#if category}
							<span class="emoji" role="img" aria-label={category.label}>{category.emoji}</span>
						{:else}
							<span class="emoji none" aria-hidden="true"></span>
						{/if}
						<span class="label">{expense.label}</span>
						<span class="amount tabular">{formatMoney(expense.amount, currency)}</span>
					</a>
				</li>
			{:else}
				<li class="empty">
					Aucune dépense pour l'instant — ajoutez-en une pour voir les soldes se calculer.
				</li>
			{/each}
		</ul>
	</section>
</main>

<style>
	.status {
		color: var(--muted);
		font-size: 0.85rem;
		margin: 0 0 0.75rem;
	}

	.banner {
		background: var(--warn-bg);
		border: 1px solid var(--warn-line);
		border-radius: var(--r);
		padding: 0.75rem 1rem;
		margin-bottom: 1rem;
	}

	.banner p {
		margin: 0.3rem 0;
		font-size: 0.9rem;
	}

	.banner a {
		margin-left: 0.25rem;
		font-weight: 600;
	}

	/* ------------------------------------------------------------- Solde */

	.hero {
		text-align: center;
		padding: 1.75rem 1.25rem 1.25rem;
	}

	.hero-label {
		margin: 0 0 0.35rem;
		color: var(--muted);
		font-size: 0.85rem;
		font-weight: 600;
		letter-spacing: 0.02em;
	}

	.hero-amount {
		margin: 0;
		font-size: clamp(2.25rem, 12vw, 3rem);
		font-weight: 700;
		line-height: 1.05;
		letter-spacing: -0.03em;
	}

	.hero-stats {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 1.5rem;
		margin: 0.9rem 0 0;
		padding-top: 0.9rem;
		border-top: 1px solid var(--line);
	}

	.hero-stats div {
		flex: 1 1 7rem;
		min-width: 0;
	}

	.hero-stats dt {
		margin: 0;
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--faint);
	}

	.hero-stats dd {
		margin: 0.15rem 0 0;
		font-size: 1rem;
		font-weight: 600;
		color: var(--ink-2);
	}

	.amount-field {
		position: relative;
		display: block;
	}

	.amount-field input {
		padding-right: 3rem;
	}

	.suffix {
		position: absolute;
		right: 0.85rem;
		top: 50%;
		transform: translateY(-50%);
		color: var(--muted);
		font-size: 0.85rem;
		font-weight: 600;
		pointer-events: none;
	}

	.add-expense {
		width: 100%;
		margin-top: 1.25rem;
	}

	/* ------------------------------------------------------------ Blocs */

	.block {
		margin-top: 2rem;
	}

	.block-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 1rem;
		margin-bottom: 0.6rem;
		padding-inline: 0.15rem;
	}

	.block-head h2 {
		margin: 0;
		font-size: 0.8rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--faint);
	}

	.block-link {
		background: none;
		border: none;
		padding: 0;
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--accent-ink);
		text-decoration: none;
		cursor: pointer;
	}

	.block-link:hover {
		text-decoration: underline;
	}

	.balances,
	.transfers,
	.expenses {
		list-style: none;
		margin: 0;
		padding: 0;
		overflow: hidden;
	}

	.balances li,
	.transfers li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem 0.75rem;
		padding: 0.75rem 1rem;
	}

	.balances li + li,
	.transfers li + li,
	.expenses li + li {
		border-top: 1px solid var(--line);
	}

	.who {
		flex: 1 1 8rem;
		min-width: 0;
	}

	.balances .amount,
	.transfers .amount {
		font-size: 0.9rem;
		font-weight: 600;
	}

	.qr-slot {
		flex: 1 1 100%;
		padding-top: 0.85rem;
		margin-top: 0.4rem;
		border-top: 1px dashed var(--line);
	}

	.small-note {
		margin: 0;
		font-size: 0.85rem;
		line-height: 1.5;
	}

	.transfers .small {
		min-height: 2.25rem;
		padding: 0.3rem 0.75rem;
		font-size: 0.85rem;
	}

	.expenses a {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.6rem 1rem;
		min-height: 3.25rem;
		text-decoration: none;
		color: var(--ink);
	}

	.expenses a:hover {
		background: var(--surface-3);
	}

	/* Sinon la pastille, du même gris que la ligne survolée, se fondrait dedans. */
	.expenses a:hover .emoji:not(.none) {
		background: var(--surface);
	}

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

	.emoji.none {
		background: transparent;
		border: 1px dashed var(--line);
	}

	.expenses .label {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.expenses .amount {
		font-weight: 600;
		flex: none;
	}

	.empty {
		margin: 0;
		padding: 1rem;
		color: var(--muted);
		font-size: 0.9rem;
		line-height: 1.5;
	}

</style>
