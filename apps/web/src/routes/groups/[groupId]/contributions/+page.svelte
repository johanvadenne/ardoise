<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import {
		approversOf,
		DEFAULT_MILEAGE_RATE_CENTS,
		mileageValue,
		recordToMap,
		type ContributionKind,
		type SerializedProjections,
	} from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import {
		acceptContribution,
		proposeContribution,
		rejectContribution,
		setMileageRate,
		withdrawContribution,
	} from '$lib/commands/contributions.js';
	import Modal from '$lib/components/Modal.svelte';
	import { formatDate, formatMoney } from '$lib/format.js';
	import { loadProjections, replayGroup } from '$lib/replay.js';
	import InfoHint from '$lib/components/InfoHint.svelte';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let formOpen = $state(false);
	let saving = $state(false);
	let rejectingId = $state<string | null>(null);
	let rejectReason = $state('');

	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const members = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const memberNameById = $derived(new Map(members.map((m) => [m.memberId, m.name])));
	const contributions = $derived(projections?.contributions ?? []);
	const rate = $derived(projections?.groups[0]?.mileageRateCents ?? DEFAULT_MILEAGE_RATE_CENTS);

	/** Ce qui attend **ma** réponse : mis en tête, c'est la seule chose à faire ici. */
	const awaitingMe = $derived(
		contributions.filter(
			(c) =>
				c.status === 'pending' &&
				approversOf({ memberId: c.memberId, shares: recordToMap(c.shares) }).includes(
					session?.memberId ?? '',
				) &&
				!c.acceptedBy.includes(session?.memberId ?? ''),
		),
	);
	const others = $derived(contributions.filter((c) => !awaitingMe.includes(c)));

	// Formulaire.
	let kind = $state<ContributionKind>('mileage');
	let label = $state('');
	let date = $state(new Date().toISOString().slice(0, 10));
	let distanceKm = $state('');
	let amountInput = $state('');
	let note = $state('');
	let participating = $state<Record<string, boolean>>({});
	let rateInput = $state('');

	const distance = $derived(parseFloat(distanceKm.replace(',', '.')) || 0);
	const previewCents = $derived.by(() => {
		if (kind === 'mileage') return distance > 0 ? mileageValue(distance, rate) : 0;
		return Math.round((parseFloat(amountInput.replace(',', '.')) || 0) * 100);
	});
	const beneficiaries = $derived(members.filter((m) => participating[m.memberId]).map((m) => m.memberId));

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {
			// Hors ligne : la proposition est déjà visible ici, elle partira plus tard.
		});
	}

	async function refresh() {
		projections = await replayGroup(groupId);
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
		participating = Object.fromEntries(members.map((m) => [m.memberId, true]));
		rateInput = String(rate);
		loading = false;
		syncInBackground();
	});

	async function handlePropose(event: SubmitEvent) {
		event.preventDefault();
		if (!session) return;
		error = null;

		if (!label.trim()) {
			error = 'Donnez un libellé à cette contribution.';
			return;
		}
		if (previewCents <= 0) {
			error = kind === 'mileage' ? 'Indiquez une distance.' : 'Indiquez une valeur.';
			return;
		}
		if (beneficiaries.length === 0) {
			error = 'Sélectionnez au moins une personne qui en profite.';
			return;
		}

		saving = true;
		try {
			await proposeContribution({
				groupId,
				memberId: session.memberId,
				kind,
				label: label.trim(),
				date,
				split: { mode: 'equal', memberIds: beneficiaries },
				...(note.trim() ? { note: note.trim() } : {}),
				...(kind === 'mileage'
					? { mileage: { distanceKm: distance, ratePerKmCents: rate } }
					: { amountCents: previewCents }),
			});
			await refresh();
			syncInBackground();
			label = '';
			distanceKm = '';
			amountInput = '';
			note = '';
			formOpen = false;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de proposer cette contribution.';
		} finally {
			saving = false;
		}
	}

	async function handleAccept(contributionId: string) {
		if (!session) return;
		error = null;
		try {
			await acceptContribution(groupId, contributionId, session.memberId);
			await refresh();
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’enregistrer votre accord.';
		}
	}

	async function handleReject(contributionId: string) {
		if (!session) return;
		error = null;
		try {
			await rejectContribution(groupId, contributionId, session.memberId, rejectReason);
			rejectingId = null;
			rejectReason = '';
			await refresh();
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’enregistrer votre refus.';
		}
	}

	async function handleWithdraw(contributionId: string) {
		error = null;
		try {
			await withdrawContribution(groupId, contributionId);
			await refresh();
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de retirer cette proposition.';
		}
	}

	async function handleRateChange() {
		const cents = Math.round((parseFloat(rateInput.replace(',', '.')) || 0) * 100);
		if (cents <= 0) return;
		error = null;
		try {
			await setMileageRate(groupId, cents);
			await refresh();
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’enregistrer ce barème.';
		}
	}

	function statusLabel(status: string): string {
		if (status === 'accepted') return 'Acceptée';
		if (status === 'rejected') return 'Refusée';
		return 'En attente';
	}

	/** Qui n'a pas encore répondu, nommément — « en attente » tout court n'aide personne. */
	function pendingNames(contribution: (typeof contributions)[number]): string {
		const approvers = approversOf({
			memberId: contribution.memberId,
			shares: recordToMap(contribution.shares),
		});
		const missing = approvers.filter((id) => !contribution.acceptedBy.includes(id));
		return missing.map((id) => memberNameById.get(id) ?? '?').join(', ');
	}
