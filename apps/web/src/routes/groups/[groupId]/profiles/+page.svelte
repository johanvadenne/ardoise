<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import {
		gateSplitProfiles,
		splitInputFromJSON,
		weightsOn,
		type SerializedProjections,
	} from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import PremiumBadge from '$lib/components/PremiumBadge.svelte';
	import InfoHint from '$lib/components/InfoHint.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import SplitModePicker from '$lib/components/SplitModePicker.svelte';
	import {
		createSplitProfile,
		deleteSplitProfile,
		setDefaultSplitProfile,
		updateSplitProfile,
	} from '$lib/commands/split-profiles.js';
	import { formStateToSplitInput, splitInputToFormState, type SplitFormState } from '$lib/split-form.js';
	import { loadProjections, replayGroup } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';
	import { ensureEntitled } from '$lib/gate.js';
	import { getCachedSubscription, isGroupEntitled } from '$lib/subscription.js';

	const groupId = page.params.groupId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);

	const members = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const memberIds = $derived(members.map((m) => m.memberId));
	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const defaultProfileId = $derived(projections?.groups[0]?.defaultSplitProfileId);
	const profiles = $derived(projections?.splitProfiles ?? []);

	/**
	 * Un profil « au prorata » (V2, lot B1) ne fige pas de poids : il retient
	 * **qui** participe, et les poids sont re-résolus à la date de chaque
	 * dépense qui l'utilise. Ce que l'on montre ici, ce sont donc les poids
	 * d'aujourd'hui — un aperçu, pas un enregistrement.
	 *
	 * C'est ce qui rend l'application au seul profil possible : on peut avoir un
	 * profil « Courses au prorata » et garder le loyer en parts égales.
	 */
	const today = new Date().toISOString().slice(0, 10);
	const prorataWeights = $derived(weightsOn(members, memberIds, today));

	let editingProfileId = $state<string | null>(null);
	// Le formulaire complet (nom + répartition détaillée) occupait tout l'écran
	// en permanence, y compris pour quelqu'un qui venait juste vérifier ses
	// profils existants. Il ne s'ouvre plus qu'à la demande.
	let formOpen = $state(false);
	let confirmingDeleteId = $state<string | null>(null);
	let name = $state('');
	let formState = $state<SplitFormState>(splitInputToFormState(null, []));
	let saving = $state(false);
	let error = $state<string | null>(null);
	// Seule la **création** est payante : un profil déjà là reste modifiable et
	// supprimable même sans abonnement. Le repère ne vise donc que le bouton de
	// création, jamais la liste.
	let entitled = $state(true);

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {
			// Offline is expected — the change is already visible locally.
		});
	}

	function resetForm() {
		editingProfileId = null;
		name = '';
		formState = splitInputToFormState(null, memberIds);
		error = null;
	}

	function startCreate() {
		resetForm();
		formOpen = true;
	}

	function closeForm() {
		resetForm();
		formOpen = false;
	}

	function startEdit(profileId: string) {
		const profile = profiles.find((p) => p.profileId === profileId);
		if (!profile) return;
		editingProfileId = profileId;
		name = profile.name;
		formState = splitInputToFormState(splitInputFromJSON(profile.definition), memberIds);
		error = null;
		formOpen = true;
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
		entitled = await isGroupEntitled(groupId);
		resetForm();
	});

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		error = null;

		const splitInput = formStateToSplitInput(formState, memberIds, () => prorataWeights);
		if (!name.trim() || !splitInput) {
			error = 'Donnez un nom et sélectionnez au moins un membre.';
			return;
		}

		// Seule la création est réservée aux groupes premium (section 8) — un
		// profil déjà existant reste modifiable même si l'abonnement a expiré.
		if (!editingProfileId) {
			const lock = gateSplitProfiles(await getCachedSubscription(groupId), new Date());
			if (!(await ensureEntitled(groupId, lock))) return;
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
			closeForm();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Une erreur est survenue.';
		} finally {
			saving = false;
		}
	}

	async function handleDelete(profileId: string) {
		confirmingDeleteId = null;
		await deleteSplitProfile(groupId, profileId);
		projections = await replayGroup(groupId);
		syncInBackground();
		if (editingProfileId === profileId) closeForm();
	}

	async function handleSetDefault(profileId: string) {
		await setDefaultSplitProfile(groupId, profileId);
		projections = await replayGroup(groupId);
		syncInBackground();
	}
