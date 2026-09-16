<script lang="ts">
	let { children } = $props();
</script>

<main>
	<a class="back" href="/">
		<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
			<path
				d="M10 3 5 8l5 5"
				fill="none"
				stroke="currentColor"
				stroke-width="1.75"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
		</svg>
		Ardoise
	</a>

	<div class="alert alert-warn draft-notice">
		<strong>Brouillon — ne pas publier en l'état.</strong> Ce document est un point de départ structurel.
		Les passages marqués <code>[À REMPLIR]</code> doivent être complétés avec les informations réelles de
		l'éditeur, et l'ensemble doit être relu par un professionnel du droit avant toute mise en ligne.
	</div>

	{@render children()}
</main>

<style>
	main {
		max-width: 40rem;
		margin: 0 auto;
		padding: 1.25rem 1rem 4rem;
		line-height: 1.6;
	}

	.back {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		min-height: var(--tap);
		margin-left: -0.25rem;
		padding-inline: 0.25rem;
		color: var(--muted);
		font-size: 0.9rem;
		text-decoration: none;
	}

	.back:hover {
		color: var(--ink);
	}

	.draft-notice {
		margin: 0.5rem 0 2rem;
		font-size: 0.85rem;
	}

	.draft-notice code {
		background: rgb(0 0 0 / 0.08);
		padding: 0.05rem 0.3rem;
		border-radius: var(--r-sm);
	}

	:global(main :is(h1, h2)) {
		margin-top: 2rem;
	}

	:global(main h1) {
		margin-top: 0;
		font-size: 1.5rem;
	}

	:global(main :is(ul, ol)) {
		padding-left: 1.3rem;
	}

	:global(main .placeholder) {
		background: var(--danger-soft);
		border: 1px dashed var(--danger);
		border-radius: var(--r-sm);
		padding: 0.05rem 0.4rem;
		font-style: italic;
		color: var(--danger);
	}
</style>
