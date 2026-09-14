<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import type { AttachmentProjection, ExpenseProjectionJSON, SerializedProjections } from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import { fetchAttachmentUrl } from '$lib/api-client.js';
	import { addAttachment, removeAttachment } from '$lib/commands/attachments.js';
	import { deleteExpense } from '$lib/commands/expenses.js';
	import { formatMoney } from '$lib/format.js';
	import { isDateLocked } from '$lib/period-lock.js';
	import { loadCachedProjections, loadExpenseHistory, type ExpenseHistoryEntry } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;
	const expenseId = page.params.expenseId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let expense = $state<ExpenseProjectionJSON | null>(null);
	let history = $state<ExpenseHistoryEntry[]>([]);
	let deleting = $state(false);
	let error = $state<string | null>(null);

	let attachments = $state<AttachmentProjection[]>([]);
	let attachmentUrls = $state<Record<string, string>>({});
	let uploading = $state(false);
	let removingAttachmentId = $state<string | null>(null);

	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const memberNameById = $derived(new Map((projections?.members ?? []).map((m) => [m.memberId, m.name])));
	const locked = $derived(
		projections !== null && expense !== null && isDateLocked(projections, expense.date),
	);

	async function loadAttachments() {
		if (!session) return;
		attachments = (projections?.attachments ?? []).filter((a) => a.expenseId === expenseId);
		for (const attachment of attachments) {
			if (attachmentUrls[attachment.attachmentId]) continue;
			try {
				attachmentUrls[attachment.attachmentId] = await fetchAttachmentUrl(
					groupId,
					session.deviceToken,
					attachment.attachmentId,
				);
			} catch {
				// Offline or the file failed to load — the thumbnail just stays blank.
			}
		}
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}

		projections = await loadCachedProjections(groupId);
		expense = projections?.expenses.find((e) => e.expenseId === expenseId) ?? null;
		history = await loadExpenseHistory(groupId, expenseId);
		await loadAttachments();
	});

	onDestroy(() => {
		for (const url of Object.values(attachmentUrls)) URL.revokeObjectURL(url);
	});

	async function handleDelete() {
		if (!session || !expense) return;
		if (projections && isDateLocked(projections, expense.date)) {
			error = 'Cette dépense appartient à une période clôturée. Rouvrez la période pour la supprimer.';
			return;
		}
		if (!confirm('Supprimer cette dépense ?')) return;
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
			await addAttachment(groupId, session.deviceToken, expenseId, file);
			projections = await loadCachedProjections(groupId);
			await loadAttachments();
		} catch (err) {
			error = err instanceof Error ? err.message : "Impossible d'ajouter le justificatif.";
		} finally {
			uploading = false;
			input.value = '';
		}
	}

	async function handleRemoveAttachment(attachmentId: string) {
		if (!session || !confirm('Supprimer ce justificatif ?')) return;
		removingAttachmentId = attachmentId;
		error = null;
		try {
			await removeAttachment(groupId, session.deviceToken, attachmentId);
			if (attachmentUrls[attachmentId]) URL.revokeObjectURL(attachmentUrls[attachmentId]);
			const { [attachmentId]: _removed, ...rest } = attachmentUrls;
			attachmentUrls = rest;
			projections = await loadCachedProjections(groupId);
			await loadAttachments();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de supprimer le justificatif.';
		} finally {
			removingAttachmentId = null;
		}
	}
</script>

<svelte:head>
	<title>{expense?.label ?? 'Dépense'} — Zéro</title>
</svelte:head>

