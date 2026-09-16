<script lang="ts">
	import type { Snippet } from 'svelte';

	/**
	 * Une bulle d'aide, ouverte au clic.
	 *
	 * Les explications de cette application sont volontairement précises — elles
	 * disent ce qu'une règle fait et surtout ce qu'elle ne fait pas. Mais posées
	 * en permanence sous chaque bloc, elles repoussaient l'action utile hors de
	 * l'écran sur un téléphone, et on finissait par ne plus les lire du tout.
	 *
	 * Au clic, et jamais au survol : un survol n'existe pas sur un écran tactile,
	 * et un `title` natif n'y est jamais montré non plus. Le texte reste donc
	 * accessible partout, mais seulement quand on le demande.
	 */
	interface Props {
		/** Résumé d'une ligne, toujours visible. Facultatif. */
		summary?: string;
		/** Décrit ce qu'ouvre le bouton, pour les lecteurs d'écran. */
		label?: string;
		children: Snippet;
	}

	let { summary, label = 'En savoir plus', children }: Props = $props();

	let open = $state(false);
</script>

<div class="info">
	<p class="row">
		{#if summary}<span class="summary">{summary}</span>{/if}
		<button
			type="button"
			class="toggle"
			aria-expanded={open}
			aria-label={label}
			onclick={() => (open = !open)}
		>
			{open ? '×' : 'ⓘ'}
		</button>
	</p>

	{#if open}
		<div class="body">{@render children()}</div>
	{/if}
</div>

<style>
	.info {
		margin: 0.5rem 0 0;
	}

	.row {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		margin: 0;
	}

	.summary {
		flex: 1;
		min-width: 0;
		color: var(--muted);
		font-size: 0.82rem;
		line-height: 1.5;
	}

	/* Une vraie cible tactile de 44 px, pas une icône de 12 px : c'est le seul
	   moyen d'atteindre le texte au pouce. */
	.toggle {
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: var(--tap);
		height: var(--tap);
		margin: calc(var(--tap) / -4) 0;
		padding: 0;
		border: none;
		background: none;
		color: var(--accent-ink);
		font-size: 1rem;
		line-height: 1;
		cursor: pointer;
	}

	.toggle:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
		border-radius: var(--r-sm);
	}

	.body {
		margin-top: 0.35rem;
		padding: 0.6rem 0.75rem;
		border-left: 3px solid var(--line);
		background: var(--surface-3);
		border-radius: 0 var(--r) var(--r) 0;
		color: var(--ink-2);
		font-size: 0.85rem;
		line-height: 1.55;
	}

	.body :global(p) {
		margin: 0 0 0.5rem;
	}

	.body :global(p:last-child) {
		margin-bottom: 0;
	}
</style>
