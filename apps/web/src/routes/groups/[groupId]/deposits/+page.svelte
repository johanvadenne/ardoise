<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import type { SerializedProjections } from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import InfoHint from '$lib/components/InfoHint.svelte';
	import { recordDeposit, refundDeposit } from '$lib/commands/deposits.js';
	import { formatDate, formatMoney } from '$lib/format.js';
	import Modal from '$lib/components/Modal.svelte';
	import { loadProjections, replayGroup } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let error = $state<string | null>(null);
	let saving = $state(false);

	let formOpen = $state(false);
	let newMemberId = $state('');
	let newAmount = $state('');
	let newDate = $state(new Date().toISOString().slice(0, 10));

	let refundingId = $state<string | null>(null);
	let refundAmount = $state('');
	let refundDate = $state(new Date().toISOString().slice(0, 10));
	let refundReason = $state('');

	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const members = $derived(projections?.members ?? []);
	const memberNameById = $derived(new Map(members.map((m) => [m.memberId, m.name])));
	const activeMembers = $derived(members.filter((m) => !m.removed));
	const deposits = $derived(projections?.deposits ?? []);

	const heldTotal = $derived(
		deposits.filter((d) => d.refundedAmount === null).reduce((sum, d) => sum + d.amount, 0),
	);

	function cents(value: string): number {
		return Math.round((parseFloat(value.replace(',', '.')) || 0) * 100);
	}

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {});
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
		newMemberId = (projections?.members ?? []).find((m) => !m.removed)?.memberId ?? '';
	});

	async function handleRecord(event: SubmitEvent) {
		event.preventDefault();
		error = null;
		const amount = cents(newAmount);
		if (!newMemberId || amount <= 0) {
			error = 'Choisissez un membre et un montant valide.';
			return;
		}
		saving = true;
		try {
			await recordDeposit(groupId, newMemberId, amount, newDate);
			projections = await replayGroup(groupId);
			syncInBackground();
			newAmount = '';
			formOpen = false;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’enregistrer ce dépôt.';
		} finally {
			saving = false;
		}
	}

	function openRefund(depositId: string, amount: number) {
		refundingId = depositId;
		refundAmount = (amount / 100).toFixed(2);
		refundDate = new Date().toISOString().slice(0, 10);
		refundReason = '';
		error = null;
	}

	async function handleRefund(depositId: string, original: number) {
		const amount = cents(refundAmount);
		if (amount < 0 || amount > original) {
			error = 'La restitution ne peut pas dépasser le dépôt initial.';
			return;
		}
		saving = true;
		error = null;
		try {
			await refundDeposit(groupId, depositId, amount, refundDate, refundReason);
			projections = await replayGroup(groupId);
			syncInBackground();
			refundingId = null;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’enregistrer la restitution.';
		} finally {
			saving = false;
		}
	}
</script>

<svelte:head>
	<title>Dépôts de garantie · Ardoise</title>
</svelte:head>

