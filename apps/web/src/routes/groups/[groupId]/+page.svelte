<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import {
		computeBalances,
		computePendingRecurringConfirmations,
		money,
		sharesFromJSON,
		simplifyDebts,
		splitInputFromJSON,
		type Money,
		type SerializedProjections,
	} from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import { startAutoSync } from '$lib/auto-sync.js';
	import { createInvite, revokeInvite } from '$lib/api-client.js';
	import { addMember, removeMember, renameMember } from '$lib/commands/members.js';
	import { recordSettlement } from '$lib/commands/settlements.js';
	import { formatMoney } from '$lib/format.js';
	import { loadCachedProjections, loadDomainEventsForBalances, replayGroup } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup, SyncError } from '$lib/sync.js';
	import { captureError } from '$lib/sentry.js';

	const groupId = page.params.groupId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let balances = $state<Map<string, Money>>(new Map());
	let syncing = $state(false);
	let syncError = $state<string | null>(null);
	let inviteToken = $state<string | null>(null);
	let inviteLink = $state<string | null>(null);
	let creatingInvite = $state(false);
	let revokingInvite = $state(false);

	let settlementFrom = $state('');
	let settlementTo = $state('');
	let settlementAmount = $state('');
	let recordingSettlement = $state(false);

	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const groupName = $derived(projections?.groups[0]?.name ?? session?.groupName ?? '');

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
			shares: sharesFromJSON(e.shares),
		}));
		const today = new Date().toISOString().slice(0, 10);
		return computePendingRecurringConfirmations(recurringExpenses, expenses, today);
	});
	const activeMembers = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const memberNameById = $derived(new Map(activeMembers.map((m) => [m.memberId, m.name])));
	const suggestedTransfers = $derived(simplifyDebts(balances));

	async function refreshFromLocal() {
		balances = computeBalances(await loadDomainEventsForBalances(groupId));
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

		projections = await loadCachedProjections(groupId);
		balances = computeBalances(await loadDomainEventsForBalances(groupId));

		// Syncs now, then again on reconnect or when the tab regains focus
		// (Lot 3: "relance à la reconnexion").
		stopAutoSync = startAutoSync(performSync);
	});

	onDestroy(() => {
		stopAutoSync?.();
	});

	async function handleAddMember() {
		if (!session) return;
		const name = prompt('Nom du nouveau membre :');
		if (!name?.trim()) return;
		await addMember(groupId, name.trim());
		projections = await replayGroup(groupId);
		syncInBackground();
	}

	async function handleRenameMember(memberId: string, currentName: string) {
		if (!session) return;
		const name = prompt('Nouveau nom :', currentName);
		if (!name?.trim() || name.trim() === currentName) return;
		await renameMember(groupId, memberId, name.trim());
		projections = await replayGroup(groupId);
		syncInBackground();
	}

	async function handleRemoveMember(memberId: string, name: string) {
		if (!session || !confirm(`Retirer ${name} du groupe ?`)) return;
		await removeMember(groupId, memberId);
		balances = computeBalances(await loadDomainEventsForBalances(groupId));
		projections = await replayGroup(groupId);
		syncInBackground();
	}

	function prefillSettlement(fromMemberId: string, toMemberId: string, amount: number) {
		settlementFrom = fromMemberId;
		settlementTo = toMemberId;
		settlementAmount = (amount / 100).toFixed(2);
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
		} catch (err) {
			syncError = err instanceof Error ? err.message : "Impossible d'enregistrer le remboursement.";
		} finally {
			recordingSettlement = false;
		}
	}

	async function handleCreateInvite() {
		if (!session) return;
		creatingInvite = true;
		syncError = null;
		try {
			const { token } = await createInvite(groupId, session.deviceToken);
			inviteToken = token;
			inviteLink = `${location.origin}/join/${token}`;
		} catch (err) {
			syncError = err instanceof Error ? err.message : 'Impossible de créer le lien.';
		} finally {
			creatingInvite = false;
		}
	}

	async function copyInviteLink() {
		if (inviteLink) await navigator.clipboard.writeText(inviteLink);
	}

	async function handleRevokeInvite() {
		if (!session || !inviteToken) return;
		revokingInvite = true;
		syncError = null;
		try {
			await revokeInvite(groupId, session.deviceToken, inviteToken);
			inviteToken = null;
			inviteLink = null;
		} catch (err) {
			syncError = err instanceof Error ? err.message : 'Impossible de révoquer le lien.';
		} finally {
			revokingInvite = false;
		}
	}
