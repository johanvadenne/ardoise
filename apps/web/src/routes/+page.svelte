<script lang="ts">
	import { onMount } from 'svelte';
	import InstallButton from '$lib/components/InstallButton.svelte';
	import { createDemoGroupIfNeeded, demoAlreadyOffered } from '$lib/demo-group.js';
	import { resolveGroupKind } from '$lib/group-kinds.js';
	import { loadProjections } from '$lib/replay.js';
	import { listSessions, type GroupSession } from '$lib/session.js';

	let sessions = $state<GroupSession[]>([]);
	/**
	 * L'étiquette de type par groupe. Absente de la session, qui ne retient que
	 * de quoi ouvrir le groupe : on la lit sur la projection, déjà en cache
	 * local, plutôt que d'ajouter un champ que les sessions déjà enregistrées
	 * n'auraient pas.
	 */
	let kinds = $state<Record<string, string | undefined>>({});
	let creatingDemo = $state(false);
	// `listSessions` lit le stockage local, indisponible au rendu statique :
	// tant qu'on n'a pas monté, on ne sait pas encore si l'écran doit montrer
	// une liste de groupes ou la présentation du produit. Afficher la seconde
	// puis la remplacer ferait clignoter l'écran à chaque ouverture.
	let ready = $state(false);

	onMount(async () => {
		sessions = listSessions();
		ready = true;

		// Au tout premier lancement, un groupe de démonstration est créé pour
		// qu'il y ait quelque chose à regarder : un écran vide n'apprend rien de
		// ce que fait l'application. Il se supprime comme n'importe quel groupe,
		// et ne revient jamais une fois supprimé.
		if (sessions.length === 0 && !demoAlreadyOffered()) {
			creatingDemo = true;
			const demoId = await createDemoGroupIfNeeded();
			creatingDemo = false;
			if (demoId) sessions = listSessions();
		}

		// Après l'affichage : une icône qui manque une fraction de seconde vaut
		// mieux qu'une liste de groupes qui attend une lecture de base.
		for (const session of sessions) {
			const projections = await loadProjections(session.groupId).catch(() => null);
			kinds = { ...kinds, [session.groupId]: projections?.groups[0]?.kind };
		}
	});
</script>

<svelte:head>
	<title>Ardoise</title>
</svelte:head>

<main class="page">
	<header class="brand">
		<span class="mark" aria-hidden="true">0</span>
		<div class="brand-text">
			<h1>Ardoise</h1>
			<p class="slogan">Chaque mois, on repart à zéro.</p>
		</div>
		<!-- Rejoindre un groupe en scannant l'invitation de quelqu'un d'autre,
		     symétrique du QR généré dans `/members` pour en inviter un. -->
		<a class="btn-icon scan" href="/scan" aria-label="Scanner une invitation">
			<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
				<path
					fill="none"
					stroke="currentColor"
					stroke-width="1.75"
					stroke-linecap="round"
					stroke-linejoin="round"
					d="M4 8V5a1 1 0 0 1 1-1h3M20 8V5a1 1 0 0 0-1-1h-3M4 16v3a1 1 0 0 0 1 1h3M20 16v3a1 1 0 0 1-1 1h-3M4 12h16"
				/>
			</svg>
		</a>
	</header>

	{#if ready}
		{#if creatingDemo && sessions.length === 0}
			<p class="card empty">Préparation d'un groupe de démonstration…</p>
		{:else if sessions.length > 0}
			<div class="section-head">
				<h2>Vos groupes</h2>
			</div>
			<ul class="rows card groups">
				{#each sessions as session (session.groupId)}
					{@const kind = resolveGroupKind(kinds[session.groupId])}
					<li>
						<a href="/groups/{session.groupId}/expenses">
							{#if kind}
								<span class="kind" role="img" aria-label={kind.label} title={kind.label}>
									{kind.emoji}
								</span>
							{/if}
							<span class="text">
								<span class="name">
									<span class="name-label">{session.groupName}</span>
									{#if session.isDemo}<span class="badge">Exemple</span>{/if}
								</span>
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

	.brand-text {
		flex: 1;
		min-width: 0;
	}

	.scan {
		flex: none;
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

	.kind {
		flex: none;
		font-size: 1.35rem;
		line-height: 1;
	}

	.groups a {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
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
		flex: 1;
		flex-direction: column;
		min-width: 0;
	}

	.groups .name {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		min-width: 0;
		font-weight: 600;
	}

	.groups .name-label {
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
