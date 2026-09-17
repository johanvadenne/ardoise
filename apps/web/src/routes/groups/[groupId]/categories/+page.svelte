<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import type { SerializedProjections } from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import { EXPENSE_CATEGORIES, type ExpenseCategory } from '$lib/categories.js';
	import { categoryIdFrom, setGroupCategories } from '$lib/commands/categories.js';
	import EmojiPicker from '$lib/components/EmojiPicker.svelte';
	import { DEFAULT_CATEGORY_EMOJI } from '$lib/emojis.js';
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
	let newEmoji = $state(DEFAULT_CATEGORY_EMOJI);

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

		await save([...custom, { id, emoji: newEmoji || DEFAULT_CATEGORY_EMOJI, label }], [...disabled]);
		newLabel = '';
		newEmoji = DEFAULT_CATEGORY_EMOJI;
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
	<title>Catégories · Ardoise</title>
</svelte:head>

<main class="page">
	<div class="head">
		<h1>Catégories</h1>
		<button class="btn btn-accent btn-sm" onclick={() => (addOpen = true)}>+ Ajouter</button>
	</div>
	<p class="lede">Ce que ce groupe voit quand il étiquette une dépense.</p>
	<InfoHint label="En savoir plus sur les catégories">
		<p><strong>Masquer ne supprime rien.</strong></p>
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
			<ul class="grid">
				{#each custom as category (category.id)}
					<li class="tile">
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
		<ul class="grid">
			{#each EXPENSE_CATEGORIES as category (category.id)}
				<li class="tile" class:off={disabled.has(category.id)}>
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
				<EmojiPicker bind:value={newEmoji} />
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

	/* Trois par ligne. Une liste verticale de treize catégories demandait de
	   faire défiler tout l'écran pour en masquer une seule ; en grille, tout
	   tient sous le pouce. */
	.grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 0.5rem;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.tile {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.25rem;
		padding: 0.7rem 0.35rem 0.5rem;
		border: 1px solid var(--line);
		border-radius: var(--r-lg);
		background: var(--surface);
		text-align: center;
	}

	.emoji {
		font-size: 1.5rem;
		line-height: 1;
	}

	.name {
		max-width: 100%;
		font-size: 0.82rem;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tile .badge {
		font-size: 0.68rem;
	}

	/* Masquée : lisible, mais visiblement mise de côté. */
	li.off .emoji,
	li.off .name {
		opacity: 0.45;
	}

</style>
