<script lang="ts">
	import type { Snippet } from 'svelte';

	/**
	 * Une boîte de dialogue, bâtie sur `<dialog>` natif.
	 *
	 * Les formulaires qui s'ajoutaient sous la liste posaient trois problèmes à
	 * la fois : ils poussaient le contenu vers le bas, on ne voyait pas toujours
	 * qu'un formulaire venait de s'ouvrir, et sur un téléphone ils apparaissaient
	 * hors de l'écran. Une boîte de dialogue règle les trois d'un coup.
	 *
	 * `<dialog>` avec `showModal()` plutôt qu'un `<div>` positionné : on obtient
	 * gratuitement le piégeage du focus, la fermeture par Échap, l'inertie du
	 * reste de la page pour les lecteurs d'écran, et le rendu au-dessus de tout
	 * sans bagarre de `z-index`. Refaire ça à la main se fait toujours mal.
	 */
	interface Props {
		open: boolean;
		title: string;
		/** Appelée à toute fermeture : croix, Échap, clic sur le fond. */
		onclose: () => void;
		children: Snippet;
		/** Pied de page facultatif — les boutons d'action. */
		footer?: Snippet;
	}

	let { open, title, onclose, children, footer }: Props = $props();

	let dialog = $state<HTMLDialogElement | null>(null);

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) dialog.showModal();
		if (!open && dialog.open) dialog.close();
	});

	/**
	 * Un clic sur le fond ferme. `<dialog>` ne distingue pas le fond du contenu :
	 * l'événement vise l'élément `<dialog>` lui-même quand on clique à côté du
	 * panneau, et un descendant sinon.
	 */
	function handleBackdrop(event: MouseEvent) {
		if (event.target === dialog) onclose();
	}
</script>

<dialog bind:this={dialog} onclose={onclose} onclick={handleBackdrop} aria-label={title}>
	<div class="panel">
		<header>
			<h2>{title}</h2>
			<button type="button" class="btn-icon" aria-label="Fermer" onclick={onclose}>×</button>
		</header>

		<div class="body">
			{@render children()}
		</div>

		{#if footer}
			<footer>{@render footer()}</footer>
		{/if}
	</div>
</dialog>

<style>
	dialog {
		border: none;
		background: none;
		padding: 0;
		max-width: none;
		max-height: none;
		width: 100%;
		height: 100%;
		color: var(--ink);
	}

	dialog::backdrop {
		background: rgb(0 0 0 / 0.45);
	}

	.panel {
		position: absolute;
		left: 50%;
		bottom: 0;
		transform: translateX(-50%);
		width: min(34rem, 100%);
		max-height: 92vh;
		display: flex;
		flex-direction: column;
		background: var(--surface);
		border: 1px solid var(--line);
		/* Collée en bas sur téléphone, arrondie en haut seulement : c'est la
		   forme qu'on attend d'une feuille qui monte, et elle reste à portée du
		   pouce. Centrée sur grand écran, voir plus bas. */
		border-radius: var(--r-lg) var(--r-lg) 0 0;
		box-shadow: var(--shadow-2, 0 -8px 32px rgb(0 0 0 / 0.18));
	}

	header {
		display: flex;
		align-items: center;
		gap: 1rem;
		padding: 0.9rem 1rem;
		border-bottom: 1px solid var(--line);
	}

	h2 {
		flex: 1;
		min-width: 0;
		margin: 0;
		font-size: 1rem;
		font-weight: 700;
	}

	.body {
		padding: 1rem;
		overflow-y: auto;
	}

	footer {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		padding: 0.85rem 1rem;
		border-top: 1px solid var(--line);
		background: var(--surface-3);
	}

	@media (min-width: 40rem) {
		.panel {
			top: 50%;
			bottom: auto;
			transform: translate(-50%, -50%);
			border-radius: var(--r-lg);
			max-height: 85vh;
		}
	}
</style>