<main class="page">
	<h1>Dépôts de garantie</h1>
	<p class="lede">La caution versée par chacun, suivie à part.</p>
	<InfoHint label="Pourquoi les cautions sont à part">
		<p>Cet argent n'est pas une dépense partagée : il n'entre jamais dans les soldes du groupe.</p>
		<p>Il se restitue au départ de la personne qui l'a versé.</p>
	</InfoHint>

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	{#if heldTotal > 0}
		<section class="card hero">
			<p class="hero-label">Actuellement immobilisé</p>
			<p class="hero-amount tabular">{formatMoney(heldTotal, currency)}</p>
		</section>
	{/if}

	{#if deposits.length > 0}
		<div class="section-head"><h2>Versements</h2></div>
		<ul class="rows card">
			{#each deposits as deposit (deposit.depositId)}
				<li>
					<span class="who">
						<span class="name">{memberNameById.get(deposit.memberId) ?? '?'}</span>
						<span class="meta">
							versé le {formatDate(deposit.date)}
							{#if deposit.refundedOn}
								· rendu le {formatDate(deposit.refundedOn)}
							{/if}
						</span>
						{#if deposit.refundReason}
							<span class="reason">Motif : {deposit.refundReason}</span>
						{/if}
					</span>

					{#if deposit.refundedAmount !== null}
						<span class="tabular amount settled">
							{formatMoney(deposit.refundedAmount, currency)} rendus
							{#if deposit.refundedAmount !== deposit.amount}
								<span class="struck">sur {formatMoney(deposit.amount, currency)}</span>
							{/if}
						</span>
					{:else}
						<span class="tabular amount">{formatMoney(deposit.amount, currency)}</span>
						<button
							class="btn btn-secondary btn-sm"
							onclick={() => openRefund(deposit.depositId, deposit.amount)}
						>
							Restituer
						</button>
					{/if}

					{#if refundingId === deposit.depositId}
						<div class="refund">
							<div class="refund-fields">
								<label class="field">
									Montant rendu ({currency})
									<input type="text" inputmode="decimal" bind:value={refundAmount} class="tabular" />
								</label>
								<label class="field">
									Date
									<input type="date" bind:value={refundDate} />
								</label>
							</div>
							<label class="field">
								Motif d'une retenue <span class="optional"> facultatif</span>
								<input type="text" bind:value={refundReason} placeholder="Mur du salon à repeindre" />
							</label>
							<div class="refund-actions">
								<button
									class="btn btn-accent btn-sm"
									onclick={() => handleRefund(deposit.depositId, deposit.amount)}
									disabled={saving}
								>
									{saving ? 'Enregistrement…' : 'Enregistrer la restitution'}
								</button>
								<button class="btn btn-ghost btn-sm" onclick={() => (refundingId = null)}>
									Annuler
								</button>
							</div>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="card empty">
			Aucun dépôt enregistré. Utile dès qu'une caution circule dans la colocation et qu'il faudra
			savoir, dans deux ans, qui avait versé quoi.
		</p>
	{/if}

	<button class="btn btn-accent btn-block create" onclick={() => (formOpen = true)}>
		+ Enregistrer un dépôt
	</button>

	<Modal open={formOpen} title="Nouveau dépôt" onclose={() => (formOpen = false)}>
		<form id="deposit-form" class="form" onsubmit={handleRecord}>
				<label class="field">
					Versé par
					<select bind:value={newMemberId}>
						{#each activeMembers as member (member.memberId)}
							<option value={member.memberId}>{member.name}</option>
						{/each}
					</select>
				</label>
				<div class="field-row">
					<label class="field">
						Montant ({currency})
						<input type="text" inputmode="decimal" bind:value={newAmount} placeholder="0,00" class="tabular" />
					</label>
					<label class="field">
						Date
						<input type="date" bind:value={newDate} />
					</label>
				</div>
		</form>

		{#snippet footer()}
			<button class="btn btn-accent" type="submit" form="deposit-form" disabled={saving}>
				{saving ? 'Enregistrement…' : 'Enregistrer'}
			</button>
			<button class="btn btn-ghost" type="button" onclick={() => (formOpen = false)}>Annuler</button>
		{/snippet}
	</Modal>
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

	.name {
		font-weight: 600;
	}

	.meta,
	.reason {
		color: var(--muted);
		font-size: 0.8rem;
	}

	.amount {
		font-weight: 600;
		font-size: 0.9rem;
	}

	.amount.settled {
		color: var(--muted);
		font-weight: 500;
	}

	.struck {
		text-decoration: line-through;
	}

	.refund {
		flex: 1 1 100%;
		padding-top: 0.75rem;
		margin-top: 0.4rem;
		border-top: 1px dashed var(--line);
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.refund-fields {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}

	.refund-fields .field {
		flex: 1 1 9rem;
	}

	.refund-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.optional {
		font-weight: 400;
		color: var(--muted);
	}

	.create {
		margin-top: 1rem;
	}


</style>
