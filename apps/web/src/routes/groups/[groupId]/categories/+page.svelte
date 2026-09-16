<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import type { SerializedProjections } from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import { EXPENSE_CATEGORIES, type ExpenseCategory } from '$lib/categories.js';
	import { categoryIdFrom, setGroupCategories } from '$lib/commands/categories.js';
	import Modal from '$lib/components/Modal.svelte';
	import { loadProjections, replayGroup } from '$lib/replay.js';
	import InfoHint from '$lib/components/InfoHint.svelte';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let saving = $state(false);

	let addOpen = $state(false);
	let newLabel = $state('');
	let newEmoji = $state('🏷️');

	const group = $derived(projections?.groups[0]);
	const custom = $derived<readonly ExpenseCategory[]>(group?.customCategories ?? []);
	const disabled = $derived(new Set(group?.disabledCategories ?? []));

	/** Les catégories réellement utilisées : on ne désactive pas à l'aveugle. */
	const usedIds = $derived(
		new Set((projections?.expenses ?? []).map((e) => e.category).filter(Boolean) as string[]),
	);

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {
			// Hors ligne : le réglage est déjà appliqué localement.
		});
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
		loading = false;
		syncInBackground();
	});

	async function save(nextCustom: readonly ExpenseCategory[], nextDisabled: readonly string[]) {
		saving = true;
		error = null;
		try {
			await setGroupCategories(groupId, nextCustom, nextDisabled);
			projections = await replayGroup(groupId);
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’enregistrer ces catégories.';
		} finally {
			saving = false;
		}
	}

	function toggle(id: string) {
		const next = new Set(disabled);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		void save(custom, [...next]);
	}

	async function handleAdd(event: SubmitEvent) {
		event.preventDefault();
		const label = newLabel.trim();
		if (!label) return;

		const id = categoryIdFrom(label);
		if (!id) {
			error = 'Ce nom ne donne pas d’identifiant utilisable. Utilisez des lettres.';
			return;
		}
		if ([...custom, ...EXPENSE_CATEGORIES].some((c) => c.id === id)) {
			error = 'Une catégorie porte déjà ce nom.';
			return;
		}

		await save([...custom, { id, emoji: newEmoji.trim() || '🏷️', label }], [...disabled]);
		newLabel = '';
		newEmoji = '🏷️';
		addOpen = false;
	}

	function removeCustom(id: string) {
		void save(
			custom.filter((c) => c.id !== id),
			[...disabled],
		);
	}
</script>

<svelte:head>
	<title>Catégories — Ardoise</title>
</svelte:head>

<main class="page">
	<div class="head">
		<h1>Catégories</h1>
		<button class="btn btn-accent btn-sm" onclick={() => (addOpen = true)}>+ Ajouter</button>
	</div>
	<p class="lede">Ce que ce groupe voit quand il étiquette une dépense.</p>
	<InfoHint summary="Masquer ne supprime rien." label="En savoir plus">
		<p>
			Une catégorie masquée disparaît du sélecteur, mais les dépenses qui la portent la gardent :
			rien n'est réécrit, et leur étiquette reste lisible partout, statistiques comprises.
		</p>
		<p>Chaque groupe a sa propre liste : régler celle-ci ne touche pas les autres.</p>
	</InfoHint>

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	{#if loading}
		<p class="muted">Chargement…</p>
	{:else}
		{#if custom.length > 0}
			<div class="section-head"><h2>Vos catégories</h2></div>
			<ul class="rows card">
				{#each custom as category (category.id)}
					<li>
						<span class="emoji" aria-hidden="true">{category.emoji}</span>
						<span class="name">{category.label}</span>
						{#if usedIds.has(category.id)}
							<span class="badge">utilisée</span>
						{/if}
						<button
							class="btn btn-ghost btn-sm"
							disabled={saving}
							onclick={() => removeCustom(category.id)}
						>
							Supprimer
						</button>
					</li>
				{/each}
			</ul>
		{/if}

		<div class="section-head"><h2>Catégories proposées</h2></div>
		<ul class="rows card">
			{#each EXPENSE_CATEGORIES as category (category.id)}
				<li class:off={disabled.has(category.id)}>
					<span class="emoji" aria-hidden="true">{category.emoji}</span>
					<span class="name">{category.label}</span>
					{#if usedIds.has(category.id)}
						<span class="badge">utilisée</span>
					{/if}
					<button class="btn btn-ghost btn-sm" disabled={saving} onclick={() => toggle(category.id)}>
						{disabled.has(category.id) ? 'Réafficher' : 'Masquer'}
					</button>
				</li>
			{/each}
		</ul>
	{/if}

	<Modal open={addOpen} title="Nouvelle catégorie" onclose={() => (addOpen = false)}>
		<form id="category-form" class="form" onsubmit={handleAdd}>
			<div class="field-row">
				<label class="field emoji-field">
					Émoji
					<input type="text" bind:value={newEmoji} maxlength="4" aria-label="Émoji" />
				</label>
				<label class="field">
					Nom
					<input type="text" bind:value={newLabel} placeholder="Jardin" autocomplete="off" required />
				</label>
			</div>
			<p class="hint">
				Propre à ce groupe. Les autres groupes gardent leur propre liste.
			</p>
		</form>

		{#snippet footer()}
			<button class="btn btn-accent" type="submit" form="category-form" disabled={saving}>
				{saving ? 'Ajout…' : 'Ajouter'}
			</button>
			<button class="btn btn-ghost" type="button" onclick={() => (addOpen = false)}>Annuler</button>
		{/snippet}
	</Modal>
</main>

<style>
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
	}

	.emoji {
		flex: none;
		width: 1.6rem;
		font-size: 1.15rem;
		text-align: center;
	}

	.name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* Masquée : lisible, mais visiblement mise de côté. */
	li.off .emoji,
	li.off .name {
		opacity: 0.45;
	}

	.emoji-field {
		flex: 0 0 5rem;
	}

	.emoji-field input {
		text-align: center;
		font-size: 1.15rem;
	}
</style>
