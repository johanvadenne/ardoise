<script lang="ts">
	import { onMount } from 'svelte';
	import Modal from './Modal.svelte';
	import {
		isInstalled,
		isIosSafari,
		type BeforeInstallPromptEvent,
		type InstallAvailability,
	} from '$lib/install.js';

	let { compact = false }: { compact?: boolean } = $props();

	let availability = $state<InstallAvailability>('unavailable');
	let deferred: BeforeInstallPromptEvent | null = null;
	let showIosHelp = $state(false);

	onMount(() => {
		// Déjà installée : ne rien proposer. Un bouton « Installer » dans une
		// application installée est au mieux inutile, au pire inquiétant.
		if (isInstalled()) return;

		if (isIosSafari()) {
			availability = 'manual';
			return;
		}

		// Chrome et Edge : on retient l'événement. `preventDefault` empêche la
		// bannière automatique du navigateur, qui apparaît n'importe quand et
		// que beaucoup de gens rejettent par réflexe — un refus que Chrome
		// retient ensuite plusieurs mois.
		const onPrompt = (event: Event) => {
			event.preventDefault();
			deferred = event as BeforeInstallPromptEvent;
			availability = 'prompt';
		};
		window.addEventListener('beforeinstallprompt', onPrompt);

		// Installée pendant la session : le bouton disparaît sans rechargement.
		const onInstalled = () => {
			availability = 'unavailable';
			deferred = null;
		};
		window.addEventListener('appinstalled', onInstalled);

		return () => {
			window.removeEventListener('beforeinstallprompt', onPrompt);
			window.removeEventListener('appinstalled', onInstalled);
		};
	});

	async function install() {
		if (availability === 'manual') {
			showIosHelp = true;
			return;
		}
		if (!deferred) return;
		await deferred.prompt();
		const { outcome } = await deferred.userChoice;
		// L'événement ne se rejoue pas : une fois consommé, il faut attendre
		// que le navigateur le réémette de lui-même.
		deferred = null;
		if (outcome === 'accepted') availability = 'unavailable';
	}
</script>

{#if availability !== 'unavailable'}
	<button
		class="btn btn-secondary"
		class:btn-block={!compact}
		class:btn-sm={compact}
		onclick={install}
	>
		<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
			<path
				d="M8 2v8m0 0L5 7m3 3 3-3M3 12.5h10"
				fill="none"
				stroke="currentColor"
				stroke-width="1.6"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
		</svg>
		Installer l'application
	</button>
{/if}

<Modal open={showIosHelp} title="Installer sur l'écran d'accueil" onclose={() => (showIosHelp = false)}>
	<p class="lede">
		Sur iPhone et iPad, c'est Safari qui installe, en deux gestes :
	</p>
	<ol class="steps">
		<li>Touchez le bouton <strong>Partager</strong> en bas de l'écran (le carré avec une flèche vers le haut).</li>
		<li>Faites défiler, puis choisissez <strong>« Sur l'écran d'accueil »</strong>.</li>
	</ol>
	<p class="note">
		Ardoise s'ouvrira ensuite comme n'importe quelle application, en plein écran et hors ligne.
	</p>

	{#snippet footer()}
		<button class="btn btn-ghost" type="button" onclick={() => (showIosHelp = false)}>Fermer</button>
	{/snippet}
</Modal>

<style>
	button svg {
		margin-right: 0.4rem;
		vertical-align: -0.15em;
	}

	.steps {
		margin: 0.75rem 0 0;
		padding-left: 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		color: var(--ink-2);
		line-height: 1.5;
	}

	.note {
		margin-top: 1rem;
		font-size: 0.85rem;
		color: var(--muted);
	}
</style>
