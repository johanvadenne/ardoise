<script lang="ts">
	import { afterNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import { markUnlocked, needsUnlock, verifyLockCode } from '$lib/group-lock.js';
	import { resolveGroupKind } from '$lib/group-kinds.js';
	import { fetchVapidPublicKey, savePushSubscription, saveFcmToken } from '$lib/api-client.js';
	import { autoEnablePush } from '$lib/push.js';
	import { enableFcmPush, isFcmAvailable, onFcmNotificationTapped } from '$lib/push-fcm.js';
	import { loadProjections } from '$lib/replay.js';
	import { searchPanel } from '$lib/search-panel.svelte.js';
	import { getSession } from '$lib/session.js';
	import { onMount } from 'svelte';

	let { children } = $props();

	const groupId = $derived(page.params.groupId as string);
	const base = $derived(`/groups/${groupId}`);

	let groupName = $state('');
	/** L'étiquette de type, lue sur la projection : elle peut changer après coup. */
	let groupKind = $state<string | undefined>(undefined);
	const kind = $derived(resolveGroupKind(groupKind));

	/**
	 * Verrouillage par code (V2, lot B5).
	 *
	 * Le garde vit dans la mise en page du groupe plutôt que dans chaque écran :
	 * une seule porte à franchir, donc aucune page qu'on puisse avoir oublié de
	 * protéger en ajoutant une route.
	 *
	 * Verrouillé par défaut au chargement quand un code existe : on préfère un
	 * éclair d'écran de déverrouillage sur un groupe déjà déverrouillé à un
	 * éclair de soldes sur un groupe qui ne devait pas s'ouvrir.
	 */
	let locked = $state(false);
	let codeInput = $state('');
	let unlockError = $state<string | null>(null);
	let checking = $state(false);

	onMount(async () => {
		const id = page.params.groupId as string;
		groupName = getSession(id)?.groupName ?? '';
		locked = await needsUnlock(id);
		groupKind = (await loadProjections(id)).groups[0]?.kind;

		// Les notifications sont actives par défaut : on les met en place à
		// l'ouverture d'un groupe plutôt que d'attendre que quelqu'un aille les
		// chercher dans un écran de réglages. L'autorisation n'est demandée
		// qu'une fois, et jamais sur l'écran d'accueil — au moment où l'on entre
		// dans un groupe, on sait de quoi il s'agit.
		void enablePushForGroup(id);
	});

	async function enablePushForGroup(id: string) {
		const session = getSession(id);
		if (!session) return;

		// Dans l'APK, `isFcmAvailable()` est vrai et le Web Push (jamais
		// disponible dans une WebView) ne l'est pas : les deux chemins ne se
		// chevauchent donc jamais sur le même appareil.
		if (isFcmAvailable()) {
			try {
				const token = await enableFcmPush();
				if (token) await saveFcmToken(id, session.deviceToken, token);
			} catch {
				// Refus, ou Firebase injoignable : sans conséquence, l'écran de
				// réglage permet de réessayer.
			}
			return;
		}

		try {
			const { publicKey } = await fetchVapidPublicKey();
			const subscription = await autoEnablePush(publicKey);
			if (subscription) await savePushSubscription(id, session.deviceToken, subscription);
		} catch {
			// Serveur injoignable ou refus : sans conséquence, l'écran de réglage
			// permet de réessayer.
		}
	}

	// Changer de groupe sans recharger la page doit rejouer le contrôle : sans
	// ça, déverrouiller un groupe ouvrirait tous les autres.
	$effect(() => {
		const id = groupId;
		void needsUnlock(id).then((needed) => {
			locked = needed;
			codeInput = '';
			unlockError = null;
		});
	});

	async function handleUnlock(event: SubmitEvent) {
		event.preventDefault();
		checking = true;
		unlockError = null;
		try {
			if (await verifyLockCode(groupId, codeInput)) {
				markUnlocked(groupId);
				locked = false;
				codeInput = '';
			} else {
				unlockError = 'Code incorrect.';
			}
		} finally {
			checking = false;
		}
	}

	// Quatre destinations, pas onze. Tout ce qui se configure une fois (membres,
	// profils, récurrentes, abonnement) vit derrière « Plus » : la barre ne
	// contient que ce qu'on ouvre plusieurs fois par semaine.
	//
	// Dépenses en premier : c'est le geste quotidien. Les soldes se consultent,
	// les dépenses se saisissent — l'onglet le plus à gauche doit être celui
	// qu'on ouvre le plus souvent, pas celui qui résume.
	const tabs = $derived([
		{ href: `${base}/expenses`, label: 'Dépenses', icon: 'list' },
		{ href: base, label: 'Soldes', icon: 'balance' },
		{ href: `${base}/period`, label: 'Période', icon: 'calendar' },
		{ href: `${base}/menu`, label: 'Plus', icon: 'more' },
	]);

	// L'onglet Soldes ne doit s'allumer que sur la racine exacte du groupe,
	// sinon il resterait actif sur toutes les sous-pages.
	function isActive(href: string): boolean {
		const path = page.url.pathname;
		if (href === base) return path === base || path === `${base}/`;
		return path === href || path.startsWith(`${href}/`);
	}

	// Les écrans atteints depuis « Plus » y reviennent ; les autres remontent
	// d'un cran. Un seul endroit décide, au lieu des huit liens « ← Retour »
	// que chaque page portait en dur et qui renvoyaient tous au même endroit,
	// juste — y compris depuis un écran ouvert depuis ailleurs.
	const MENU_CHILDREN = [
		'members',
		'profiles',
		'recurring',
		'notifications',
		'loans',
		'iban',
		'deposits',
		'duplicate',
		'pricing',
		'settings',
		'devices',
		'contributions',
		'fund-calls',
		'categories',
		'weight',
	];

	/**
	 * D'où l'on vient réellement, quand on vient d'un écran de l'application.
	 *
	 * Sans ça, le retour appliquait une règle fixe : tout écran du menu renvoyait
	 * à « Plus », y compris quand on l'avait ouvert depuis les Soldes. On se
	 * retrouvait ailleurs qu'à l'endroit qu'on venait de quitter, ce qui est
	 * précisément ce qu'un bouton retour ne doit jamais faire.
	 *
	 * La règle fixe reste en secours : elle sert quand il n'y a pas d'historique
	 * — lien partagé, rechargement, ouverture directe.
	 */
	let cameFrom = $state<string | null>(null);
	afterNavigate((navigation) => {
		const from = navigation.from?.url.pathname ?? null;
		cameFrom = from && from !== page.url.pathname ? from : null;
		// Quitter l'écran referme le panneau : y revenir plus tard ne doit pas
		// rouvrir une recherche qu'on avait laissée en plan.
		searchPanel.close();
	});

	// La loupe n'a de sens que sur la liste des dépenses, seule à porter des
	// filtres. Ailleurs, l'en-tête reste nu.
	const onExpenses = $derived(page.url.pathname.replace(/\/$/, '') === `${base}/expenses`);

	const back = $derived.by(() => {
		const path = page.url.pathname.replace(/\/$/, '');
		const tabRoots = tabs.map((t) => t.href);
		if (tabRoots.includes(path)) return { href: '/', label: 'Revenir à vos groupes' };

		if (cameFrom) return { href: cameFrom, label: 'Revenir à l’écran précédent' };

		const firstSegment = path.slice(base.length + 1).split('/')[0];
		// Seule la racine d'un écran du menu y renvoie. Une page plus profonde
		// (le solde de tout compte d'un membre, par exemple) remonte d'un cran,
		// vers la liste d'où elle a été ouverte — sauter directement à « Plus »
		// ferait perdre sa place.
		if (MENU_CHILDREN.includes(firstSegment) && path === `${base}/${firstSegment}`) {
			return { href: `${base}/menu`, label: 'Revenir à Plus' };
		}

		return { href: path.slice(0, path.lastIndexOf('/')), label: 'Revenir à l’écran précédent' };
	});
</script>

<div class="shell">
	<header class="top">
		<a class="home" href={back.href} aria-label={back.label}>
			<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
				<path
					d="M10 3 5 8l5 5"
					fill="none"
					stroke="currentColor"
					stroke-width="1.75"
					stroke-linecap="round"
					stroke-linejoin="round"
				/>
			</svg>
		</a>
		<p class="group-name">
			{#if kind}<span class="kind" title={kind.label} aria-label={kind.label} role="img">{kind.emoji}</span>{/if}
			{groupName}
		</p>
		{#if onExpenses}
			<button
				class="head-action"
				aria-label="Rechercher et filtrer"
				aria-expanded={searchPanel.open}
				onclick={() => searchPanel.toggle()}
			>
				<svg viewBox="0 0 16 16" width="17" height="17" aria-hidden="true">
					<circle cx="7" cy="7" r="4.25" fill="none" stroke="currentColor" stroke-width="1.6" />
					<path
						d="m10.2 10.2 3.3 3.3"
						fill="none"
						stroke="currentColor"
						stroke-width="1.6"
						stroke-linecap="round"
					/>
				</svg>
			</button>
		{/if}
	</header>

	<!-- La barre d'onglets vient avant le contenu dans le DOM, et non après.
	     Sur mobile elle est `position: fixed` en bas : sa place dans le flux
	     n'a donc aucune importance. Sur ordinateur, en revanche, elle devient
	     `sticky` — et un élément sticky reste là où il se trouve dans le
	     document. Placée après le contenu, elle s'affichait sous la page au
	     lieu de se poser sous l'en-tête. Au passage, l'ordre de tabulation au
	     clavier devient le bon : la navigation avant le contenu. -->
	<nav class="tabs" aria-label="Sections du groupe">
		{#each tabs as tab (tab.href)}
			<a href={tab.href} class:active={isActive(tab.href)} aria-current={isActive(tab.href) ? 'page' : undefined}>
				<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
					{#if tab.icon === 'balance'}
						<path
							d="M10 3v14M4 7h12M6 7l-2.5 5h5L6 7Zm8 0-2.5 5h5L14 7Z"
							fill="none"
							stroke="currentColor"
							stroke-width="1.5"
							stroke-linecap="round"
							stroke-linejoin="round"
						/>
					{:else if tab.icon === 'list'}
						<path
							d="M4 6h12M4 10h12M4 14h8"
							fill="none"
							stroke="currentColor"
							stroke-width="1.5"
							stroke-linecap="round"
						/>
					{:else if tab.icon === 'calendar'}
						<path
							d="M4 5h12v11H4zM4 8.5h12M7 3v3M13 3v3"
							fill="none"
							stroke="currentColor"
							stroke-width="1.5"
							stroke-linecap="round"
							stroke-linejoin="round"
						/>
					{:else}
						<circle cx="4.5" cy="10" r="1.35" fill="currentColor" />
						<circle cx="10" cy="10" r="1.35" fill="currentColor" />
						<circle cx="15.5" cy="10" r="1.35" fill="currentColor" />
					{/if}
				</svg>
				<span>{tab.label}</span>
			</a>
		{/each}
	</nav>

	{#if locked}
		<!-- Le contenu n'est pas seulement masqué : il n'est pas rendu du tout.
		     Un `display: none` laisserait les montants dans le DOM, lisibles par
		     qui sait ouvrir un inspecteur — et surtout visibles une fraction de
		     seconde avant que le style ne s'applique. -->
		<main class="page">
			<h1>Groupe verrouillé</h1>
			<p class="lede">Ce groupe est protégé par un code sur cet appareil.</p>

			<section class="card unlock">
				<form class="form" onsubmit={handleUnlock}>
					<label class="field">
						Code
						<input
							type="password"
							inputmode="numeric"
							autocomplete="off"
							bind:value={codeInput}
							aria-label="Code de déverrouillage"
						/>
					</label>
					{#if unlockError}
						<p class="alert alert-error" role="alert">{unlockError}</p>
					{/if}
					<button class="btn btn-accent btn-block" type="submit" disabled={checking}>
						{checking ? 'Vérification…' : 'Déverrouiller'}
					</button>
				</form>
				<p class="hint">
					Le code est propre à cet appareil et n'est jamais envoyé nulle part. Oublié, il se
					réinitialise en retirant l'application puis en rejoignant le groupe avec une nouvelle
					invitation : vos données ne sont pas perdues, elles sont sur le serveur.
				</p>
			</section>

			<a class="btn btn-ghost btn-block" href="/">Revenir à vos groupes</a>
		</main>
	{:else}
		{@render children()}
	{/if}
</div>

<style>
	/* La barre d'onglets est fixée en bas sur mobile : sans cette réserve, elle
	   masquerait la fin du contenu une fois arrivé en bas de page. */
	.shell {
		padding-bottom: 4.25rem;
	}

	.top {
		position: sticky;
		top: 0;
		z-index: 10;
		display: flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0.5rem 0.75rem;
		background: color-mix(in srgb, var(--surface-2) 88%, transparent);
		backdrop-filter: blur(8px);
		border-bottom: 1px solid var(--line);
	}

	.home {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: var(--tap);
		height: var(--tap);
		margin-left: -0.25rem;
		border-radius: var(--r);
		color: var(--muted);
	}

	.home:hover {
		background: var(--surface-3);
		color: var(--ink);
	}

	.kind {
		margin-right: 0.35rem;
	}

	.group-name {
		margin: 0;
		/* Pousse la loupe contre le bord droit, et laisse le nom du groupe
		   se tronquer plutôt que de déplacer le bouton. */
		flex: 1;
		min-width: 0;
		font-weight: 600;
		font-size: 1rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.head-action {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
		width: var(--tap);
		height: var(--tap);
		margin-right: -0.25rem;
		border: none;
		background: none;
		border-radius: var(--r);
		color: var(--muted);
		cursor: pointer;
	}

	.head-action:hover {
		background: var(--surface-3);
		color: var(--ink);
	}

	.head-action[aria-expanded='true'] {
		background: var(--accent-soft);
		color: var(--accent-ink);
	}

	.tabs {
		position: fixed;
		bottom: 0;
		left: 0;
		right: 0;
		z-index: 20;
		display: flex;
		background: color-mix(in srgb, var(--surface) 92%, transparent);
		backdrop-filter: blur(10px);
		border-top: 1px solid var(--line);
		padding-bottom: env(safe-area-inset-bottom, 0);
	}

	.tabs a {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.15rem;
		min-height: 3.5rem;
		padding: 0.4rem 0.25rem;
		color: var(--faint);
		text-decoration: none;
		font-size: 0.7rem;
		font-weight: 600;
	}

	.tabs a.active {
		color: var(--accent);
	}

	.tabs a:hover {
		color: var(--ink);
	}

	.tabs a.active:hover {
		color: var(--accent-ink);
	}

	/* Au-dessus de 48rem, plus besoin d'une barre au pouce : les onglets
	   remontent sous l'en-tête et redeviennent une navigation classique. */
	@media (min-width: 48rem) {
		.shell {
			max-width: 34rem;
			margin: 0 auto;
			padding-bottom: 0;
		}

		.top {
			gap: 0.5rem;
			padding-inline: 1rem;
		}

		.group-name {
			font-size: 1.1rem;
		}

		.tabs {
			position: sticky;
			top: 3.75rem;
			bottom: auto;
			border-top: none;
			border-bottom: 1px solid var(--line);
			padding: 0 0.75rem;
			background: color-mix(in srgb, var(--surface-2) 88%, transparent);
		}

		.tabs a {
			flex: 0 0 auto;
			flex-direction: row;
			gap: 0.4rem;
			min-height: 2.75rem;
			padding-inline: 0.85rem;
			font-size: 0.85rem;
			border-bottom: 2px solid transparent;
		}

		.tabs a.active {
			border-bottom-color: var(--accent);
		}
	}
	.unlock {
		padding: 1.1rem;
	}
</style>
