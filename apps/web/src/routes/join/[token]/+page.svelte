<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import { ApiError, fetchInvitePreview, redeemInvite, type InvitePreview } from '$lib/api-client.js';
	import { saveSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const token = page.params.token as string;

	let preview = $state<InvitePreview | null>(null);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let joiningMemberId = $state<string | null>(null);

	onMount(async () => {
		try {
			preview = await fetchInvitePreview(token);
		} catch (err) {
			error =
				err instanceof ApiError && err.status === 410
					? "Ce lien d'invitation a expiré."
					: "Ce lien d'invitation n'est plus valide.";
		} finally {
			loading = false;
		}
	});

	async function chooseMember(memberId: string, memberName: string) {
		if (!preview) return;
		joiningMemberId = memberId;
		error = null;

		try {
			const result = await redeemInvite(token, memberId);
			saveSession({
				groupId: result.groupId,
				groupName: preview.groupName ?? '',
				memberId: result.memberId,
				memberName,
				deviceToken: result.deviceToken,
				deviceId: result.deviceId,
			});

			const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => result.deviceToken);
			await syncGroup(result.groupId, api);

			await goto(`/groups/${result.groupId}/expenses`);
		} catch {
			error = 'Impossible de rejoindre le groupe pour le moment.';
			joiningMemberId = null;
		}
	}
</script>

<svelte:head>
	<title>Rejoindre un groupe · Ardoise</title>
</svelte:head>

<main class="page">
	{#if loading}
		<p class="loading">Ouverture de l'invitation…</p>
	{:else if error && !preview}
		<h1>Lien inutilisable</h1>
		<p class="alert alert-error" role="alert">{error}</p>
		<p class="lede">Demandez un nouveau lien à la personne qui vous a invité : ils expirent vite, exprès.</p>
		<a class="btn btn-secondary" href="/">Aller à l'accueil</a>
	{:else if preview}
		<p class="invited-to">Invitation à rejoindre</p>
		<h1>{preview.groupName}</h1>
		<p class="lede">Qui êtes-vous dans ce groupe ? Touchez votre nom, c'est tout.</p>

		{#if error}
			<p class="alert alert-error" role="alert">{error}</p>
		{/if}

		<ul class="rows card members">
			{#each preview.members as member (member.memberId)}
				<li>
					<button
						onclick={() => chooseMember(member.memberId, member.name)}
						disabled={joiningMemberId !== null}
					>
						<span class="name">{member.name}</span>
						{#if joiningMemberId === member.memberId}
							<span class="state">Connexion…</span>
						{:else}
							<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
								<path
									d="m6 3 5 5-5 5"
									fill="none"
									stroke="currentColor"
									stroke-width="1.75"
									stroke-linecap="round"
									stroke-linejoin="round"
								/>
							</svg>
						{/if}
					</button>
				</li>
			{/each}
		</ul>

		<p class="hint">
			Votre nom n'est pas dans la liste ? Demandez à un membre de l'ajouter, puis rouvrez ce lien.
		</p>
	{/if}
</main>

<style>
	.loading {
		color: var(--muted);
		text-align: center;
		padding: 3rem 0;
	}

	.invited-to {
		margin: 0;
		color: var(--muted);
		font-size: 0.85rem;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}

	.members > li {
		padding: 0;
	}

	/* Un nom = une cible pleine largeur. C'est le seul geste de cet écran,
	   il ne doit pas se rater. */
	.members button {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		width: 100%;
		min-height: 3.5rem;
		padding: 0.75rem 1rem;
		background: none;
		border: none;
		text-align: left;
		cursor: pointer;
		color: var(--ink);
	}

	.members button:hover:not(:disabled) {
		background: var(--surface-3);
	}

	.members button:disabled {
		opacity: 0.55;
		cursor: not-allowed;
	}

	.members .name {
		font-weight: 600;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.members .state {
		color: var(--muted);
		font-size: 0.85rem;
		flex: none;
	}

	.members svg {
		flex: none;
		color: var(--faint);
	}
</style>
