<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import {
		computeLoanBalances,
		computeLoans,
		gateLoans,
		isLoanActive,
		remainingOn,
		type LoanProjection,
		type SerializedProjections,
	} from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import InfoHint from '$lib/components/InfoHint.svelte';
	import PremiumBadge from '$lib/components/PremiumBadge.svelte';
	import {
		cancelLoan,
		createLoan,
		repayLoan,
		setMergeLoansIntoBalance,
	} from '$lib/commands/loans.js';
	import { formatDate, formatMoney } from '$lib/format.js';
	import Modal from '$lib/components/Modal.svelte';
	import { loadProjections, loadDomainEventsForBalances, replayGroup } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { ensureEntitled } from '$lib/gate.js';
	import { getCachedSubscription, isGroupEntitled } from '$lib/subscription.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;
	const today = new Date().toISOString().slice(0, 10);

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let loans = $state<LoanProjection[]>([]);
	let entitled = $state(true);
	let error = $state<string | null>(null);
	let saving = $state(false);

	let formOpen = $state(false);
	let lenderId = $state('');
	let borrowerId = $state('');
	let amount = $state('');
	let date = $state(today);
	let note = $state('');
	let dueDate = $state('');

	let repayingId = $state<string | null>(null);
	let repayAmount = $state('');
	let confirmingCancelId = $state<string | null>(null);

	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const merged = $derived(projections?.groups[0]?.mergeLoansIntoBalance === true);
	const members = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const allMembers = $derived(projections?.members ?? []);
	const nameById = $derived(new Map(allMembers.map((m) => [m.memberId, m.name])));

	const activeLoans = $derived(loans.filter(isLoanActive));
	const settledLoans = $derived(loans.filter((l) => !isLoanActive(l)));
	const loanBalances = $derived(computeLoanBalances(loans));
	const myLoanBalance = $derived(session ? (loanBalances.get(session.memberId) ?? 0) : 0);

	function cents(value: string): number {
		return Math.round((parseFloat(value.replace(',', '.')) || 0) * 100);
	}

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {});
	}

	async function refresh() {
		projections = await replayGroup(groupId);
		loans = [...computeLoans(await loadDomainEventsForBalances(groupId)).values()];
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
		loans = [...computeLoans(await loadDomainEventsForBalances(groupId)).values()];
		entitled = await isGroupEntitled(groupId);
		lenderId = session.memberId;
		borrowerId = (projections?.members ?? []).find((m) => m.memberId !== session!.memberId)?.memberId ?? '';
	});

	async function handleCreate(event: SubmitEvent) {
		event.preventDefault();
		error = null;

		const amountCents = cents(amount);
		if (!lenderId || !borrowerId || lenderId === borrowerId || amountCents <= 0) {
			error = 'Choisissez deux personnes différentes et un montant valide.';
			return;
		}

		// Même raisonnement que partout ailleurs : on vérifie avant l'écriture
		// locale, pour ne pas laisser un rejet serveur survenir en silence en
		// arrière-plan.
		const lock = gateLoans(await getCachedSubscription(groupId), activeLoans.length, new Date());
		if (!(await ensureEntitled(groupId, lock))) return;

		saving = true;
		try {
			await createLoan(groupId, {
				lenderId,
				borrowerId,
				amountCents,
				date,
				...(note.trim() ? { note } : {}),
				...(dueDate ? { dueDate } : {}),
			});
			await refresh();
			syncInBackground();
			amount = '';
			note = '';
			dueDate = '';
			formOpen = false;
		} catch (err) {
			error = err instanceof Error ? err.message : "Impossible d'enregistrer ce prêt.";
		} finally {
			saving = false;
		}
	}

	async function handleRepay(loan: LoanProjection) {
		const amountCents = cents(repayAmount);
		if (amountCents <= 0) {
			error = 'Montant de remboursement invalide.';
			return;
		}
		saving = true;
		error = null;
		try {
			await repayLoan(groupId, loan.loanId, amountCents, today);
			await refresh();
			syncInBackground();
			repayingId = null;
		} catch (err) {
			error = err instanceof Error ? err.message : "Impossible d'enregistrer ce remboursement.";
		} finally {
			saving = false;
		}
	}

	async function handleCancel(loanId: string) {
		confirmingCancelId = null;
		saving = true;
		error = null;
		try {
			await cancelLoan(groupId, loanId);
			await refresh();
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : "Impossible d'annuler ce prêt.";
		} finally {
			saving = false;
		}
	}

	async function toggleMerge() {
		error = null;
		try {
			await setMergeLoansIntoBalance(groupId, !merged);
			await refresh();
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’enregistrer ce réglage.';
		}
	}

	function openRepay(loan: LoanProjection) {
		repayingId = loan.loanId;
		repayAmount = (remainingOn(loan) / 100).toFixed(2);
		confirmingCancelId = null;
		error = null;
	}
