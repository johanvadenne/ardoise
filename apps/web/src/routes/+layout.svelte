<script lang="ts">
	import favicon from '$lib/assets/favicon.svg';
	import { initSentry } from '$lib/sentry.js';

	initSentry();

	let { children } = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

{@render children()}

<footer>
	<a href="/legal/mentions-legales">Mentions légales</a>
	<a href="/legal/cgu">CGU</a>
	<a href="/legal/cgv">CGV</a>
	<a href="/legal/confidentialite">Confidentialité</a>
</footer>

<style>
	footer {
		max-width: 32rem;
		margin: 0 auto;
		padding: 1.5rem;
		display: flex;
		flex-wrap: wrap;
		gap: 1rem;
		justify-content: center;
		font-family: system-ui, sans-serif;
		font-size: 0.8rem;
	}

	footer a {
		color: #666;
		text-decoration: none;
	}
</style>
