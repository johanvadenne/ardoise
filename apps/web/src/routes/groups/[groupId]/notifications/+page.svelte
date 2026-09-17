<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import type { NotificationLevel, SerializedProjections } from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import { fetchMemberEmail, linkMemberEmail, unlinkMemberEmail } from '$lib/api-client.js';
	import { setNotificationLevel } from '$lib/commands/members.js';
	import { loadProjections, replayGroup } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;

	const LEVELS: readonly { level: NotificationLevel; label: string; hint: string }[] = [
		{
			level: 'all',
			label: 'Tout',
			hint: 'Le récapitulatif mensuel, et les rappels quand vous n’avez rien saisi depuis deux semaines.',
		},
		{
			level: 'closures',
			label: 'Clôtures et soldes uniquement',
			hint: 'Un email par mois à la clôture, rien d’autre.',
		},
		{ level: 'none', label: 'Rien', hint: 'Aucun email, jamais. Sans exception.' },
	];

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let email = $state('');
	let linkedEmail = $state<string | null>(null);
	let loading = $state(true);
	let saving = $state(false);
	let error = $state<string | null>(null);
	let saved = $state(false);

	const me = $derived(
		(projections?.members ?? []).find((m) => m.memberId === session?.memberId) ?? null,
	);
	const level = $derived<NotificationLevel>(me?.notificationLevel ?? 'all');

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {});
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
		try {
			const result = await fetchMemberEmail(groupId, session.deviceToken, session.memberId);
			linkedEmail = result.email;
			email = result.email ?? '';
		} catch {
			// Hors ligne : on ne sait pas, on ne prétend pas savoir.
			linkedEmail = null;
		} finally {
			loading = false;
		}
	});

	async function handleLink(event: SubmitEvent) {
		event.preventDefault();
		if (!session || !email.trim()) return;
		saving = true;
		error = null;
		saved = false;
		try {
			await linkMemberEmail(groupId, session.deviceToken, session.memberId, email.trim());
			linkedEmail = email.trim();
			saved = true;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’enregistrer cette adresse.';
		} finally {
			saving = false;
		}
	}

	async function handleUnlink() {
		if (!session) return;
		saving = true;
		error = null;
		try {
			await unlinkMemberEmail(groupId, session.deviceToken, session.memberId);
			linkedEmail = null;
			email = '';
			saved = false;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de retirer cette adresse.';
		} finally {
			saving = false;
		}
	}

	async function handleLevel(next: NotificationLevel) {
		if (!session || next === level) return;
		error = null;
		try {
			await setNotificationLevel(groupId, session.memberId, next);
			projections = await replayGroup(groupId);
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’enregistrer ce réglage.';
		}
	}
</script>

<svelte:head>
	<title>Notifications · Ardoise</title>
</svelte:head>

<main class="page">
	<h1>Vos notifications</h1>
	<p class="lede">
		Réglage propre à ce groupe : suivre de près une colocation n'oblige pas à suivre de près tout le
		reste.
	</p>

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	<div class="section-head"><h2>Votre adresse email</h2></div>
	<section class="card block">
		<p class="explain">
			Facultatif, et utile surtout aux membres qui n'ouvrent jamais l'application : ils reçoivent leur
			solde chaque mois à la clôture, avec un lien de consultation qui ne demande ni compte ni
			installation.
		</p>

		{#if loading}
			<p class="muted">Chargement…</p>
		{:else}
			<form class="form" onsubmit={handleLink}>
				<label class="field">
					Adresse email
					<input type="email" bind:value={email} placeholder="vous@exemple.fr" autocomplete="email" />
				</label>
				<div class="actions">
					<button class="btn btn-accent" type="submit" disabled={saving || !email.trim()}>
						{saving ? 'Enregistrement…' : linkedEmail ? 'Mettre à jour' : 'Enregistrer'}
					</button>
					{#if linkedEmail}
						<button class="btn btn-ghost" type="button" onclick={handleUnlink} disabled={saving}>
							Retirer mon adresse
						</button>
					{/if}
				</div>
			</form>

			{#if saved}
				<p class="hint saved">Adresse enregistrée ✓</p>
			{/if}

			<p class="hint">
				Elle n'est jamais inscrite dans l'historique du groupe, et disparaît réellement si vous la
				retirez ou si le groupe est supprimé.
			</p>
		{/if}
	</section>

	<div class="section-head"><h2>Ce que vous recevez</h2></div>
	<ul class="rows card levels">
		{#each LEVELS as option (option.level)}
			<li>
				<label class="row-label">
					<input
						type="radio"
						name="notification-level"
						checked={level === option.level}
						onchange={() => handleLevel(option.level)}
					/>
					<span class="text">
						<span class="label">{option.label}</span>
						<span class="hint-inline">{option.hint}</span>
					</span>
				</label>
			</li>
		{/each}
	</ul>
	{#if !linkedEmail && !loading}
		<p class="hint">
			Sans adresse enregistrée, ce réglage ne change rien : rien ne part nulle part.
		</p>
	{/if}
</main>

<style>
	.block {
		padding: 1.1rem;
	}

	.explain {
		margin: 0 0 1rem;
		color: var(--ink-2);
		font-size: 0.9rem;
		line-height: 1.55;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.saved {
		color: var(--accent-ink);
		font-weight: 600;
	}

	.levels > li {
		padding: 0;
	}

	.row-label {
		display: flex;
		align-items: flex-start;
		gap: 0.75rem;
		width: 100%;
		padding: 0.85rem 1rem;
		cursor: pointer;
	}

	.row-label:hover {
		background: var(--surface-3);
	}

	.row-label input {
		margin-top: 0.15rem;
	}

	.text {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		min-width: 0;
	}

	.label {
		font-weight: 600;
	}

	.hint-inline {
		color: var(--muted);
		font-size: 0.82rem;
		line-height: 1.45;
	}
</style>
