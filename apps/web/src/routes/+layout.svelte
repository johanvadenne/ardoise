<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import favicon from '$lib/assets/favicon.svg';
	import { initSentry } from '$lib/sentry.js';

	initSentry();

	let { children } = $props();

	// Dans un groupe, la barre d'onglets occupe déjà le bas de l'écran : un pied
	// de page légal glissé dessous serait recouvert par elle. Les mêmes liens
	// sont alors accessibles depuis l'onglet « Plus ».
	const inGroup = $derived(/^\/groups\/[^/]+/.test(page.url.pathname));
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

{@render children()}

{#if !inGroup}
	<footer>
		<a href="/legal/mentions-legales">Mentions légales</a>
		<a href="/legal/cgu">CGU</a>
		<a href="/legal/cgv">CGV</a>
		<a href="/legal/confidentialite">Confidentialité</a>
	</footer>
{/if}

<style>
	footer {
		max-width: 34rem;
		margin: 0 auto;
		padding: 1.5rem 1rem;
		display: flex;
		flex-wrap: wrap;
		gap: 1rem;
		justify-content: center;
		font-size: 0.75rem;
	}

	footer a {
		color: var(--faint);
		text-decoration: none;
	}

	footer a:hover {
		color: var(--ink);
		text-decoration: underline;
	}
</style>
