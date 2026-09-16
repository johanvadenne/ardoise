<script lang="ts">
	import { untrack } from 'svelte';
	import {
		categoriesFor,
		resolveCategoryIn,
		type ExpenseCategory,
		type GroupCategoryConfig,
	} from '$lib/categories.js';
	import Modal from './Modal.svelte';

	interface Props {
		/** Valeur stockée dans `expense.category` : un id du catalogue, ou '' si aucune. */
		value: string;
		/**
		 * Appelé uniquement quand l'utilisateur **choisit** une catégorie, jamais
		 * quand la valeur change pour une autre raison. C'est ce qui permet au
		 * formulaire de préremplir le libellé sans risquer de le réécrire à
		 * chaque recalcul.
		 */
		onpick?: (category: ExpenseCategory) => void;
		/**
		 * Les catégories du groupe (V2.1) : les siennes en plus, celles qu'il a
		 * masquées en moins. Absent, on retombe sur le catalogue de base.
		 */
		group?: GroupCategoryConfig | null;
		/**
		 * Crée une catégorie pour le groupe, sans quitter la saisie. Absent, la
		 * tuile « Nouvelle » n'apparaît pas — l'écran des profils de répartition,
		 * par exemple, n'a pas à en créer.
		 */
		onCreate?: ((emoji: string, label: string) => Promise<ExpenseCategory>) | undefined;
	}

	let { value = $bindable(), onpick, group = null, onCreate }: Props = $props();

	/**
	 * Créer une catégorie ici plutôt que sur un autre écran.
	 *
	 * Le moment où l'on se rend compte qu'une catégorie manque est exactement
	 * celui où l'on saisit la dépense qui n'en a pas. Obliger à sortir du
	 * formulaire pour la créer, c'est garantir qu'on choisira « Autre ».
	 */
	let creating = $state(false);
	let newEmoji = $state('🏷️');
	let newLabel = $state('');
	let saving = $state(false);
	let createError = $state<string | null>(null);

	async function submitNew(event: SubmitEvent) {
		event.preventDefault();
		if (!onCreate) return;
		const label = newLabel.trim();
		if (!label) return;
		saving = true;
		createError = null;
		try {
			const created = await onCreate(newEmoji.trim() || '🏷️', label);
			// La nouvelle catégorie est aussitôt choisie : c'est pour cette dépense
			// qu'on vient de la créer.
			pick(created);
			newLabel = '';
			newEmoji = '🏷️';
			creating = false;
		} catch (err) {
			createError = err instanceof Error ? err.message : 'Impossible de créer cette catégorie.';
		} finally {
			saving = false;
		}
	}

	function pick(category: ExpenseCategory) {
		value = category.id;
		onpick?.(category);
	}

	/**
	 * Une dépense saisie avant ce catalogue porte un texte libre (« Alimentation »).
	 * On lui fabrique une pastille en tête de grille, sélectionnée, pour que
	 * rouvrir puis enregistrer la dépense ne l'efface pas en silence. Elle est
	 * figée à l'ouverture : une fois que l'utilisateur a choisi autre chose, la
	 * pastille reste proposée mais ne revient pas toute seule.
	 */
	const available = $derived(categoriesFor(group));
	const legacy = untrack(() => {
		const resolved = resolveCategoryIn(group, value);
		return resolved && !categoriesFor(group).some((c) => c.id === resolved.id) ? resolved : null;
	});

	const options = $derived(legacy ? [legacy, ...available] : available);
</script>

