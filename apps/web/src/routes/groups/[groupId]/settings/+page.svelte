<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import type { SerializedProjections } from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import { createRecoveryKey, deleteGroup } from '$lib/api-client.js';
	import InfoHint from '$lib/components/InfoHint.svelte';
	import { clearLocalGroupData } from '$lib/db.js';
	import { downloadTextFile, projectionsToExportJson } from '$lib/export.js';
	import { GROUP_KINDS } from '$lib/group-kinds.js';
	import { setGroupKind } from '$lib/commands/groups.js';
	import { loadProjections } from '$lib/replay.js';
	import { forgetSession, getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let confirmingDelete = $state(false);
	let typedName = $state('');
	let exported = $state(false);
	let deleting = $state(false);
	let error = $state<string | null>(null);

	// La clé n'est montrée qu'une fois, le temps de la ranger : elle n'est
	// jamais conservée par l'application, seulement par vous.
	let recoveryLink = $state<string | null>(null);
	let recoveryBusy = $state(false);
	let recoveryCopied = $state(false);

	async function handleRecoveryKey() {
		if (!session) return;
		recoveryBusy = true;
		error = null;
		try {
			const { token } = await createRecoveryKey(groupId, session.deviceToken);
			recoveryLink = `${location.origin}/join/${token}`;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de créer la clé de secours.';
		} finally {
			recoveryBusy = false;
		}
	}

	async function copyRecoveryKey() {
		if (!recoveryLink) return;
		await navigator.clipboard.writeText(recoveryLink);
		recoveryCopied = true;
		setTimeout(() => (recoveryCopied = false), 2000);
	}

	const groupName = $derived(projections?.groups[0]?.name ?? '');
	const groupKind = $derived(projections?.groups[0]?.kind ?? '');
	let savingKind = $state(false);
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

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {
			// Hors ligne : le réglage est déjà visible en local.
		});
	}

	async function handleKindChange(event: Event) {
		const kind = (event.currentTarget as HTMLSelectElement).value;
		savingKind = true;
		error = null;
		try {
			await setGroupKind(groupId, kind);
			projections = await loadProjections(groupId);
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’enregistrer ce réglage.';
		} finally {
			savingKind = false;
		}
	}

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

	<div class="section-head"><h2>Type de groupe</h2></div>
	<section class="card block">
		<p>Une étiquette pour vous y retrouver entre plusieurs groupes.</p>
		<label class="field kind-field">
			<span class="sr-only">Type de groupe</span>
			<select value={groupKind} onchange={handleKindChange} disabled={savingKind}>
				<option value="">Sans type</option>
				{#each GROUP_KINDS as option (option.id)}
					<option value={option.id}>{option.emoji} {option.label}</option>
				{/each}
			</select>
		</label>
	</section>

	<div class="section-head"><h2>Vos données</h2></div>
	<section class="card block">
		<p>Tout le groupe dans un fichier, à tout moment.</p>
		<InfoHint label="Ce que contient l'export">
			<p>Membres, dépenses, soldes et historique, en JSON.</p>
			<p>Jamais restreint, quel que soit votre abonnement.</p>
		</InfoHint>
		<button class="btn btn-secondary" onclick={handleExportJson}>
			{exported ? 'Exporté ✓, recommencer' : 'Exporter tout en JSON'}
		</button>
	</section>

	<div class="section-head"><h2>Clé de secours</h2></div>
	<section class="card block">
		<p>Elle rouvre ce groupe si vous perdez votre téléphone.</p>
		<InfoHint label="Pourquoi une clé de secours">
			<p>
				L'accès à un groupe tient à un jeton rangé dans ce navigateur. Le vider ou perdre
				l'appareil, et l'accès est perdu : les données restent sur le serveur, mais plus personne
				ne les atteint.
			</p>
			<p>
				À plusieurs, un autre membre peut vous réinviter. Seul, il n'y a aucun recours — d'où cette
				clé.
			</p>
			<p>Elle ne fait entrer que <strong>vous</strong>, jamais sous l'identité d'un autre membre.</p>
		</InfoHint>

		{#if recoveryLink}
			<p class="recovery-link">{recoveryLink}</p>
			<div class="actions">
				<button class="btn btn-accent" onclick={copyRecoveryKey}>
					{recoveryCopied ? 'Copié ✓' : 'Copier la clé'}
				</button>
			</div>
			<p class="warn-inline">
				Rangez-la maintenant, dans un gestionnaire de mots de passe. Elle ne sera plus réaffichée.
			</p>
		{:else}
			<button class="btn btn-secondary" onclick={handleRecoveryKey} disabled={recoveryBusy}>
				{recoveryBusy ? 'Génération…' : 'Créer ma clé de secours'}
			</button>
		{/if}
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
	.recovery-link {
		background: var(--surface-3);
		border-radius: var(--r);
		padding: 0.6rem 0.75rem;
		font-size: 0.8rem;
		word-break: break-all;
		margin: 0.75rem 0;
	}

	.warn-inline {
		margin-top: 0.75rem;
		font-size: 0.85rem;
		color: var(--danger);
	}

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