</script>

<svelte:head>
	<title>Prêts · Ardoise</title>
</svelte:head>

<main class="page">
	<h1>
		Prêts entre membres
		{#if !entitled && activeLoans.length >= 3}<PremiumBadge />{/if}
	</h1>
	<p class="lede">« Je te dépanne, tu me rends quand tu peux. »</p>
	<InfoHint label="Pourquoi un prêt est à part">
		<p>
			Un prêt n'est pas une dépense partagée : il <strong>n'entre jamais</strong> dans les totaux du
			groupe.
		</p>
	</InfoHint>

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	{#if loans.length > 0}
		<section class="card hero">
			<p class="hero-label">
				{#if myLoanBalance === 0}
					Vous êtes quitte
				{:else if myLoanBalance > 0}
					On vous doit, hors charges
				{:else}
					Vous devez, hors charges
				{/if}
			</p>
			<p
				class="hero-amount tabular"
				class:amount-positive={myLoanBalance > 0}
				class:amount-negative={myLoanBalance < 0}
				class:amount-settled={myLoanBalance === 0}
			>
				{formatMoney(Math.abs(myLoanBalance), currency)}
			</p>
		</section>
	{/if}

	{#if activeLoans.length > 0}
		<div class="section-head"><h2>En cours</h2></div>
		<ul class="rows card loans">
			{#each activeLoans as loan (loan.loanId)}
				{@const left = remainingOn(loan)}
				<li class:overdue={loan.dueDate !== null && loan.dueDate < today}>
					<span class="who">
						<span class="names">
							{nameById.get(loan.lenderId) ?? '?'} → {nameById.get(loan.borrowerId) ?? '?'}
						</span>
						<span class="meta">
							prêté le {formatDate(loan.date)}
							{#if loan.repaidAmount > 0}
								· {formatMoney(loan.repaidAmount, currency)} déjà rendus
							{/if}
							{#if loan.dueDate}
								· échéance {formatDate(loan.dueDate)}
							{/if}
						</span>
						{#if loan.note}<span class="note">{loan.note}</span>{/if}
					</span>
					<span class="tabular left">{formatMoney(left, currency)}</span>

					{#if repayingId === loan.loanId}
						<div class="repay">
							<label class="field">
								Montant rendu ({currency})
								<input type="text" inputmode="decimal" bind:value={repayAmount} class="tabular" />
							</label>
							<div class="repay-actions">
								<button class="btn btn-accent btn-sm" onclick={() => handleRepay(loan)} disabled={saving}>
									{saving ? 'Enregistrement…' : 'Enregistrer'}
								</button>
								<button class="btn btn-ghost btn-sm" onclick={() => (repayingId = null)}>Annuler</button>
							</div>
						</div>
					{:else if confirmingCancelId === loan.loanId}
						<div class="repay">
							<p class="confirm-text">
								Annuler ce prêt ? Il restera visible mais ne comptera plus dans aucun solde.
							</p>
							<div class="repay-actions">
								<button class="btn btn-danger btn-sm" onclick={() => handleCancel(loan.loanId)}>
									Annuler le prêt
								</button>
								<button class="btn btn-ghost btn-sm" onclick={() => (confirmingCancelId = null)}>
									Revenir
								</button>
							</div>
						</div>
					{:else}
						<span class="actions">
							<button class="btn btn-secondary btn-sm" onclick={() => openRepay(loan)}>
								Rembourser
							</button>
							<button
								class="btn-icon"
								aria-label="Annuler ce prêt"
								onclick={() => (confirmingCancelId = loan.loanId)}
							>
								×
							</button>
						</span>
					{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="card empty">
			Aucun prêt en cours. Utile dès qu'un dépannage entre deux personnes n'a rien à faire dans les
			comptes communs.
		</p>
	{/if}

	<button class="btn btn-accent btn-block create" onclick={() => (formOpen = true)}>
		+ Enregistrer un prêt
		{#if !entitled && activeLoans.length >= 3}<PremiumBadge compact />{/if}
	</button>

	<Modal open={formOpen} title="Nouveau prêt" onclose={() => (formOpen = false)}>
		<form id="loan-form" class="form" onsubmit={handleCreate}>
				<div class="field-row">
					<label class="field">
						Prêteur
						<select bind:value={lenderId}>
							{#each members as member (member.memberId)}
								<option value={member.memberId}>{member.name}</option>
							{/each}
						</select>
					</label>
					<label class="field">
						Emprunteur
						<select bind:value={borrowerId}>
							{#each members as member (member.memberId)}
								<option value={member.memberId}>{member.name}</option>
							{/each}
						</select>
					</label>
				</div>

				<div class="field-row">
					<label class="field">
						Montant ({currency})
						<input type="text" inputmode="decimal" bind:value={amount} placeholder="0,00" class="tabular" />
					</label>
					<label class="field">
						Date
						<input type="date" bind:value={date} />
					</label>
				</div>

				<label class="field">
					Échéance <span class="optional"> facultatif</span>
					<input type="date" bind:value={dueDate} />
					<span class="field-note">Sert à un rappel neutre le jour venu. Elle ne bloque rien.</span>
				</label>

				<label class="field">
					Note <span class="optional"> facultatif</span>
					<input type="text" bind:value={note} placeholder="Avance pour la caution" maxlength="280" />
				</label>

		</form>

		{#snippet footer()}
			<button class="btn btn-accent" type="submit" form="loan-form" disabled={saving}>
				{saving ? 'Enregistrement…' : 'Enregistrer le prêt'}
			</button>
			<button class="btn btn-ghost" type="button" onclick={() => (formOpen = false)}>Annuler</button>
		{/snippet}
	</Modal>

	{#if settledLoans.length > 0}
		<div class="section-head"><h2>Soldés et annulés</h2></div>
		<ul class="rows card loans">
			{#each settledLoans as loan (loan.loanId)}
				<li>
					<span class="who">
						<span class="names faded">
							{nameById.get(loan.lenderId) ?? '?'} → {nameById.get(loan.borrowerId) ?? '?'}
						</span>
						<span class="meta">
							{formatMoney(loan.amount, currency)} · {loan.cancelled ? 'annulé' : 'remboursé'}
						</span>
					</span>
				</li>
			{/each}
		</ul>
	{/if}

	<div class="section-head"><h2>Affichage</h2></div>
	<div class="card merge">
		<label class="field field-check">
			<input type="checkbox" checked={merged} onchange={toggleMerge} />
			<span>
				Fondre les prêts dans le solde net
				<span class="check-hint">
					Désactivé par défaut, et c'est voulu : mélanger un dépannage personnel aux charges du mois
					rend le solde illisible. « Tu me dois 12 € » et « tu me dois 212 € dont 200 € de
					dépannage » ne disent pas la même chose.
				</span>
			</span>
		</label>
	</div>
</main>

<style>
	.hero {
		padding: 1.25rem;
		text-align: center;
	}

	.hero-label {
		margin: 0 0 0.25rem;
		color: var(--muted);
		font-size: 0.85rem;
		font-weight: 600;
	}

	.hero-amount {
		margin: 0;
		font-size: clamp(1.75rem, 9vw, 2.25rem);
		font-weight: 700;
		letter-spacing: -0.03em;
	}

	.who {
		display: flex;
		flex-direction: column;
		flex: 1 1 9rem;
		min-width: 0;
	}

	.names {
		font-weight: 600;
	}

	.names.faded {
		color: var(--muted);
		font-weight: 500;
	}

	.meta,
	.note {
		color: var(--muted);
		font-size: 0.8rem;
	}

	.note {
		font-style: italic;
	}

	.left {
		font-weight: 600;
		font-size: 0.9rem;
	}

	/* Une échéance dépassée se signale, sans crier : un liseré, pas une alerte. */
	.loans li.overdue {
		border-left: 3px solid var(--warn-line);
	}

	.actions {
		display: flex;
		align-items: center;
		gap: 0.3rem;
	}

	.repay {
		flex: 1 1 100%;
		padding-top: 0.75rem;
		margin-top: 0.4rem;
		border-top: 1px dashed var(--line);
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.repay .field {
		max-width: 12rem;
	}

	.repay-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.confirm-text {
		margin: 0;
		font-size: 0.9rem;
		color: var(--ink-2);
	}

	.optional {
		font-weight: 400;
		color: var(--muted);
	}

	.field-note {
		font-weight: 400;
		font-size: 0.8rem;
		color: var(--muted);
	}

	.create {
		margin-top: 1rem;
	}



	.merge {
		padding: 0.5rem 1rem;
	}

	.check-hint {
		display: block;
		color: var(--muted);
		font-size: 0.82rem;
		line-height: 1.5;
	}
</style>