</script>

<svelte:head>
	<title>Profils de répartition · Ardoise</title>
</svelte:head>

<main class="page">
	<h1>
		Profils de répartition
		{#if !entitled}<PremiumBadge />{/if}
	</h1>
	<InfoHint label="À quoi sert un profil de répartition">
		<p>
			Une répartition que vous réutilisez souvent, enregistrée une fois : « Courses 40/40/20 »,
			« Tout sauf Léa ».
		</p>
		<p>Le profil par défaut est appliqué à chaque nouvelle dépense.</p>
	</InfoHint>

	{#if error && !formOpen}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	{#if profiles.length > 0}
		<ul class="rows card profiles">
			{#each profiles as profile (profile.profileId)}
				<li>
					{#if confirmingDeleteId === profile.profileId}
						<span class="confirm-text">Supprimer « {profile.name} » ?</span>
						<button class="btn btn-danger btn-sm" onclick={() => handleDelete(profile.profileId)}>
							Supprimer
						</button>
						<button class="btn btn-ghost btn-sm" onclick={() => (confirmingDeleteId = null)}>
							Annuler
						</button>
					{:else}
						<span class="name">
							{profile.name}
							{#if defaultProfileId === profile.profileId}
								<span class="badge badge-accent">par défaut</span>
							{/if}
						</span>
						<span class="actions">
							{#if defaultProfileId !== profile.profileId}
								<button class="btn btn-ghost btn-sm" onclick={() => handleSetDefault(profile.profileId)}>
									Par défaut
								</button>
							{/if}
							<button class="btn btn-secondary btn-sm" onclick={() => startEdit(profile.profileId)}>
								Modifier
							</button>
							<button
								class="btn-icon"
								aria-label="Supprimer le profil {profile.name}"
								onclick={() => (confirmingDeleteId = profile.profileId)}
							>
								×
							</button>
						</span>
					{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="card empty">
			Aucun profil pour l'instant. Utile dès que vous répartissez souvent une dépense autrement qu'à
			parts égales.
		</p>
	{/if}

	<button class="btn btn-accent btn-block create" onclick={startCreate}>
		+ Nouveau profil
		{#if !entitled}<PremiumBadge compact />{/if}
	</button>

	<Modal
		open={formOpen}
		title={editingProfileId ? 'Modifier le profil' : 'Nouveau profil'}
		onclose={closeForm}
	>
		<form id="profile-form" class="form" onsubmit={handleSubmit}>
				<label class="field">
					Nom du profil
					<input type="text" bind:value={name} placeholder="Courses 40/40/20" required />
				</label>

				<SplitModePicker {members} {currency} {prorataWeights} bind:formState />

				{#if error}
					<p class="alert alert-error" role="alert">{error}</p>
				{/if}

		</form>

		{#snippet footer()}
			<button class="btn btn-accent" type="submit" form="profile-form" disabled={saving}>
				{saving ? 'Enregistrement…' : editingProfileId ? 'Enregistrer' : 'Créer le profil'}
			</button>
			<button class="btn btn-ghost" type="button" onclick={closeForm} disabled={saving}>
				Annuler
			</button>
		{/snippet}
	</Modal>
</main>

<style>
	.profiles .name {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex: 1 1 8rem;
		min-width: 0;
		font-weight: 600;
	}

	.profiles .actions {
		display: flex;
		align-items: center;
		gap: 0.3rem;
	}

	.confirm-text {
		flex: 1 1 100%;
		font-size: 0.9rem;
		color: var(--ink-2);
	}

	.create {
		margin-top: 1rem;
	}



</style>
