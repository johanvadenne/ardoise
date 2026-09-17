<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import favicon from '$lib/assets/favicon.svg';
	import { onMount } from 'svelte';
	import { initSentry } from '$lib/sentry.js';

	initSentry();

	onMount(async () => {
		// Le service worker était **engendré mais jamais enregistré** : le greffon
		// PWA produisait `sw.js` et `registerSW.js`, et rien dans la page ne les
		// appelait. Conséquences invisibles mais réelles : aucun cache hors ligne,
		// et surtout `navigator.serviceWorker.ready` qui ne se résolvait jamais —
		// l'activation des notifications restait bloquée sur « Activation… »
		// indéfiniment, sans erreur.
		//
		// On enregistre nous-mêmes plutôt que de compter sur l'injection
		// automatique : une ligne explicite vaut mieux qu'un mécanisme qu'on
		// croit actif. La mise à jour automatique continue de venir du service
		// worker lui-même, qui appelle `skipWaiting()` et `clientsClaim()`.
		if (!('serviceWorker' in navigator)) return;
		try {
			await navigator.serviceWorker.register('/sw.js', { scope: '/' });
		} catch {
			// Un enregistrement refusé (contexte non sécurisé, réglage du
			// navigateur) ne doit rien casser : l'application marche sans.
		}
	});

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
