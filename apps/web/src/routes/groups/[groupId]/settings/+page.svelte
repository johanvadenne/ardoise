<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import type { SerializedProjections } from '@zero/core';
	import { deleteGroup } from '$lib/api-client.js';
	import { clearLocalGroupData } from '$lib/db.js';
	import { downloadTextFile, projectionsToExportJson } from '$lib/export.js';
	import { loadProjections } from '$lib/replay.js';
	import { forgetSession, getSession, type GroupSession } from '$lib/session.js';

	const groupId = page.params.groupId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let confirmingDelete = $state(false);
	let typedName = $state('');
	let exported = $state(false);
	let deleting = $state(false);
	let error = $state<string | null>(null);

	const groupName = $derived(projections?.groups[0]?.name ?? '');
	// Une suppression irréversible pour tous les membres du groupe ne doit pas
	// pouvoir être déclenchée par un double-tap malheureux : recopier le nom
	// est le seul geste de l'application qui demande une intention explicite.
	const nameMatches = $derived(
		typedName.trim().toLowerCase() === groupName.trim().toLowerCase() && groupName !== '',
	);

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
	});

	function handleExportJson() {
		if (!projections) return;
		downloadTextFile('zero-export.json', projectionsToExportJson(projections), 'application/json');
		exported = true;
	}

	async function handleDelete() {
		if (!session || !nameMatches) return;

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
	<title>Paramètres · Ardoise</title>
</svelte:head>

<main class="page">
	<h1>Paramètres et données</h1>
	<p class="lede">{groupName}</p>

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	<div class="section-head"><h2>Vos données</h2></div>
	<section class="card block">
		<p>
			Exportez à tout moment l'intégralité du groupe (membres, dépenses, soldes et historique) dans
			un fichier JSON que vous gardez ou réimportez ailleurs. Cet export n'est jamais restreint, quel
			que soit votre abonnement.
		</p>
		<button class="btn btn-secondary" onclick={handleExportJson}>
			{exported ? 'Exporté ✓, recommencer' : 'Exporter tout en JSON'}
		</button>
	</section>

	<div class="section-head"><h2>Zone dangereuse</h2></div>
	<section class="card block danger-zone">
		{#if !confirmingDelete}
			<p>
				Supprimer le groupe efface réellement le journal d'événements côté serveur, les
				justificatifs et l'abonnement. Pour tout le monde, définitivement.
			</p>
			<button class="btn btn-danger" onclick={() => (confirmingDelete = true)}>
				Supprimer ce groupe
			</button>
		{:else}
			<p class="warn">
				Cette suppression est <strong>réelle et définitive</strong> : toutes les dépenses, tous les
				soldes et tout l'historique seront effacés pour tous les membres, sans récupération
				possible.
			</p>

			<button class="btn btn-secondary export-first" onclick={handleExportJson}>
				{exported ? 'Exporté ✓, exporter à nouveau' : "Exporter mes données d'abord"}
			</button>

			<label class="field confirm-field">
				Pour confirmer, recopiez le nom du groupe : <strong>{groupName}</strong>
				<input type="text" bind:value={typedName} autocomplete="off" placeholder={groupName} />
			</label>

			<div class="actions">
				<button
					class="btn btn-danger-solid"
					onclick={handleDelete}
					disabled={deleting || !nameMatches}
				>
					{deleting ? 'Suppression…' : 'Supprimer définitivement'}
				</button>
				<button
					class="btn btn-ghost"
					onclick={() => {
						confirmingDelete = false;
						typedName = '';
					}}
					disabled={deleting}
				>
					Annuler
				</button>
			</div>
		{/if}
	</section>

	<nav class="legal" aria-label="Informations légales">
		<a href="/legal/mentions-legales">Mentions légales</a>
		<a href="/legal/cgu">CGU</a>
		<a href="/legal/cgv">CGV</a>
		<a href="/legal/confidentialite">Confidentialité</a>
	</nav>
</main>

<style>
	.legal {
		display: flex;
		flex-wrap: wrap;
		gap: 1rem;
		justify-content: center;
		margin-top: 2rem;
		padding-top: 1.25rem;
		border-top: 1px solid var(--line);
	}

	.legal a {
		color: var(--muted);
		font-size: 0.85rem;
		text-decoration: none;
	}

	.legal a:hover {
		color: var(--ink);
		text-decoration: underline;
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

	.danger-zone {
		border-color: var(--danger);
	}

	.warn {
		padding: 0.7rem 0.85rem;
		background: var(--danger-soft);
		border-radius: var(--r);
		color: var(--danger);
	}

	.export-first {
		margin-bottom: 1rem;
	}

	.confirm-field {
		margin-bottom: 1rem;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
</style>
