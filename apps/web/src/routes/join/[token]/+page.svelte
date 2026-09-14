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
			});

			const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => result.deviceToken);
			await syncGroup(result.groupId, api);

			await goto(`/groups/${result.groupId}`);
		} catch {
			error = 'Impossible de rejoindre le groupe pour le moment.';
			joiningMemberId = null;
		}
	}
</script>

<svelte:head>
	<title>Rejoindre un groupe — Zéro</title>
</svelte:head>

<main>
	{#if loading}
		<p>Chargement…</p>
	{:else if error}
		<p class="error">{error}</p>
		<a href="/">Retour à l'accueil</a>
	{:else if preview}
		<h1>{preview.groupName}</h1>
		<p class="subtitle">Qui êtes-vous ?</p>

		<ul class="members">
			{#each preview.members as member (member.memberId)}
				<li>
					<button
						onclick={() => chooseMember(member.memberId, member.name)}
						disabled={joiningMemberId !== null}
					>
						{joiningMemberId === member.memberId ? '…' : member.name}
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</main>

<style>
	main {
		max-width: 24rem;
		margin: 0 auto;
		padding: 2rem 1.5rem;
		font-family: system-ui, sans-serif;
		text-align: center;
	}

	.subtitle {
		color: #666;
	}

	.error {
		color: #b00020;
	}

	.members {
		list-style: none;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		margin-top: 1.5rem;
	}

	.members button {
		width: 100%;
		padding: 0.75rem 1rem;
		background: #f3f3f3;
		border: 1px solid #ddd;
		border-radius: 0.5rem;
		font-size: 1rem;
		cursor: pointer;
	}

	.members button:disabled {
		opacity: 0.6;
		cursor: default;
	}
</style>
