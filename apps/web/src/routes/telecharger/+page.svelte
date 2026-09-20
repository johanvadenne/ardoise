<script lang="ts">
	import { onMount } from 'svelte';
	import { APK_URL, APK_VERSION } from '$lib/apk.js';

	let isAndroid = $state(false);

	onMount(() => {
		isAndroid = /Android/i.test(navigator.userAgent);
	});
</script>

<svelte:head>
	<title>Installer Ardoise · Ardoise</title>
</svelte:head>

<main class="page">
	<a class="back" href="/">Ardoise</a>

	<h1>Installer sur Android</h1>
	<p class="lede">Version {APK_VERSION}</p>

	<a class="btn btn-accent btn-block" href={APK_URL} download>Télécharger l'application</a>

	{#if !isAndroid}
		<p class="hint">Ce fichier ne s'installe que sur Android.</p>
	{/if}

	<div class="section-head"><h2>Comment faire</h2></div>
	<ol class="steps card">
		<li>Ouvrez le fichier téléchargé.</li>
		<li>
			Android demandera l'autorisation d'installer depuis cette source. C'est normal : Ardoise n'est
			pas distribué par le Play Store.
		</li>
		<li>Acceptez la demande de notifications au premier lancement.</li>
	</ol>

	<div class="section-head"><h2>Faut-il vraiment l'installer ?</h2></div>
	<section class="card block">
		<p>
			Pas forcément. Depuis Chrome, le menu <strong>« Installer l'application »</strong> pose la même
			icône sur votre écran d'accueil, sans passer par un fichier ni par un avertissement.
		</p>
		<p>
			Les deux ouvrent exactement la même application. La différence : l'APK se met à jour quand vous
			en réinstallez un, la version installée depuis Chrome se met à jour toute seule.
		</p>
	</section>
</main>

<style>
	.back {
		display: inline-flex;
		align-items: center;
		min-height: var(--tap);
		color: var(--muted);
		font-size: 0.9rem;
		text-decoration: none;
	}

	.back:hover {
		color: var(--ink);
	}

	.steps {
		list-style: decimal;
		margin: 0;
		padding: 1rem 1rem 1rem 2.25rem;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		color: var(--ink-2);
		font-size: 0.9rem;
		line-height: 1.5;
	}

	.block {
		padding: 1.1rem;
	}

	.block p {
		margin: 0 0 0.9rem;
		color: var(--ink-2);
		font-size: 0.9rem;
		line-height: 1.55;
	}

	.block p:last-child {
		margin-bottom: 0;
	}
</style>
