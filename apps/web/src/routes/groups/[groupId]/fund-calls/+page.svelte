<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { recordToMap, type FundCallProjectionJSON, type SerializedProjections } from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import {
		cancelFundCall,
		createFundCall,
		recordContribution,
	} from '$lib/commands/fund-calls.js';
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
	let payingId = $state<string | null>(null);
	let payAmount = $state('');
	let payMemberId = $state('');
	let cancellingId = $state<string | null>(null);

	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const members = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const memberNameById = $derived(new Map(members.map((m) => [m.memberId, m.name])));
	const calls = $derived(projections?.fundCalls ?? []);
	const today = new Date().toISOString().slice(0, 10);

	// Formulaire.
	let label = $state('');
	let amountInput = $state('');
	let collectorId = $state('');
	let dueDate = $state('');
	let expectedOn = $state('');
	let note = $state('');
	let participating = $state<Record<string, boolean>>({});

	const amountCents = $derived(Math.round((parseFloat(amountInput.replace(',', '.')) || 0) * 100));
	const payers = $derived(members.filter((m) => participating[m.memberId]).map((m) => m.memberId));

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {
			// Hors ligne : l'appel est déjà visible ici, il partira plus tard.
		});
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
		participating = Object.fromEntries(members.map((m) => [m.memberId, true]));
		collectorId = session.memberId;
		loading = false;
		syncInBackground();
	});

	async function refresh() {
		projections = await replayGroup(groupId);
	}

	async function handleCreate(event: SubmitEvent) {
		event.preventDefault();
		error = null;

		if (!label.trim()) {
			error = 'Donnez un libellé à cet appel.';
			return;
		}
		if (amountCents <= 0) {
			error = 'Indiquez le montant total attendu.';
			return;
		}
		if (payers.length === 0) {
			error = 'Sélectionnez au moins une personne qui doit verser.';
			return;
		}
		if (!dueDate) {
			error = 'Indiquez une date limite de versement.';
			return;
		}

		saving = true;
		try {
			await createFundCall({
				groupId,
				label: label.trim(),
				collectorId,
				amountCents,
				split: { mode: 'equal', memberIds: payers },
				dueDate,
				...(expectedOn ? { expectedOn } : {}),
				...(note.trim() ? { note: note.trim() } : {}),
			});
			await refresh();
			syncInBackground();
			label = '';
			amountInput = '';
			note = '';
			formOpen = false;
		} catch (err) {
			error = err instanceof Error ? err.message : "Impossible de créer cet appel.";
		} finally {
			saving = false;
		}
	}

	async function handlePay(fundCallId: string) {
		const cents = Math.round((parseFloat(payAmount.replace(',', '.')) || 0) * 100);
		if (cents <= 0 || !payMemberId) return;
		error = null;
		try {
			await recordContribution(groupId, fundCallId, payMemberId, cents, today);
			payingId = null;
			payAmount = '';
			await refresh();
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : "Impossible d'enregistrer ce versement.";
		}
	}

	async function handleCancel(fundCallId: string) {
		cancellingId = null;
		error = null;
		try {
			await cancelFundCall(groupId, fundCallId);
			await refresh();
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : "Impossible d'annuler cet appel.";
		}
	}

	function statusLabel(call: FundCallProjectionJSON): string {
		switch (call.status) {
			case 'funded':
				return 'Complet';
			case 'converted':
				return 'Dépense créée';
			case 'cancelled':
				return 'Annulé';
			default:
				return call.dueDate < today ? 'En retard' : 'En cours';
		}
	}

	/** Ce qui reste à collecter : les manques seulement, jamais un trop-perçu. */
	function remaining(call: FundCallProjectionJSON): number {
		return [...recordToMap(call.shares)]
			.map(([id, due]) => due - (call.paid[id] ?? 0))
			.filter((value) => value > 0)
			.reduce((total, value) => total + value, 0);
	}

	function owing(call: FundCallProjectionJSON): string {
		return [...recordToMap(call.shares)]
			.filter(([id, due]) => due - (call.paid[id] ?? 0) > 0)
			.map(([id]) => memberNameById.get(id) ?? '?')
			.join(', ');
	}

	/** Pré-remplit avec ce que la personne doit encore : neuf fois sur dix c'est ça. */
	function openPay(call: FundCallProjectionJSON) {
		payingId = call.fundCallId;
		payMemberId = session?.memberId ?? '';
		const due = recordToMap(call.shares).get(payMemberId) ?? 0;
		const already = call.paid[payMemberId] ?? 0;
		payAmount = due > already ? ((due - already) / 100).toFixed(2) : '';
	}
</script>

<svelte:head>
	<title>Appels de fonds · Ardoise</title>
</svelte:head>

