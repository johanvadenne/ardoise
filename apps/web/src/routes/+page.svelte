<script lang="ts">
	import { onMount } from 'svelte';
	import { listSessions, type GroupSession } from '$lib/session.js';

	let sessions = $state<GroupSession[]>([]);

	onMount(() => {
		sessions = listSessions();
	});
</script>

<svelte:head>
	<title>Zéro</title>
</svelte:head>

<main>
	<h1>Zéro</h1>
	<p class="slogan">Chaque mois, on repart à zéro.</p>

	{#if sessions.length > 0}
		<h2>Vos groupes</h2>
		<ul class="groups">
			{#each sessions as session (session.groupId)}
				<li>
					<a href="/groups/{session.groupId}">
						<span class="name">{session.groupName}</span>
						<span class="member">en tant que {session.memberName}</span>
					</a>
				</li>
			{/each}
		</ul>
	{/if}

	<a class="cta" href="/groups/new">Créer un groupe</a>
</main>

<style>
	main {
		max-width: 32rem;
		margin: 0 auto;
		padding: 2rem 1.5rem;
		font-family: system-ui, sans-serif;
	}

	h1 {
		margin-bottom: 0.25rem;
	}

	.slogan {
		color: #666;
		margin-top: 0;
	}

	.groups {
		list-style: none;
		padding: 0;
		margin: 1rem 0 2rem;
	}

	.groups li + li {
		margin-top: 0.5rem;
	}

	.groups a {
		display: flex;
		justify-content: space-between;
		padding: 0.75rem 1rem;
		border: 1px solid #ddd;
		border-radius: 0.5rem;
		text-decoration: none;
		color: inherit;
	}

	.groups .member {
		color: #666;
		font-size: 0.9rem;
	}

	.cta {
		display: inline-block;
		padding: 0.6rem 1.2rem;
		background: #111;
		color: #fff;
		border-radius: 0.5rem;
		text-decoration: none;
	}
</style>
