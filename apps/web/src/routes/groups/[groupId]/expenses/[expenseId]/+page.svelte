<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import {
		formatMinorUnits,
		type AttachmentProjection,
		type ExpenseProjectionJSON,
		type SerializedProjections,
	} from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import { fetchAttachmentUrl } from '$lib/api-client.js';
	import { addAttachment, removeAttachment } from '$lib/commands/attachments.js';
	import { resolveCategory } from '$lib/categories.js';
	import { deleteExpense } from '$lib/commands/expenses.js';
	import { describePayers, formatDate, formatMoney } from '$lib/format.js';
	import { isDateLocked } from '$lib/period-lock.js';
	import { loadProjections, loadExpenseHistory, type ExpenseHistoryEntry } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;
	const expenseId = page.params.expenseId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let expense = $state<ExpenseProjectionJSON | null>(null);
	let history = $state<ExpenseHistoryEntry[]>([]);
	let loaded = $state(false);
	let deleting = $state(false);
	// Confirmation en ligne plutôt que `confirm()` : la boîte native du
	// navigateur sort du produit, ne se traduit pas, et sur mobile elle
	// apparaît en haut de l'écran, loin du pouce qui vient d'appuyer.
	let confirmingDelete = $state(false);
	let confirmingAttachmentId = $state<string | null>(null);
	let showHistory = $state(false);
	let error = $state<string | null>(null);

	let attachments = $state<AttachmentProjection[]>([]);
	let attachmentUrls = $state<Record<string, string>>({});
	let uploading = $state(false);
	let removingAttachmentId = $state<string | null>(null);

	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const category = $derived(resolveCategory(expense?.category));
	const memberNameById = $derived(new Map((projections?.members ?? []).map((m) => [m.memberId, m.name])));
	const locked = $derived(
		projections !== null && expense !== null && isDateLocked(projections, expense.date),
	);

	/**
	 * Cet écran ne synchronisait jamais : les événements de justificatif
	 * restaient dans la file locale jusqu'à ce qu'on retourne sur l'accueil du
	 * groupe. Les autres appareils ne voyaient donc la photo qu'au prochain
	 * passage, si passage il y avait.
	 */
	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {
			// Hors ligne : la photo est déjà visible ici, elle partira plus tard.
		});
	}

	async function loadAttachments() {
		if (!session) return;
		attachments = (projections?.attachments ?? []).filter((a) => a.expenseId === expenseId);
		for (const attachment of attachments) {
			if (attachmentUrls[attachment.attachmentId]) continue;
			try {
				rememberUrl(
					attachment.attachmentId,
					await fetchAttachmentUrl(groupId, session.deviceToken, attachment.attachmentId),
				);
			} catch {
				// Offline or the file failed to load — the thumbnail just stays blank.
			}
		}
	}

	/**
	 * Réaffectation plutôt que mutation de clé : la vignette apparaît alors quel
	 * que soit le mode de réactivité, sans dépendre du suivi des propriétés
	 * ajoutées à un objet.
	 */
	function rememberUrl(attachmentId: string, url: string) {
		attachmentUrls = { ...attachmentUrls, [attachmentId]: url };
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}

		projections = await loadProjections(groupId);
		expense = projections?.expenses.find((e) => e.expenseId === expenseId) ?? null;
		history = await loadExpenseHistory(groupId, expenseId);
		loaded = true;
		await loadAttachments();
	});

	onDestroy(() => {
		for (const url of Object.values(attachmentUrls)) URL.revokeObjectURL(url);
	});

	async function handleDelete() {
		if (!session || !expense) return;
		if (projections && isDateLocked(projections, expense.date)) {
			error = 'Cette dépense appartient à une période clôturée. Rouvrez la période pour la supprimer.';
			confirmingDelete = false;
			return;
		}
		deleting = true;
		error = null;
		try {
			await deleteExpense(groupId, expenseId);
			const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
			syncGroup(groupId, api).catch(() => {});
			await goto(`/groups/${groupId}/expenses`);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de supprimer la dépense.';
			deleting = false;
		}
	}

	async function handleFileSelected(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file || !session) return;

		uploading = true;
		error = null;
		try {
			const added = await addAttachment(groupId, session.deviceToken, expenseId, file);
			// La vignette s'affiche depuis les octets qu'on vient d'envoyer, avant
			// tout aller-retour : instantané, et juste même hors ligne.
			rememberUrl(added.attachmentId, URL.createObjectURL(added.bytes));
			projections = await loadProjections(groupId);
			await loadAttachments();
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : "Impossible d'ajouter le justificatif.";
		} finally {
			uploading = false;
			input.value = '';
		}
	}

	async function handleRemoveAttachment(attachmentId: string) {
		if (!session) return;
		confirmingAttachmentId = null;
		removingAttachmentId = attachmentId;
		error = null;
		try {
			await removeAttachment(groupId, session.deviceToken, attachmentId);
			if (attachmentUrls[attachmentId]) URL.revokeObjectURL(attachmentUrls[attachmentId]);
			const { [attachmentId]: _removed, ...rest } = attachmentUrls;
			attachmentUrls = rest;
			projections = await loadProjections(groupId);
			await loadAttachments();
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de supprimer le justificatif.';
		} finally {
			removingAttachmentId = null;
		}
	}