<main class="page">
	<div class="head">
		<h1>Appels de fonds</h1>
		<button class="btn btn-accent btn-sm" onclick={() => (formOpen = !formOpen)}>
			{formOpen ? 'Fermer' : '+ Ouvrir'}
		</button>
	</div>
	<p class="lede">Faire verser chacun d'avance, pour une dépense qui se prépare.</p>
	<InfoHint summary="Un appel n'est pas une dépense." label="En savoir plus">
		<p>
			Il annonce ce que chacun doit verser, et à qui. Seuls les versements comptent dans les soldes.
		</p>
		<p>
			Quand la dépense aura vraiment lieu, enregistrez-la comme une dépense ordinaire : les
			versements et la répartition s'annuleront d'eux-mêmes.
		</p>
	</InfoHint>

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	<Modal open={formOpen} title="Ouvrir un appel de fonds" onclose={() => (formOpen = false)}>
		<form id="fund-call-form" class="form" onsubmit={handleCreate}>
				<label class="field">
					Libellé
					<input type="text" bind:value={label} placeholder="Gîte du week-end" required />
				</label>

				<div class="field-row">
					<label class="field">
						Montant total
						<span class="amount-field">
							<input type="text" inputmode="decimal" class="tabular" bind:value={amountInput} />
							<span class="suffix" aria-hidden="true">{currency}</span>
						</span>
					</label>
					<label class="field">
						Versé à
						<select bind:value={collectorId}>
							{#each members as member (member.memberId)}
								<option value={member.memberId}>{member.name}</option>
							{/each}
						</select>
					</label>
				</div>

				<div class="field-row">
					<label class="field">
						À verser avant le
						<input type="date" bind:value={dueDate} required />
					</label>
					<label class="field">
						Dépense prévue le <span class="optional"> facultatif</span>
						<input type="date" bind:value={expectedOn} />
					</label>
				</div>

				<fieldset class="who">
					<legend>Qui verse</legend>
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
					Précision <span class="optional"> facultatif</span>
					<input type="text" bind:value={note} placeholder="Acompte de 30 % à la réservation" />
				</label>

				{#if amountCents > 0 && payers.length > 0}
					<p class="preview">
						<strong>{formatMoney(Math.floor(amountCents / payers.length), currency)}</strong> par
						personne, pour {payers.length}
						{payers.length > 1 ? 'personnes' : 'personne'}
					</p>
				{/if}

				<p class="hint">
					Ouvrir un appel ne change aucun solde. Quand la dépense aura réellement lieu, enregistrez-la
					comme une dépense ordinaire : les versements et la répartition s'annuleront d'eux-mêmes.
				</p>

		</form>

		{#snippet footer()}
			<button class="btn btn-accent" type="submit" form="fund-call-form" disabled={saving}>
				{saving ? 'Ouverture…' : "Ouvrir l'appel"}
			</button>
			<button class="btn btn-ghost" type="button" onclick={() => (formOpen = false)}>Annuler</button>
		{/snippet}
	</Modal>

	{#if loading}
		<p class="muted">Chargement…</p>
	{:else if calls.length === 0}
		<p class="card empty">
			Aucun appel de fonds. Utile quand une dépense se prépare longtemps à l'avance et que personne
			ne veut avancer seul.
		</p>
	{:else}
		<ul class="rows card">
			{#each calls as call (call.fundCallId)}
				<li class="entry">
					<span class="text">
						<span class="title">{call.label}</span>
						<span class="meta">
							{formatMoney(call.amount, currency)} · à verser à
							{memberNameById.get(call.collectorId) ?? '?'} avant le {formatDate(call.dueDate)}
							{#if call.expectedOn}· dépense prévue le {formatDate(call.expectedOn)}{/if}
						</span>
						{#if call.status === 'open' && remaining(call) > 0}
							<span class="meta">
								Reste {formatMoney(remaining(call), currency)} : {owing(call)}
							</span>
						{:else if call.status === 'cancelled'}
							<!-- Dire où est l'argent : l'annulation ne l'a pas fait
							     disparaître, et quelqu'un le détient toujours. -->
							<span class="meta">
								Annulé. Les versements déjà faits restent dans les soldes : ils se remboursent
								comme n'importe quel remboursement.
							</span>
						{/if}
						{#if call.note}<span class="meta">« {call.note} »</span>{/if}
					</span>

					<span class="badge" class:badge-accent={call.status === 'funded' || call.status === 'converted'}>
						{statusLabel(call)}
					</span>

					{#if cancellingId === call.fundCallId}
						<span class="answer">
							<button class="btn btn-danger btn-sm" onclick={() => handleCancel(call.fundCallId)}>
								Annuler l'appel
							</button>
							<button class="btn btn-ghost btn-sm" onclick={() => (cancellingId = null)}>
								Revenir
							</button>
						</span>
					{:else if payingId === call.fundCallId}
						<span class="answer">
							<select bind:value={payMemberId} aria-label="Qui a versé">
								{#each members as member (member.memberId)}
									<option value={member.memberId}>{member.name}</option>
								{/each}
							</select>
							<input
								type="text"
								inputmode="decimal"
								class="tabular small"
								bind:value={payAmount}
								aria-label="Montant versé"
							/>
							<button class="btn btn-accent btn-sm" onclick={() => handlePay(call.fundCallId)}>
								Enregistrer
							</button>
							<button class="btn btn-ghost btn-sm" onclick={() => (payingId = null)}>Annuler</button>
						</span>
					{:else if call.status === 'open' || call.status === 'funded'}
						<span class="answer">
							<button class="btn btn-secondary btn-sm" onclick={() => openPay(call)}>
								Noter un versement
							</button>
							<button class="btn btn-ghost btn-sm" onclick={() => (cancellingId = call.fundCallId)}>
								Annuler
							</button>
						</span>
					{/if}
				</li>
			{/each}
		</ul>

		<InfoHint label="Et une fois l'appel complet ?">
			<p>
				Un appel complet ne crée pas la dépense tout seul : c'est quand l'argent sort réellement
				qu'on l'enregistre. Tant que la dépense n'existe pas, l'argent collecté reste visible dans
				les soldes : celui qui le détient le doit toujours.
			</p>
		</InfoHint>
	{/if}
</main>

<style>
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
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
		line-height: 1.45;
	}

	.answer {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
		align-items: center;
	}

	.answer input.small {
		width: 6rem;
		min-height: 2.25rem;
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
