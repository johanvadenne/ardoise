<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { gateSplitProfiles, splitInputFromJSON, type SerializedProjections } from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import SplitModePicker from '$lib/components/SplitModePicker.svelte';
	import {
		createSplitProfile,
		deleteSplitProfile,
		setDefaultSplitProfile,
		updateSplitProfile,
	} from '$lib/commands/split-profiles.js';
	import { formStateToSplitInput, splitInputToFormState, type SplitFormState } from '$lib/split-form.js';
	import { loadCachedProjections, replayGroup } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';
	import { getCachedSubscription } from '$lib/subscription.js';

	const groupId = page.params.groupId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);

	const members = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const memberIds = $derived(members.map((m) => m.memberId));
	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const defaultProfileId = $derived(projections?.groups[0]?.defaultSplitProfileId);

	let editingProfileId = $state<string | null>(null);
	let name = $state('');
	let formState = $state<SplitFormState>(splitInputToFormState(null, []));
	let saving = $state(false);
	let error = $state<string | null>(null);

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {
			// Offline is expected — the change is already visible locally.
		});
	}

	function startCreate() {
		editingProfileId = null;
		name = '';
		formState = splitInputToFormState(null, memberIds);
		error = null;
	}

	function startEdit(profileId: string) {
		const profile = projections?.splitProfiles.find((p) => p.profileId === profileId);
		if (!profile) return;
		editingProfileId = profileId;
		name = profile.name;
		formState = splitInputToFormState(splitInputFromJSON(profile.definition), memberIds);
		error = null;
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadCachedProjections(groupId);
		startCreate();
	});

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		error = null;

		const splitInput = formStateToSplitInput(formState, memberIds);
		if (!name.trim() || !splitInput) {
			error = 'Donnez un nom et sélectionnez au moins un membre.';
			return;
		}

		// Seule la création est réservée aux groupes premium (section 8) — un
		// profil déjà existant reste modifiable même si l'abonnement a expiré.
		if (!editingProfileId) {
			const lock = gateSplitProfiles(await getCachedSubscription(groupId), new Date());
			if (lock.locked) {
				error = lock.reason ?? 'Fonction réservée aux groupes premium.';
				return;
			}
		}

		saving = true;
		try {
			if (editingProfileId) {
				await updateSplitProfile(groupId, editingProfileId, name.trim(), splitInput);
			} else {
				await createSplitProfile(groupId, name.trim(), splitInput);
			}
			projections = await replayGroup(groupId);
			syncInBackground();
			startCreate();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Une erreur est survenue.';
		} finally {
			saving = false;
		}
	}

	async function handleDelete(profileId: string) {
		if (!confirm('Supprimer ce profil ?')) return;
		await deleteSplitProfile(groupId, profileId);
		projections = await replayGroup(groupId);
		syncInBackground();
		if (editingProfileId === profileId) startCreate();
	}

	async function handleSetDefault(profileId: string) {
		await setDefaultSplitProfile(groupId, profileId);
		projections = await replayGroup(groupId);
		syncInBackground();
	}
</script>

<svelte:head>
	<title>Profils de répartition — Zéro</title>
</svelte:head>

<main>
	<a class="back" href="/groups/{groupId}">← Retour</a>
	<h1>Profils de répartition</h1>

	<ul class="profiles">
		{#each projections?.splitProfiles ?? [] as profile (profile.profileId)}
			<li>
				<div class="profile-name">
					<span>{profile.name}</span>
					{#if defaultProfileId === profile.profileId}
						<span class="badge">par défaut</span>
					{/if}
				</div>
				<div class="profile-actions">
					<button class="link-button" onclick={() => startEdit(profile.profileId)}>Modifier</button>
					{#if defaultProfileId !== profile.profileId}
						<button class="link-button" onclick={() => handleSetDefault(profile.profileId)}>
							Par défaut
						</button>
					{/if}
					<button class="link-button danger" onclick={() => handleDelete(profile.profileId)}>
						Supprimer
					</button>
				</div>
			</li>
		{:else}
			<li class="empty">
			Aucun profil pour l'instant — utile si vous répartissez souvent les dépenses autrement qu'à parts égales.
		</li>
		{/each}
	</ul>

	<h2>{editingProfileId ? 'Modifier le profil' : 'Nouveau profil'}</h2>
	<form onsubmit={handleSubmit}>
		<label>
			Nom
			<input type="text" bind:value={name} placeholder="Courses 40/40/20" required />
		</label>

		<SplitModePicker {members} {currency} bind:formState />

		{#if error}
			<p class="error">{error}</p>
		{/if}

		<div class="form-actions">
			<button type="submit" disabled={saving}>
				{saving ? 'Enregistrement…' : editingProfileId ? 'Enregistrer' : 'Créer'}
			</button>
			{#if editingProfileId}
				<button type="button" class="secondary" onclick={startCreate}>Annuler</button>
			{/if}
		</div>
	</form>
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

	.profiles {
		list-style: none;
		padding: 0;
		margin: 1rem 0 2rem;
	}

	.profiles li {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 0.6rem 0;
		border-bottom: 1px solid #eee;
	}

	.profiles li.empty {
		color: #666;
		font-size: 0.9rem;
	}

	.profile-name {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.badge {
		font-size: 0.75rem;
		color: #157a3d;
		border: 1px solid #157a3d;
		border-radius: 1rem;
		padding: 0.1rem 0.5rem;
	}

	.profile-actions {
		display: flex;
		gap: 0.75rem;
	}

	.link-button {
		background: none;
		border: none;
		padding: 0;
		color: #666;
		font-size: 0.85rem;
		cursor: pointer;
	}

	.link-button.danger {
		color: #b00020;
	}

	form {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	label {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		font-size: 0.9rem;
	}

	input {
		padding: 0.5rem 0.6rem;
		border: 1px solid #ccc;
		border-radius: 0.4rem;
		font-size: 1rem;
	}

	.form-actions {
		display: flex;
		gap: 0.5rem;
	}

	.error {
		color: #b00020;
		font-size: 0.9rem;
	}

	button[type='submit'] {
		padding: 0.6rem 1.2rem;
		background: #111;
		color: #fff;
		border: none;
		border-radius: 0.5rem;
		font-size: 1rem;
		cursor: pointer;
	}

	button.secondary {
		padding: 0.6rem 1.2rem;
		background: transparent;
		border: 1px solid #ccc;
		border-radius: 0.5rem;
		font-size: 1rem;
		cursor: pointer;
	}

	button:disabled {
		opacity: 0.6;
		cursor: default;
	}
</style>