</script>

<svelte:head>
	<title>Contributions — Ardoise</title>
</svelte:head>

<main class="page">
	<div class="head">
		<h1>Contributions</h1>
		<button class="btn btn-accent btn-sm" onclick={() => (formOpen = !formOpen)}>
			{formOpen ? 'Fermer' : '+ Proposer'}
		</button>
	</div>
	<p class="lede">Les kilomètres, l'hébergement, le temps donné : ce qui compte sans être payé.</p>
	<InfoHint summary="Rien ne bouge tant que tout le monde n'a pas accepté." label="En savoir plus">
		<p>
			Une contribution ne change aucun solde tant que <strong>chaque</strong> personne qui en porte
			une part ne l'a pas explicitement acceptée. Un seul refus suffit à la bloquer.
		</p>
	</InfoHint>

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	<Modal open={formOpen} title="Proposer une contribution" onclose={() => (formOpen = false)}>
		<form id="contribution-form" class="form" onsubmit={handlePropose}>
				<div class="modes" role="radiogroup" aria-label="Type de contribution">
					<label class="segment" class:active={kind === 'mileage'}>
						<input
							type="radio"
							name="kind"
							class="sr-only"
							checked={kind === 'mileage'}
							onchange={() => (kind = 'mileage')}
						/>
						Kilomètres
					</label>
					<label class="segment" class:active={kind === 'valued'}>
						<input
							type="radio"
							name="kind"
							class="sr-only"
							checked={kind === 'valued'}
							onchange={() => (kind = 'valued')}
						/>
						Valeur libre
					</label>
				</div>

				<label class="field">
					Libellé
					<input
						type="text"
						bind:value={label}
						placeholder={kind === 'mileage' ? 'Aller chercher le matériel' : 'Deux nuits chez moi'}
						required
					/>
				</label>

				<div class="field-row">
					{#if kind === 'mileage'}
						<label class="field">
							Distance
							<span class="amount-field">
								<input type="text" inputmode="decimal" class="tabular" bind:value={distanceKm} />
								<span class="suffix" aria-hidden="true">km</span>
							</span>
						</label>
					{:else}
						<label class="field">
							Valeur
							<span class="amount-field">
								<input type="text" inputmode="decimal" class="tabular" bind:value={amountInput} />
								<span class="suffix" aria-hidden="true">{currency}</span>
							</span>
						</label>
					{/if}
					<label class="field">
						Date
						<input type="date" bind:value={date} required />
					</label>
				</div>

				<fieldset class="who">
					<legend>Qui en profite</legend>
					<ul>
						{#each members as member (member.memberId)}
							<li>
								<label class="row-label">
									<input type="checkbox" bind:checked={participating[member.memberId]} />
									<span>{member.name}</span>
								</label>
							</li>
						{/each}
					</ul>
				</fieldset>

				<label class="field">
					Précision <span class="optional">— facultatif</span>
					<input type="text" bind:value={note} placeholder="Aller-retour, péage compris" />
				</label>

				{#if previewCents > 0}
					<p class="preview">
						{#if kind === 'mileage'}
							{distance.toLocaleString('fr-FR')} km × {(rate / 100).toLocaleString('fr-FR', {
								minimumFractionDigits: 2,
							})} {currency} =
						{/if}
						<strong>{formatMoney(previewCents, currency)}</strong>
						{#if beneficiaries.length > 0}
							, soit {formatMoney(Math.floor(previewCents / beneficiaries.length), currency)} par
							personne
						{/if}
					</p>
				{/if}

				<!-- Dire tout de suite que ça ne compte pas encore : sans ça, on
				     valide en croyant que l'affaire est réglée. -->
				<p class="hint">
					Ce sera une <strong>proposition</strong>. Rien ne bougera dans les soldes tant que chaque
					bénéficiaire n'aura pas accepté.
				</p>

		</form>

		{#snippet footer()}
			<button class="btn btn-accent" type="submit" form="contribution-form" disabled={saving}>
				{saving ? 'Envoi…' : 'Proposer au groupe'}
			</button>
			<button class="btn btn-ghost" type="button" onclick={() => (formOpen = false)}>Annuler</button>
		{/snippet}
	</Modal>

	{#if loading}
		<p class="muted">Chargement…</p>
	{:else}
		{#if awaitingMe.length > 0}
			<div class="section-head"><h2>Votre réponse est attendue</h2></div>
			<ul class="rows card">
				{#each awaitingMe as c (c.contributionId)}
					<li class="entry">
						<span class="text">
							<span class="title">{c.label}</span>
							<span class="meta">
								{memberNameById.get(c.memberId) ?? '?'} · {formatDate(c.date)} ·
								{formatMoney(c.amount, currency)}
								{#if c.mileage}
									({c.mileage.distanceKm.toLocaleString('fr-FR')} km)
								{/if}
							</span>
							<span class="meta">
								Votre part : {formatMoney(c.shares[session?.memberId ?? ''] ?? 0, currency)}
							</span>
							{#if c.note}<span class="meta">« {c.note} »</span>{/if}
						</span>
						{#if rejectingId === c.contributionId}
							<span class="answer">
								<input
									type="text"
									placeholder="Pourquoi ? (facultatif)"
									bind:value={rejectReason}
									aria-label="Raison du refus"
								/>
								<button class="btn btn-danger btn-sm" onclick={() => handleReject(c.contributionId)}>
									Refuser
								</button>
								<button class="btn btn-ghost btn-sm" onclick={() => (rejectingId = null)}>
									Annuler
								</button>
							</span>
						{:else}
							<span class="answer">
								<button class="btn btn-accent btn-sm" onclick={() => handleAccept(c.contributionId)}>
									Accepter
								</button>
								<button
									class="btn btn-secondary btn-sm"
									onclick={() => {
										rejectingId = c.contributionId;
										rejectReason = '';
									}}
								>
									Refuser
								</button>
							</span>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}

		{#if others.length > 0}
			<div class="section-head"><h2>Toutes les contributions</h2></div>
			<ul class="rows card">
				{#each others as c (c.contributionId)}
					<li class="entry">
						<span class="text">
							<span class="title">{c.label}</span>
							<span class="meta">
								{memberNameById.get(c.memberId) ?? '?'} · {formatDate(c.date)} ·
								{formatMoney(c.amount, currency)}
							</span>
							{#if c.status === 'pending'}
								<span class="meta">En attente de {pendingNames(c)}</span>
							{:else if c.status === 'rejected'}
								<span class="meta">
									Refusée par {c.rejectedBy.map((r) => memberNameById.get(r.memberId) ?? '?').join(', ')}
									{#if c.rejectedBy[0]?.reason}— « {c.rejectedBy[0].reason} »{/if}
								</span>
							{/if}
						</span>
						<span class="badge" class:badge-accent={c.status === 'accepted'}>
							{statusLabel(c.status)}
						</span>
						{#if c.memberId === session?.memberId && c.status !== 'accepted'}
							<button class="btn btn-ghost btn-sm" onclick={() => handleWithdraw(c.contributionId)}>
								Retirer
							</button>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}

		{#if contributions.length === 0}
			<p class="card empty">
				Aucune contribution pour l'instant. Celui qui fait les trajets ou héberge peut le faire
				compter, si le groupe est d'accord.
			</p>
		{/if}
	{/if}

	<div class="section-head"><h2>Barème kilométrique</h2></div>
	<section class="card block">
		<div class="rate-row">
			<label class="field">
				Par kilomètre
				<span class="amount-field">
					<input
						type="text"
						inputmode="decimal"
						class="tabular"
						bind:value={rateInput}
						aria-label="Barème par kilomètre"
					/>
					<span class="suffix" aria-hidden="true">{currency}</span>
				</span>
			</label>
			<button class="btn btn-secondary" onclick={handleRateChange}>Enregistrer</button>
		</div>
		<p class="hint">
			Valeur de départ inspirée du barème fiscal français pour une voiture de puissance moyenne.
			<strong>Ce n'est ni une valeur officielle ni un conseil fiscal</strong> — c'est un point de
			départ raisonnable entre amis, que vous pouvez changer. Le barème appliqué est figé dans chaque
			contribution : le modifier ne réécrit rien de ce qui a déjà été accepté.
		</p>
	</section>
</main>

<style>
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
	}


	.block {
		padding: 1.1rem;
	}

	.modes {
		display: flex;
		gap: 0.25rem;
		padding: 0.25rem;
		background: var(--surface-3);
		border-radius: var(--r);
	}

	.segment {
		flex: 1;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 2.25rem;
		border-radius: var(--r-sm);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--muted);
		cursor: pointer;
	}

	.segment.active {
		background: var(--surface);
		color: var(--ink);
		box-shadow: var(--shadow-1);
	}

	.segment:has(input:focus-visible) {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	.who {
		border: 1px solid var(--line);
		border-radius: var(--r-lg);
		background: var(--surface);
		padding: 0.6rem 1rem 0.75rem;
		margin: 0;
	}

	.who legend {
		padding-inline: 0.35rem;
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--ink-2);
	}

	.who ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.row-label {
		display: flex;
		align-items: center;
		gap: 0.65rem;
		min-height: var(--tap);
		cursor: pointer;
	}

	.preview {
		margin: 0;
		padding-top: 0.75rem;
		border-top: 1px solid var(--line);
		font-size: 0.95rem;
		color: var(--ink-2);
	}

	.entry {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
	}

	.text {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-width: 0;
		gap: 0.15rem;
	}

	.title {
		font-weight: 600;
		font-size: 0.95rem;
	}

	.meta {
		color: var(--muted);
		font-size: 0.8rem;
	}

	.answer {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		align-items: center;
	}

	.answer input {
		width: 12rem;
		min-height: 2.25rem;
	}

	.rate-row {
		display: flex;
		align-items: flex-end;
		gap: 0.6rem;
		flex-wrap: wrap;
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

	.optional {
		font-weight: 400;
		color: var(--muted);
	}
</style>