<main>
	<a class="back" href="/groups/{groupId}/expenses">← Dépenses</a>

	{#if expense}
		<h1>{expense.label}</h1>
		<p class="meta">
			{expense.date} · payé par {memberNameById.get(expense.payerId) ?? '?'}
			{#if expense.category}· {expense.category}{/if}
		</p>
		<p class="amount">{formatMoney(expense.amount, currency)}</p>

		<section>
			<h2>Répartition</h2>
			<ul class="shares">
				{#each Object.entries(expense.shares) as [memberId, share] (memberId)}
					<li><span>{memberNameById.get(memberId) ?? '?'}</span><span>{formatMoney(share, currency)}</span></li>
				{/each}
			</ul>
		</section>

		<section>
			<h2>Justificatifs</h2>
			<ul class="attachments">
				{#each attachments as attachment (attachment.attachmentId)}
					<li>
						{#if attachmentUrls[attachment.attachmentId]}
							<img src={attachmentUrls[attachment.attachmentId]} alt="Justificatif" />
						{:else}
							<div class="thumb-placeholder"></div>
						{/if}
						<button
							class="remove-attachment"
							onclick={() => handleRemoveAttachment(attachment.attachmentId)}
							disabled={removingAttachmentId === attachment.attachmentId}
							aria-label="Supprimer ce justificatif"
						>
							×
						</button>
					</li>
				{/each}
			</ul>
			<label class="upload">
				{uploading ? 'Envoi…' : '+ Ajouter une photo'}
				<input
					type="file"
					accept="image/*"
					onchange={handleFileSelected}
					disabled={uploading}
					hidden
				/>
			</label>
		</section>

		{#if locked}
			<p class="status closed">
				Période clôturée — rouvrez-la pour modifier ou supprimer cette dépense.
			</p>
		{/if}

		<div class="actions">
			{#if !locked}
				<a class="button" href="/groups/{groupId}/expenses/{expenseId}/edit">Modifier</a>
			{/if}
			<button class="secondary" onclick={handleDelete} disabled={deleting || locked}>
				{deleting ? 'Suppression…' : 'Supprimer'}
			</button>
		</div>

		{#if error}
			<p class="error">{error}</p>
		{/if}

		<section>
			<h2>Historique</h2>
			<ul class="history">
				{#each history as entry, index (entry.clientTs + index)}
					<li>
						<span class="ts">{new Date(entry.clientTs).toLocaleString('fr-FR')}</span>
						{#if entry.type === 'expense.created'}
							Création — {entry.label}, {formatMoney(entry.amount ?? 0, currency)}
						{:else if entry.type === 'expense.updated'}
							Modification — {entry.label}, {formatMoney(entry.amount ?? 0, currency)}
						{:else}
							Suppression
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{:else}
		<p>Dépense introuvable.</p>
	{/if}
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

	.meta {
		color: #666;
		margin-top: 0;
	}

	.amount {
		font-size: 1.5rem;
		font-weight: 600;
	}

	section {
		margin-top: 2rem;
	}

	.shares,
	.history,
	.attachments {
		list-style: none;
		padding: 0;
		margin: 0.5rem 0;
	}

	.attachments {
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
		border-radius: 0.4rem;
		background: #eee;
	}

	.remove-attachment {
		position: absolute;
		top: -0.4rem;
		right: -0.4rem;
		width: 1.4rem;
		height: 1.4rem;
		padding: 0;
		line-height: 1;
		border-radius: 50%;
		background: #b00020;
		color: #fff;
		border: none;
		font-size: 1rem;
		cursor: pointer;
	}

	.upload {
		display: inline-block;
		margin-top: 0.75rem;
		color: #111;
		font-size: 0.9rem;
		cursor: pointer;
	}

	.shares li {
		display: flex;
		justify-content: space-between;
		padding: 0.4rem 0;
		border-bottom: 1px solid #eee;
	}

	.history li {
		padding: 0.4rem 0;
		font-size: 0.9rem;
		border-bottom: 1px solid #eee;
	}

	.ts {
		display: block;
		color: #666;
		font-size: 0.8rem;
	}

	.actions {
		display: flex;
		gap: 0.5rem;
		margin-top: 1.5rem;
	}

	.button {
		display: inline-block;
		padding: 0.6rem 1.2rem;
		background: #111;
		color: #fff;
		border-radius: 0.5rem;
		text-decoration: none;
		font-size: 1rem;
	}

	button.secondary {
		padding: 0.6rem 1.2rem;
		background: transparent;
		color: #b00020;
		border: 1px solid #b00020;
		border-radius: 0.5rem;
		font-size: 1rem;
		cursor: pointer;
	}

	button:disabled {
		opacity: 0.6;
		cursor: default;
	}

	.error {
		color: #b00020;
		font-size: 0.9rem;
	}

	.status.closed {
		color: #b00020;
		font-size: 0.9rem;
		margin-top: 1.5rem;
	}
</style>