<fieldset>
	<legend>Catégorie <span class="optional">— facultatif</span></legend>

	<div class="grid" role="radiogroup" aria-label="Catégorie de la dépense">
		{#each options as category (category.id)}
			<label class="chip" class:active={value === category.id}>
				<input
					type="radio"
					name="expense-category"
					class="sr-only"
					checked={value === category.id}
					onchange={() => pick(category)}
				/>
				<span class="emoji" aria-hidden="true">{category.emoji}</span>
				<span class="text">{category.label}</span>
			</label>
		{/each}

		{#if onCreate}
			<button type="button" class="chip new" onclick={() => (creating = true)}>
				<span class="emoji" aria-hidden="true">+</span>
				<span class="text">Nouvelle</span>
			</button>
		{/if}
	</div>

	<Modal open={creating} title="Nouvelle catégorie" onclose={() => (creating = false)}>
		<form id="new-category" class="form" onsubmit={submitNew}>
			<div class="field-row">
				<label class="field emoji-field">
					Émoji
					<input type="text" bind:value={newEmoji} maxlength="4" />
				</label>
				<label class="field">
					Nom
					<input type="text" bind:value={newLabel} placeholder="Jardin" autocomplete="off" required />
				</label>
			</div>
			{#if createError}
				<p class="alert alert-error" role="alert">{createError}</p>
			{/if}
			<p class="hint">Ajoutée à ce groupe, et choisie pour cette dépense.</p>
		</form>

		{#snippet footer()}
			<button class="btn btn-accent" type="submit" form="new-category" disabled={saving}>
				{saving ? 'Ajout…' : 'Ajouter'}
			</button>
			<button class="btn btn-ghost" type="button" onclick={() => (creating = false)}>Annuler</button>
		{/snippet}
	</Modal>

	{#if value}
		<button type="button" class="clear" onclick={() => (value = '')}>Retirer la catégorie</button>
	{/if}
</fieldset>

<style>
	fieldset {
		border: 1px solid var(--line);
		border-radius: var(--r-lg);
		background: var(--surface);
		padding: 0.85rem 1rem 1rem;
		margin: 0;
	}

	legend {
		padding-inline: 0.35rem;
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--ink-2);
	}

	.optional {
		font-weight: 400;
		color: var(--muted);
	}

	/* Une grille qui se remplit toute seule : quatre colonnes sur un téléphone
	   ordinaire, davantage dès qu'il y a la place, sans point de rupture à
	   maintenir à la main. */
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(5.25rem, 1fr));
		gap: 0.4rem;
	}

	/* L'émoji porte la reconnaissance, le mot lève l'ambiguïté. Seul, un émoji
	   se devine mal (🧽 ménage ou vaisselle ?) et reste illisible pour un
	   lecteur d'écran — il est donc décoratif, et c'est le mot qui est lu. */
	.chip {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.15rem;
		min-height: 4rem;
		padding: 0.5rem 0.25rem;
		border: 1px solid var(--line);
		border-radius: var(--r);
		background: var(--surface-2);
		cursor: pointer;
		text-align: center;
		transition:
			background 0.12s ease,
			border-color 0.12s ease;
	}

	.chip:hover {
		background: var(--surface-3);
	}

	.chip.active {
		border-color: var(--accent);
		background: var(--accent-soft);
	}

	.chip:has(input:focus-visible) {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	.emoji {
		font-size: 1.35rem;
		line-height: 1.1;
	}

	.text {
		font-size: 0.72rem;
		font-weight: 600;
		color: var(--muted);
		line-height: 1.2;
		overflow-wrap: anywhere;
	}

	.chip.active .text {
		color: var(--accent-ink);
	}

	/* La tuile de création se distingue sans crier : bordure en pointillés,
	   même gabarit que les autres pour ne pas casser la grille. */
	.chip.new {
		border-style: dashed;
		color: var(--accent-ink);
		font: inherit;
		cursor: pointer;
	}

	.chip.new .emoji {
		font-weight: 700;
	}

	.emoji-field {
		flex: 0 0 5rem;
	}

	.emoji-field input {
		text-align: center;
		font-size: 1.15rem;
	}

	.clear {
		background: none;
		border: none;
		padding: 0.6rem 0 0;
		margin: 0;
		color: var(--muted);
		font-size: 0.85rem;
		cursor: pointer;
	}

	.clear:hover {
		color: var(--ink);
		text-decoration: underline;
	}
</style>
