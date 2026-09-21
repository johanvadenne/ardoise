<script lang="ts">
	import '../app.css';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import favicon from '$lib/assets/favicon.svg';
	import { onMount } from 'svelte';
	import { initSentry } from '$lib/sentry.js';
	import { onFcmNotificationReceivedInForeground, onFcmNotificationTapped } from '$lib/push-fcm.js';
	import { onDeepLinkOpened } from '$lib/deep-links.js';

	initSentry();

	onMount(async () => {
		// Équivalent, côté application Android, du `notificationclick` de
		// `service-worker.ts` — une seule fois pour toute la session, ici et pas
		// dans la mise en page d'un groupe : une notification peut concerner
		// n'importe lequel, et cette mise en page racine ne se démonte jamais.
		onFcmNotificationTapped((url) => void goto(url));
		// Sans quoi une notification reçue pendant que l'application est déjà
		// ouverte ne s'affiche jamais — comportement par défaut d'Android, pas
		// une panne. Voir `push-fcm.ts`.
		onFcmNotificationReceivedInForeground();
		// Rejoindre un groupe en touchant un lien d'invitation ou en scannant
		// son QR code, application déjà ouverte ou non. Voir `deep-links.ts`.
		onDeepLinkOpened((path) => void goto(path));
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
		//
		// `service-worker.js`, pas `sw.js` : c'est le nom que produit SvelteKit
		// pour `src/service-worker.ts`, condition pour que ce fichier soit compilé
		// et groupé avant que workbox n'y injecte le manifeste de cache. Voir
		// `src/service-worker.ts` pour un second bug, plus grave, corrigé au même
		// endroit — le gestionnaire `push` n'était jamais chargé.
		if (!('serviceWorker' in navigator)) return;
		try {
			await navigator.serviceWorker.register('/service-worker.js', { scope: '/' });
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
