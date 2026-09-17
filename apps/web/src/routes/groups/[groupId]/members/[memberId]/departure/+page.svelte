<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import {
		computeBalances,
		simplifyDebts,
		type MemberProjection,
		type Money,
		type SerializedProjections,
	} from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import { markMemberLeft } from '$lib/commands/members.js';
	import { recordSettlement } from '$lib/commands/settlements.js';
	import { advancedByMember, formatDate, formatMoney } from '$lib/format.js';
	import { loadProjections, loadDomainEventsForBalances, replayGroup } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;
	const memberId = page.params.memberId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let balances = $state<Map<string, Money>>(new Map());
	let loaded = $state(false);
	let working = $state(false);
	let error = $state<string | null>(null);
	let leaveDate = $state(new Date().toISOString().slice(0, 10));
	let confirmingLeave = $state(false);

	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const member = $derived<MemberProjection | undefined>(
		projections?.members.find((m) => m.memberId === memberId),
	);
	const memberNameById = $derived(
		new Map((projections?.members ?? []).map((m) => [m.memberId, m.name])),
	);
	const balance = $derived(balances.get(memberId) ?? 0);

	/**
	 * Uniquement les virements qui concernent le partant. C'est ce que veut dire
	 * « clôture partielle limitée au membre sortant, sans clôturer la période du
	 * groupe » : on solde une personne, pas un mois. Les autres continuent leur
	 * vie commune sans que rien ne soit figé pour eux.
	 */
	const settlements = $derived(
		simplifyDebts(balances).filter((t) => t.from === memberId || t.to === memberId),
	);

	/** Tout ce que le partant a payé, et tout ce qui lui a été imputé, depuis le début. */
	const history = $derived.by(() => {
		const expenses = projections?.expenses ?? [];
		let paid = 0;
		let owed = 0;
		let involved = 0;
		for (const expense of expenses) {
			// Ce que ce membre a avancé, y compris sur une dépense payée à plusieurs.
			paid += advancedByMember(expense.payers, memberId);
			const share = expense.shares[memberId];
			if (share !== undefined) {
				owed += share;
				involved += 1;
			}
		}
		return { paid, owed, involved, total: expenses.length };
	});

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {});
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
		loaded = true;
	});

	async function handleSettle(from: string, to: string, amount: number) {
		working = true;
		error = null;
		try {
			await recordSettlement(groupId, from, to, amount);
			await refresh();
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : "Impossible d'enregistrer ce remboursement.";
		} finally {
			working = false;
		}
	}

	async function handleLeave() {
		confirmingLeave = false;
		working = true;
		error = null;
		try {
			await markMemberLeft(groupId, memberId, leaveDate);
			await refresh();
			syncInBackground();
			await goto(`/groups/${groupId}/members`);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’enregistrer la sortie.';
		} finally {
			working = false;
		}
	}
</script>

<svelte:head>
	<title>Solde de tout compte : {member?.name ?? 'Membre'} · Ardoise</title>
</svelte:head>

