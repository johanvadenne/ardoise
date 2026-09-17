<script lang="ts">
	import { onMount } from 'svelte';
	import InstallButton from '$lib/components/InstallButton.svelte';
	import { listSessions, type GroupSession } from '$lib/session.js';

	let sessions = $state<GroupSession[]>([]);
	// `listSessions` lit le stockage local, indisponible au rendu statique :
	// tant qu'on n'a pas monté, on ne sait pas encore si l'écran doit montrer
	// une liste de groupes ou la présentation du produit. Afficher la seconde
	// puis la remplacer ferait clignoter l'écran à chaque ouverture.
	let ready = $state(false);

	onMount(() => {
		sessions = listSessions();
		ready = true;
	});
</script>

<svelte:head>
	<title>Ardoise</title>
</svelte:head>

<main class="page">
	<header class="brand">
		<span class="mark" aria-hidden="true">0</span>
		<div>
			<h1>Ardoise</h1>
			<p class="slogan">Chaque mois, on repart à zéro.</p>
		</div>
	</header>

	{#if ready}
		{#if sessions.length > 0}
			<div class="section-head">
				<h2>Vos groupes</h2>
			</div>
			<ul class="rows card groups">
				{#each sessions as session (session.groupId)}
					<li>
						<a href="/groups/{session.groupId}/expenses">
							<span class="text">
								<span class="name">{session.groupName}</span>
								<span class="member">en tant que {session.memberName}</span>
							</span>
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
						</a>
					</li>
				{/each}
			</ul>

			<a class="btn btn-secondary btn-block new" href="/groups/new">Créer un autre groupe</a>
		{:else}
			<!-- Premier écran d'un nouvel arrivant : il n'a rien à consulter, donc
			     autant lui dire à quoi sert l'application avant de lui demander de
			     créer quoi que ce soit. Trois lignes, pas une page de vente — le
			     site vitrine est là pour ça. -->
			<ul class="pitch">
				<li>Notez qui a payé quoi, sans créer de compte ni donner d'email.</li>
				<li>Les soldes se recalculent tout seuls, même hors ligne.</li>
				<li>
					À la fin du mois, vous clôturez : le solde est reporté et l'historique archivé. La liste
					ne grossit jamais indéfiniment.
				</li>
			</ul>

			<a class="btn btn-accent btn-block" href="/groups/new">Créer mon premier groupe</a>
			<p class="hint">
				Vous avez reçu un lien d'invitation ? Ouvrez-le directement, il vous fera rejoindre le
				groupe.
			</p>
		{/if}
		<!-- Le bouton se place après le parcours principal, et disparaît de
		     lui-même quand l'application est déjà installée ou quand le
		     navigateur ne sait pas installer. Il ne coupe donc jamais la route
		     de quelqu'un qui vient juste créer un groupe. -->
		<div class="install">
			<InstallButton />
			<p class="hint">
				Installée, Ardoise s'ouvre depuis l'écran d'accueil et fonctionne sans connexion.
			</p>
		</div>
	{/if}
</main>

<style>
	.install {
		margin-top: 2rem;
		padding-top: 1.25rem;
		border-top: 1px solid var(--line);
	}

	.brand {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		margin-bottom: 0.5rem;
	}

	.mark {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 2.75rem;
		height: 2.75rem;
		flex: none;
		border-radius: var(--r-full);
		background: var(--accent);
		color: var(--surface);
		font-size: 1.4rem;
		font-weight: 700;
		line-height: 1;
	}

	.brand h1 {
		font-size: 1.5rem;
		margin: 0;
	}

	.slogan {
		color: var(--muted);
		font-size: 0.9rem;
		margin: 0.1rem 0 0;
	}

	/* La ligne entière est la cible, pas seulement le nom : c'est la règle de
	   Fitts appliquée au pouce — une cible large et haute se touche sans viser. */
	.groups > li {
		padding: 0;
	}

	.groups a {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		width: 100%;
		min-height: 3.5rem;
		padding: 0.75rem 1rem;
		color: var(--ink);
		text-decoration: none;
	}

	.groups a:hover {
		background: var(--surface-3);
	}

	.groups .text {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.groups .name {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.groups .member {
		color: var(--muted);
		font-size: 0.85rem;
	}

	.groups svg {
		flex: none;
		color: var(--faint);
	}

	.new {
		margin-top: 1rem;
	}

	.pitch {
		list-style: none;
		margin: 1.5rem 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.85rem;
	}

	.pitch li {
		position: relative;
		padding-left: 1.6rem;
		color: var(--ink-2);
		font-size: 0.95rem;
		line-height: 1.5;
	}

	.pitch li::before {
		content: '';
		position: absolute;
		left: 0;
		top: 0.5rem;
		width: 0.5rem;
		height: 0.5rem;
		border-radius: var(--r-full);
		background: var(--accent);
	}
</style>
