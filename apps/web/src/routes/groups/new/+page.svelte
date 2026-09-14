<script lang="ts">
	import { goto } from '$app/navigation';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import { createGroup } from '$lib/api-client.js';
	import { saveSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	let name = $state('');
	let currency = $state('EUR');
	let founderName = $state('');
	let submitting = $state(false);
	let error = $state<string | null>(null);

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		submitting = true;
		error = null;

		try {
			const result = await createGroup({ name, currency, founderName });

			saveSession({
				groupId: result.groupId,
				groupName: name,
				memberId: result.memberId,
				memberName: founderName,
				deviceToken: result.deviceToken,
			});

			// Pulls back the group.created/member.added/device.linked events the
			// server just appended, so the local replay has something to show.
			const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => result.deviceToken);
			await syncGroup(result.groupId, api);

			await goto(`/groups/${result.groupId}`);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Une erreur est survenue.';
		} finally {
			submitting = false;
		}
	}
</script>

<svelte:head>
	<title>Créer un groupe — Zéro</title>
</svelte:head>

<main>
	<h1>Créer un groupe</h1>

	<form onsubmit={handleSubmit}>
		<label>
			Nom du groupe
			<input type="text" bind:value={name} placeholder="La Coloc" required />
		</label>

		<label>
			Devise
			<select bind:value={currency}>
				<option value="EUR">Euro (EUR)</option>
				<option value="CHF">Franc suisse (CHF)</option>
				<option value="USD">Dollar américain (USD)</option>
				<option value="GBP">Livre sterling (GBP)</option>
			</select>
		</label>

		<label>
			Votre nom
			<input type="text" bind:value={founderName} placeholder="Alice" required />
		</label>

		{#if error}
			<p class="error">{error}</p>
		{/if}

		<button type="submit" disabled={submitting}>
			{submitting ? 'Création…' : 'Créer'}
		</button>
	</form>
</main>

<style>
	main {
		max-width: 28rem;
		margin: 0 auto;
		padding: 2rem 1.5rem;
		font-family: system-ui, sans-serif;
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

	input,
	select {
		padding: 0.5rem 0.6rem;
		border: 1px solid #ccc;
		border-radius: 0.4rem;
		font-size: 1rem;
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

	button:disabled {
		opacity: 0.6;
		cursor: default;
	}

	.error {
		color: #b00020;
		font-size: 0.9rem;
	}
</style>
