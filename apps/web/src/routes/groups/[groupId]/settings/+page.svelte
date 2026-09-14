<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import type { SerializedProjections } from '@zero/core';
	import { deleteGroup } from '$lib/api-client.js';
	import { clearLocalGroupData } from '$lib/db.js';
	import { downloadTextFile, projectionsToExportJson } from '$lib/export.js';
	import { loadCachedProjections } from '$lib/replay.js';
	import { forgetSession, getSession, type GroupSession } from '$lib/session.js';

	const groupId = page.params.groupId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let confirmingDelete = $state(false);
	let exported = $state(false);
	let deleting = $state(false);
	let error = $state<string | null>(null);

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadCachedProjections(groupId);
	});

	function handleExportJson() {
		if (!projections) return;
		downloadTextFile('zero-export.json', projectionsToExportJson(projections), 'application/json');
		exported = true;
	}

	async function handleDelete() {
		if (!session) return;
		if (
			!confirm(
				`Supprimer définitivement le groupe « ${projections?.groups[0]?.name ?? ''} » ? Cette action est irréversible pour tous les membres et ne peut pas être annulée.`,
			)
		) {
			return;
		}

		deleting = true;
		error = null;
		try {
			await deleteGroup(groupId, session.deviceToken);
			await clearLocalGroupData(groupId);
			forgetSession(groupId);
			await goto('/');
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de supprimer le groupe pour le moment.';
			deleting = false;
		}
	}
</script>

<svelte:head>
	<title>Paramètres — Zéro</title>
</svelte:head>

<main>
	<a class="back" href="/groups/{groupId}">← Retour</a>
	<h1>Paramètres du groupe</h1>

	<section>
		<h2>Vos données</h2>
		<p>
			Exportez à tout moment l'intégralité des données du groupe (membres, dépenses, soldes,
			historique) dans un fichier JSON que vous pouvez conserver ou réimporter ailleurs.
		</p>
		<button class="secondary" onclick={handleExportJson}>Exporter tout en JSON</button>
	</section>

	<section class="danger-zone">
		<h2>Zone dangereuse</h2>
		{#if error}
			<p class="error">{error}</p>
		{/if}

		{#if !confirmingDelete}
			<button class="danger" onclick={() => (confirmingDelete = true)}>Supprimer ce groupe</button>
		{:else}
			<div class="danger-panel">
				<p>
					Cette suppression est <strong>réelle et définitive</strong> : toutes les dépenses, tous
					les soldes et tout l'historique du groupe seront effacés pour tous les membres, sans
					possibilité de récupération.
				</p>
				<p>Nous vous recommandons d'exporter vos données avant de continuer.</p>
				<div class="actions">
					<button class="secondary" onclick={handleExportJson}>
						{exported ? 'Exporté ✓ — exporter à nouveau' : "Exporter d'abord"}
					</button>
					<button class="danger" onclick={handleDelete} disabled={deleting}>
						{deleting ? 'Suppression…' : 'Confirmer la suppression définitive'}
					</button>
					<button class="link-button" onclick={() => (confirmingDelete = false)} disabled={deleting}>
						Annuler
					</button>
				</div>
			</div>
		{/if}
	</section>
</main>

<style>
	main {
		max-width: 32rem;
		margin: 0 auto;
		padding: 2rem 1.5rem;
		font-family: system-ui, sans-serif;
	}

	.back {
		color: #666;
		text-decoration: none;
		font-size: 0.9rem;
	}

	section {
		margin-top: 2rem;
	}

	p {
		color: #444;
		font-size: 0.9rem;
	}

	.error {
		color: #b00020;
	}

	.danger-zone {
		border: 1px solid #f0c1c1;
		border-radius: 0.6rem;
		padding: 1rem 1.2rem;
		background: #fff7f7;
	}

	.danger-panel {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
		align-items: center;
		margin-top: 0.5rem;
	}

	.link-button {
		background: none;
		border: none;
		padding: 0;
		color: #666;
		font-size: 0.9rem;
		cursor: pointer;
	}

	button {
		padding: 0.6rem 1.2rem;
		background: #111;
		color: #fff;
		border: none;
		border-radius: 0.5rem;
		font-size: 1rem;
		cursor: pointer;
	}

	button.secondary {
		background: transparent;
		color: #111;
		border: 1px solid #ccc;
	}

	button.danger {
		background: #b00020;
		color: #fff;
	}

	button:disabled {
		opacity: 0.6;
		cursor: default;
	}
</style>