<main class="page">
	{#if member}
		<h1 class="doc-title">Solde de tout compte</h1>
		<p class="lede">
			{member.name}
			{#if member.joinedOn}· dans le groupe depuis le {formatDate(member.joinedOn)}{/if}
		</p>

		{#if error}
			<p class="alert alert-error no-print" role="alert">{error}</p>
		{/if}

		<section class="card hero">
			<p class="hero-label">
				{#if balance === 0}
					Compte soldé
				{:else if balance > 0}
					Le groupe lui doit
				{:else}
					Il ou elle doit au groupe
				{/if}
			</p>
			<p
				class="hero-amount tabular"
				class:amount-positive={balance > 0}
				class:amount-negative={balance < 0}
				class:amount-settled={balance === 0}
			>
				{formatMoney(Math.abs(balance), currency)}
			</p>
		</section>

		<div class="section-head"><h2>Sur toute la durée</h2></div>
		<ul class="rows card">
			<li>
				<span class="label">Dépenses avancées</span>
				<span class="tabular">{formatMoney(history.paid, currency)}</span>
			</li>
			<li>
				<span class="label">Part qui lui revient</span>
				<span class="tabular">{formatMoney(history.owed, currency)}</span>
			</li>
			<li>
				<span class="label">Dépenses concernées</span>
				<span class="tabular">{history.involved} sur {history.total}</span>
			</li>
		</ul>

		{#if balance !== 0}
			<div class="section-head"><h2>Pour solder</h2></div>
			<ul class="rows card">
				{#each settlements as transfer (transfer.from + transfer.to)}
					<li>
						<span class="label">
							{memberNameById.get(transfer.from) ?? '?'} → {memberNameById.get(transfer.to) ?? '?'}
						</span>
						<span class="tabular amount">{formatMoney(transfer.amount, currency)}</span>
						<button
							class="btn btn-secondary btn-sm no-print"
							onclick={() => handleSettle(transfer.from, transfer.to, transfer.amount)}
							disabled={working}
						>
							Enregistrer
						</button>
					</li>
				{:else}
					<li class="empty">Aucun virement à faire pour ce membre.</li>
				{/each}
			</ul>
			<p class="hint">
				Enregistrer ces remboursements met son solde à zéro sans rien clôturer pour les autres : le
				mois du groupe reste ouvert.
			</p>
		{/if}

		<div class="section-head no-print"><h2>Sortie du groupe</h2></div>
		<div class="card leave no-print">
			{#if member.removed}
				<p class="explain">
					Sortie déjà enregistrée{member.leftOn ? ` au ${formatDate(member.leftOn)}` : ''}. Le membre
					reste visible dans l'historique des périodes où il était là.
				</p>
			{:else if confirmingLeave}
				{#if balance !== 0}
					<p class="alert alert-warn">
						Son solde n'est pas à zéro. Il le restera après la sortie : rien n'est soldé
						automatiquement. Vous pouvez sortir quand même et régler plus tard.
					</p>
				{/if}
				<div class="leave-actions">
					<button class="btn btn-accent" onclick={handleLeave} disabled={working}>
						{working ? 'Enregistrement…' : 'Confirmer la sortie'}
					</button>
					<button class="btn btn-ghost" onclick={() => (confirmingLeave = false)}>Annuler</button>
				</div>
			{:else}
				<p class="explain">
					La sortie ne supprime personne : {member.name} reste dans l'historique, avec son solde s'il
					en reste un. Les dépenses postérieures à cette date ne lui seront plus réparties.
				</p>
				<label class="field leave-date">
					Dernier jour de présence
					<input type="date" bind:value={leaveDate} />
				</label>
				<button class="btn btn-danger" onclick={() => (confirmingLeave = true)} disabled={working}>
					Enregistrer la sortie
				</button>
			{/if}
		</div>

		<button class="btn btn-secondary btn-block print no-print" onclick={() => window.print()}>
			Imprimer ce document ou l'enregistrer en PDF
		</button>
	{:else if loaded}
		<h1>Membre introuvable</h1>
		<a class="btn btn-secondary" href="/groups/{groupId}/members">Revenir aux membres</a>
	{/if}
</main>

<style>
	.doc-title {
		font-size: 1.5rem;
	}

	.hero {
		padding: 1.5rem 1.25rem;
		text-align: center;
	}

	.hero-label {
		margin: 0 0 0.35rem;
		color: var(--muted);
		font-size: 0.85rem;
		font-weight: 600;
	}

	.hero-amount {
		margin: 0;
		font-size: clamp(2rem, 11vw, 2.75rem);
		font-weight: 700;
		letter-spacing: -0.03em;
		line-height: 1.05;
	}

	.label {
		flex: 1 1 8rem;
		min-width: 0;
	}

	.amount {
		font-weight: 600;
	}

	.leave {
		padding: 1rem;
	}

	.explain {
		margin: 0 0 0.85rem;
		color: var(--ink-2);
		font-size: 0.9rem;
		line-height: 1.55;
	}

	.leave-date {
		max-width: 12rem;
		margin-bottom: 0.85rem;
	}

	.leave-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.print {
		margin-top: 2rem;
	}

	@media print {
		.no-print {
			display: none !important;
		}
	}
</style>
