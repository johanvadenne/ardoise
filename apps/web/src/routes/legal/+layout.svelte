<script lang="ts">
	let { children } = $props();
</script>

<main>
	<a class="back" href="/">← Zéro</a>
	<div class="draft-notice">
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
		padding: 2rem 1.5rem 4rem;
		font-family: system-ui, sans-serif;
		line-height: 1.6;
	}

	.back {
		color: #666;
		text-decoration: none;
		font-size: 0.9rem;
	}

	.draft-notice {
		margin: 1.5rem 0 2rem;
		padding: 0.9rem 1.1rem;
		background: #fff8e1;
		border: 1px solid #f0c14b;
		border-radius: 0.5rem;
		font-size: 0.85rem;
		color: #6b5500;
	}

	.draft-notice code {
		background: rgba(0, 0, 0, 0.08);
		padding: 0.05rem 0.3rem;
		border-radius: 0.2rem;
	}

	:global(main :is(h1, h2)) {
		margin-top: 2rem;
	}

	:global(main h1) {
		margin-top: 0;
	}

	:global(main :is(ul, ol)) {
		padding-left: 1.3rem;
	}

	:global(main .placeholder) {
		background: #fdf0f0;
		border: 1px dashed #d99;
		border-radius: 0.3rem;
		padding: 0.05rem 0.4rem;
		font-style: italic;
		color: #a33;
	}
</style>