</script>

<svelte:head>
	<title>{groupName || 'Groupe'} — Zéro</title>
</svelte:head>

<main>
	<a class="back" href="/">← Vos groupes</a>
	<h1>{groupName}</h1>

	{#if syncing}
		<p class="status">Synchronisation…</p>
	{:else if syncError}
		<p class="status error">{syncError}</p>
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

	<section>
		<div class="section-header">
			<h2>Membres et soldes</h2>
			<button class="link-button" onclick={handleAddMember}>+ Ajouter</button>
		</div>
		<ul class="members">
			{#each activeMembers as member (member.memberId)}
				{@const amount = balances.get(member.memberId) ?? 0}
				<li>
					<span class="name">{member.name}</span>
					<span class="balance" class:positive={amount > 0} class:negative={amount < 0}>
						{#if amount === 0}
							réglé
						{:else if amount > 0}
							doit recevoir {formatMoney(amount, currency)}
						{:else}
							doit {formatMoney(-amount, currency)}
						{/if}
					</span>
					<span class="member-actions">
						<button class="icon" onclick={() => handleRenameMember(member.memberId, member.name)} aria-label="Renommer">
							✎
						</button>
						<button class="icon" onclick={() => handleRemoveMember(member.memberId, member.name)} aria-label="Retirer">
							×
						</button>
					</span>
				</li>
			{/each}
		</ul>
	</section>

	<section>
		<h2>Remboursements</h2>

		{#if activeMembers.length < 2}
			<p class="empty">Invitez au moins un autre membre pour enregistrer un remboursement.</p>
		{:else}
			{#if suggestedTransfers.length > 0}
				<ul class="transfers">
					{#each suggestedTransfers as transfer (transfer.from + transfer.to)}
						<li>
							<span>
								{memberNameById.get(transfer.from) ?? '?'} → {memberNameById.get(transfer.to) ?? '?'} :
								{formatMoney(transfer.amount, currency)}
							</span>
							<button
								class="link-button"
								onclick={() => prefillSettlement(transfer.from, transfer.to, transfer.amount)}
							>
								Enregistrer
							</button>
						</li>
					{/each}
				</ul>
			{/if}

			<form class="settlement-form" onsubmit={handleRecordSettlement}>
				<select aria-label="Remboursement effectué par" bind:value={settlementFrom}>
					<option value="">De…</option>
					{#each activeMembers as member (member.memberId)}
						<option value={member.memberId}>{member.name}</option>
					{/each}
				</select>
				<select aria-label="Remboursement reçu par" bind:value={settlementTo}>
					<option value="">Vers…</option>
					{#each activeMembers as member (member.memberId)}
						<option value={member.memberId}>{member.name}</option>
					{/each}
				</select>
				<input
					type="text"
					inputmode="decimal"
					placeholder="Montant"
					aria-label="Montant du remboursement"
					bind:value={settlementAmount}
				/>
				<button type="submit" disabled={recordingSettlement}>
					{recordingSettlement ? 'Enregistrement…' : 'Enregistrer'}
				</button>
			</form>
		{/if}
	</section>

	<section>
		<div class="section-header">
			<h2>Dépenses</h2>
			<span class="header-links">
				<a class="link-button" href="/groups/{groupId}/profiles">Profils</a>
				<a class="link-button" href="/groups/{groupId}/recurring">Récurrentes</a>
				<a class="link-button" href="/groups/{groupId}/period">Période</a>
				<a class="link-button" href="/groups/{groupId}/pricing">Tarifs</a>
				<a class="link-button" href="/groups/{groupId}/settings">Paramètres</a>
				<a class="link-button" href="/groups/{groupId}/expenses">Tout voir</a>
			</span>
		</div>
		<ul class="expenses">
			{#each (projections?.expenses ?? []).slice(0, 5) as expense (expense.expenseId)}
				<li>
					<a href="/groups/{groupId}/expenses/{expense.expenseId}">
						<span class="label">{expense.label}</span>
						<span class="amount">{formatMoney(expense.amount, currency)}</span>
					</a>
				</li>
			{:else}
				<li class="empty">Aucune dépense pour l'instant — ajoutez-en une pour voir les soldes se calculer.</li>
			{/each}
		</ul>
		<a class="cta" href="/groups/{groupId}/expenses/new">+ Ajouter une dépense</a>
	</section>

	<section>
		<h2>Inviter</h2>
		{#if inviteLink}
			<p class="invite-link">{inviteLink}</p>
			<div class="invite-actions">
				<button onclick={copyInviteLink}>Copier le lien</button>
				<button class="secondary" onclick={handleRevokeInvite} disabled={revokingInvite}>
					{revokingInvite ? 'Révocation…' : 'Révoquer'}
				</button>
			</div>
		{:else}
			<button onclick={handleCreateInvite} disabled={creatingInvite}>
				{creatingInvite ? 'Génération…' : "Générer un lien d'invitation"}
			</button>
		{/if}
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

	.status {
		color: #666;
		font-size: 0.9rem;
	}

	.status.error {
		color: #b00020;
	}

	.banner {
		background: #fff8e1;
		border: 1px solid #f0c14b;
		border-radius: 0.5rem;
		padding: 0.75rem 1rem;
		margin-top: 1rem;
	}

	.banner p {
		margin: 0.3rem 0;
		font-size: 0.9rem;
	}

	.banner a {
		margin-left: 0.5rem;
		color: #111;
	}

	.transfers {
		list-style: none;
		padding: 0;
		margin: 0.5rem 0 1rem;
	}

	.transfers li {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0.4rem 0.75rem;
		padding: 0.4rem 0;
		font-size: 0.9rem;
	}

	.settlement-form {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.settlement-form select,
	.settlement-form input {
		padding: 0.5rem 0.6rem;
		border: 1px solid #ccc;
		border-radius: 0.4rem;
		font-size: 0.9rem;
	}

	.settlement-form input {
		width: 6rem;
	}

	section {
		margin-top: 2rem;
	}

	.members {
		list-style: none;
		padding: 0;
		margin: 1rem 0;
	}

	.members li {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 0.4rem 0.75rem;
		padding: 0.6rem 0;
		border-bottom: 1px solid #eee;
	}

	.name {
		flex: 1 1 auto;
		min-width: 0;
		word-break: break-word;
	}

	.balance {
		color: #666;
	}

	.balance.positive {
		color: #157a3d;
	}

	.balance.negative {
		color: #b00020;
	}

	.invite-link {
		padding: 0.6rem 0.8rem;
		background: #f3f3f3;
		border-radius: 0.4rem;
		word-break: break-all;
		font-size: 0.9rem;
	}

	.invite-actions {
		display: flex;
		gap: 0.5rem;
	}

	.section-header {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
	}

	.link-button {
		background: none;
		border: none;
		padding: 0;
		color: #666;
		text-decoration: none;
		font-size: 0.9rem;
		cursor: pointer;
	}

	.header-links {
		display: flex;
		gap: 1rem;
	}

	.member-actions {
		display: flex;
		gap: 0.35rem;
		margin-left: 0.75rem;
	}

	button.icon {
		width: 2.75rem;
		height: 2.75rem;
		padding: 0;
		background: none;
		border: 1px solid #ddd;
		border-radius: 50%;
		color: #666;
		font-size: 1rem;
		line-height: 1;
		cursor: pointer;
	}

	.expenses {
		list-style: none;
		padding: 0;
		margin: 1rem 0;
	}

	.expenses li.empty,
	p.empty {
		color: #666;
		font-size: 0.9rem;
	}

	.expenses a {
		display: flex;
		justify-content: space-between;
		padding: 0.5rem 0;
		border-bottom: 1px solid #eee;
		text-decoration: none;
		color: inherit;
	}

	.cta {
		display: inline-block;
		margin-top: 0.75rem;
		color: #111;
		font-size: 0.9rem;
		text-decoration: none;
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
		color: #b00020;
		border: 1px solid #b00020;
	}

	button:disabled {
		opacity: 0.6;
		cursor: default;
	}
</style>