</script>

<svelte:head>
	<title>{expense?.label ?? 'Dépense'} — Ardoise</title>
</svelte:head>

<main class="page">
	{#if expense}
		<section class="hero card">
			<h1>{expense.label}</h1>
			<p class="amount tabular">{formatMoney(expense.amount, currency)}</p>
			<p class="meta">
				{formatDate(expense.date)} · avancé par {describePayers(expense.payers, memberNameById)}
			</p>
			{#if expense.original}
				<!-- « Aucune boîte noire » : le montant payé, le taux et sa
				     provenance, de quoi refaire la multiplication à la main dix mois
				     plus tard sans rien demander à personne. -->
				<p class="exchange-note">
					Payé {formatMinorUnits(expense.original.amount, expense.original.currency)}
					{expense.original.currency} · 1 {expense.original.currency} =
					{expense.original.rate}
					{currency}
					{#if expense.original.rateSource === 'manual'}
						(taux saisi à la main)
					{:else if expense.original.rateAsOf}
						(taux BCE du {expense.original.rateAsOf})
					{:else}
						(taux de référence)
					{/if}
				</p>
			{/if}
			{#if category}
				<p class="tags">
					<span class="badge cat">
						<span class="cat-emoji" aria-hidden="true">{category.emoji}</span>
						{category.label}
					</span>
				</p>
			{/if}
		</section>

		{#if error}
			<p class="alert alert-error error-spaced" role="alert">{error}</p>
		{/if}

		{#if locked}
			<p class="alert alert-warn error-spaced">
				Période clôturée — rouvrez-la pour modifier ou supprimer cette dépense.
			</p>
		{/if}

		<div class="section-head"><h2>Qui doit quoi</h2></div>
		<ul class="rows card shares">
			{#each Object.entries(expense.shares) as [memberId, share] (memberId)}
				<li>
					<span class="who">{memberNameById.get(memberId) ?? '?'}</span>
					<span class="tabular">{formatMoney(share, currency)}</span>
				</li>
			{/each}
		</ul>

		<div class="section-head"><h2>Justificatifs</h2></div>
		<div class="card attachments-card">
			{#if attachments.length > 0}
				<ul class="attachments">
					{#each attachments as attachment (attachment.attachmentId)}
						<li>
							{#if attachmentUrls[attachment.attachmentId]}
								<img src={attachmentUrls[attachment.attachmentId]} alt="Justificatif" />
							{:else}
								<div class="thumb-placeholder"></div>
							{/if}
							<button
								class="btn-icon remove"
								onclick={() => (confirmingAttachmentId = attachment.attachmentId)}
								disabled={removingAttachmentId === attachment.attachmentId}
								aria-label="Supprimer ce justificatif"
							>
								×
							</button>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="empty no-padding">
					Une photo de ticket évite d'avoir à se souvenir, trois mois plus tard, de ce que
					recouvrait cette ligne.
				</p>
			{/if}

			{#if confirmingAttachmentId}
				<div class="confirm">
					<p>Supprimer ce justificatif ?</p>
					<button class="btn btn-danger btn-sm" onclick={() => handleRemoveAttachment(confirmingAttachmentId!)}>
						Supprimer
					</button>
					<button class="btn btn-ghost btn-sm" onclick={() => (confirmingAttachmentId = null)}>
						Annuler
					</button>
				</div>
			{/if}

			<label class="btn btn-secondary upload">
				{uploading ? 'Envoi…' : '+ Ajouter une photo'}
				<input type="file" accept="image/*" onchange={handleFileSelected} disabled={uploading} hidden />
			</label>
		</div>

		{#if !confirmingDelete}
			<div class="actions">
				{#if !locked}
					<a class="btn btn-primary" href="/groups/{groupId}/expenses/{expenseId}/edit">Modifier</a>
				{/if}
				<button class="btn btn-danger" onclick={() => (confirmingDelete = true)} disabled={locked}>
					Supprimer
				</button>
			</div>
		{:else}
			<div class="card confirm-panel">
				<p>
					Supprimer <strong>{expense.label}</strong> ? Les soldes de tout le monde seront recalculés
					en conséquence.
				</p>
				<div class="actions">
					<button class="btn btn-danger-solid" onclick={handleDelete} disabled={deleting}>
						{deleting ? 'Suppression…' : 'Supprimer définitivement'}
					</button>
					<button class="btn btn-ghost" onclick={() => (confirmingDelete = false)} disabled={deleting}>
						Annuler
					</button>
				</div>
			</div>
		{/if}

		<!-- L'historique intéresse rarement, mais quand il intéresse, c'est pour
		     trancher un désaccord. Replié par défaut, jamais absent. -->
		<div class="section-head">
			<h2>Historique</h2>
			<button class="section-link" aria-expanded={showHistory} onclick={() => (showHistory = !showHistory)}>
				{showHistory ? 'Masquer' : `Afficher (${history.length})`}
			</button>
		</div>
		{#if showHistory}
			<ul class="rows card history">
				{#each history as entry, index (entry.clientTs + index)}
					<li>
						<span class="text">
							<span class="what">
								{#if entry.type === 'expense.created'}
									Création — {entry.label}, {formatMoney(entry.amount ?? 0, currency)}
								{:else if entry.type === 'expense.updated'}
									Modification — {entry.label}, {formatMoney(entry.amount ?? 0, currency)}
								{:else}
									Suppression
								{/if}
							</span>
							<span class="ts">{new Date(entry.clientTs).toLocaleString('fr-FR')}</span>
						</span>
					</li>
				{/each}
			</ul>
		{/if}
	{:else if loaded}
		<h1>Dépense introuvable</h1>
		<p class="lede">Elle a peut-être été supprimée depuis un autre appareil.</p>
		<a class="btn btn-secondary" href="/groups/{groupId}/expenses">Revenir aux dépenses</a>
	{/if}
</main>

<style>
	.hero {
		padding: 1.25rem 1.25rem 1.1rem;
	}

	.hero h1 {
		margin: 0;
		font-size: 1.25rem;
	}

	.amount {
		margin: 0.35rem 0 0.15rem;
		font-size: 2rem;
		font-weight: 700;
		letter-spacing: -0.03em;
		line-height: 1.1;
	}


	.exchange-note {
		margin: 0.35rem 0 0;
		color: var(--muted);
		font-size: 0.82rem;
		line-height: 1.5;
	}

	.meta {
		margin: 0;
		color: var(--muted);
		font-size: 0.9rem;
	}

	.tags {
		margin: 0.6rem 0 0;
	}

	.cat {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		padding-block: 0.2rem;
		font-size: 0.8rem;
	}

	.cat-emoji {
		font-size: 0.95rem;
		line-height: 1;
	}

	.error-spaced {
		margin-top: 1rem;
	}

	.shares .who {
		flex: 1 1 8rem;
		min-width: 0;
	}

	.attachments-card {
		padding: 1rem;
	}

	.no-padding {
		padding: 0;
	}

	.attachments {
		list-style: none;
		padding: 0;
		margin: 0 0 0.85rem;
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}

	.attachments li {
		position: relative;
		width: 5.5rem;
		height: 5.5rem;
	}

	.attachments img,
	.thumb-placeholder {
		width: 100%;
		height: 100%;
		object-fit: cover;
		border-radius: var(--r);
		background: var(--surface-3);
	}

	/* Le « × » faisait 22px : sous le minimum WCAG 2.2 (24px) et très loin des
	   44px confortables. Il est désormais un bouton icône standard, posé en
	   débord sur le coin de la vignette. */
	.remove {
		position: absolute;
		top: -0.6rem;
		right: -0.6rem;
		background: var(--surface);
		border-color: var(--line-strong);
		color: var(--danger);
		box-shadow: var(--shadow-2);
	}

	.remove:hover:not(:disabled) {
		background: var(--danger-soft);
		color: var(--danger);
	}

	.upload {
		display: inline-flex;
		cursor: pointer;
	}

	.confirm {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		margin-bottom: 0.85rem;
		padding: 0.6rem 0.75rem;
		background: var(--danger-soft);
		border: 1px solid var(--danger);
		border-radius: var(--r);
	}

	.confirm p {
		flex: 1 1 100%;
		margin: 0;
		font-size: 0.9rem;
		color: var(--danger);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 1.5rem;
	}

	.confirm-panel {
		margin-top: 1.5rem;
		padding: 1rem;
		border-color: var(--danger);
	}

	.confirm-panel p {
		margin: 0;
		font-size: 0.9rem;
		line-height: 1.5;
	}

	.confirm-panel .actions {
		margin-top: 0.85rem;
	}

	.history .text {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.history .what {
		font-size: 0.9rem;
	}

	.history .ts {
		color: var(--muted);
		font-size: 0.8rem;
	}
</style>
