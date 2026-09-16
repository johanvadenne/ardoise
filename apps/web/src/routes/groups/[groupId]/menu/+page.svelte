<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import PremiumBadge from '$lib/components/PremiumBadge.svelte';
	import { isGroupEntitled } from '$lib/subscription.js';

	const groupId = $derived(page.params.groupId as string);
	const base = $derived(`/groups/${groupId}`);

	// Le repère « payant » ne s'affiche qu'aux groupes qui ne le sont pas
	// encore : une fois l'abonnement pris, il n'apprend plus rien et devient du
	// bruit sur chaque ligne.
	let entitled = $state(true);
	onMount(async () => {
		entitled = await isGroupEntitled(page.params.groupId as string);
	});

	// Tout ce qui se règle une fois puis s'oublie. Ces cinq écrans encombraient
	// auparavant l'en-tête de la section « Dépenses » de l'accueil, sous la
	// forme de six petits liens texte alignés — invisibles et intouchables au
	// pouce.
	const entries = $derived([
		{
			href: `${base}/members`,
			title: 'Membres et invitation',
			premium: false,
			hint: 'Ajouter, renommer ou retirer quelqu’un, générer un lien de partage.',
		},
		{
			href: `${base}/categories`,
			title: 'Catégories',
			hint: 'Ajouter vos propres catégories, masquer celles qui ne servent pas.',
			premium: false,
		},
		{
			href: `${base}/profiles`,
			title: 'Profils de répartition',
			hint: 'Enregistrer une répartition réutilisable, comme « Courses 40/40/20 ».',
			premium: true,
		},
		{
			href: `${base}/recurring`,
			title: 'Dépenses récurrentes',
			hint: 'Loyer, box, électricité : saisis une fois, générés chaque mois.',
			premium: true,
		},
		{
			href: `${base}/notifications`,
			title: 'Vos notifications',
			hint: 'Recevoir votre solde par email à la clôture, ou ne rien recevoir.',
			premium: false,
		},
		{
			href: `${base}/devices`,
			title: 'Appareils connectés',
			hint: 'Voir qui est connecté, et révoquer un téléphone perdu ou vendu.',
			premium: false,
		},
		{
			href: `${base}/weight`,
			title: 'Ma part',
			hint: 'Porter plus ou moins que les autres, sans jamais déclarer un revenu.',
			premium: false,
		},
		{
			href: `${base}/fund-calls`,
			title: 'Appels de fonds',
			hint: 'Faire verser chacun d’avance pour une dépense qui se prépare.',
			premium: false,
		},
		{
			href: `${base}/contributions`,
			title: 'Contributions',
			hint: 'Les kilomètres, l’hébergement, le temps donné : ce qui compte sans être payé.',
			premium: false,
		},
		{
			href: `${base}/loans`,
			title: 'Prêts entre membres',
			hint: 'Un dépannage personnel, suivi à part des charges du mois.',
			premium: false,
		},
		{
			href: `${base}/iban`,
			title: 'Votre IBAN',
			hint: 'Pour qu’on vous rembourse par QR code, sans recopier un numéro.',
			premium: false,
		},
		{
			href: `${base}/deposits`,
			title: 'Dépôts de garantie',
			hint: 'Qui a versé quelle caution, et ce qui lui est rendu au départ.',
			premium: false,
		},
		{
			href: `${base}/duplicate`,
			title: 'Dupliquer le groupe',
			hint: 'Repartir à zéro pour la rentrée, en gardant profils et récurrentes.',
			premium: false,
		},
		{
			href: `${base}/pricing`,
			title: 'Abonnement du groupe',
			hint: 'Formule en cours, changement de formule et résiliation.',
			premium: false,
		},
		{
			href: `${base}/settings`,
			title: 'Paramètres et données',
			hint: 'Exporter la totalité du groupe, ou le supprimer définitivement.',
			premium: false,
		},
	]);
</script>

<svelte:head>
	<title>Plus — Ardoise</title>
</svelte:head>

<main class="page">
	<h1>Plus</h1>

	<ul class="entries">
		{#each entries as entry (entry.href)}
			<li>
				<a href={entry.href}>
					<span class="text">
						<span class="title">
							{entry.title}
							{#if entry.premium && !entitled}<PremiumBadge />{/if}
						</span>
						<span class="hint">{entry.hint}</span>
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

	<!-- Le pied de page légal global est masqué dans un groupe, où la barre
	     d'onglets occupe le bas de l'écran : les liens restent joignables ici. -->
	<nav class="legal" aria-label="Informations légales">
		<a href="/legal/mentions-legales">Mentions légales</a>
		<a href="/legal/cgu">CGU</a>
		<a href="/legal/cgv">CGV</a>
		<a href="/legal/confidentialite">Confidentialité</a>
	</nav>
</main>

<style>
	h1 {
		font-size: 1.5rem;
		margin: 0 0 1.25rem;
	}

	.entries {
		list-style: none;
		margin: 0;
		padding: 0;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: var(--r-lg);
		box-shadow: var(--shadow-1);
		overflow: hidden;
	}

	.entries li + li {
		border-top: 1px solid var(--line);
	}

	.entries a {
		display: flex;
		align-items: center;
		gap: 1rem;
		padding: 0.9rem 1rem;
		text-decoration: none;
		color: var(--ink);
	}

	.entries a:hover {
		background: var(--surface-3);
	}

	.text {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		min-width: 0;
	}

	.title {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		font-weight: 600;
	}

	.hint {
		color: var(--muted);
		font-size: 0.85rem;
		line-height: 1.4;
	}

	.entries svg {
		flex: none;
		color: var(--faint);
	}

	.legal {
		display: flex;
		flex-wrap: wrap;
		gap: 1rem;
		justify-content: center;
		margin-top: 2rem;
		font-size: 0.75rem;
	}

	.legal a {
		color: var(--faint);
		text-decoration: none;
	}

	.legal a:hover {
		color: var(--ink);
		text-decoration: underline;
	}
</style>
