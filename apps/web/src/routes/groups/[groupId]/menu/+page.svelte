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

	// Tout ce qui se règle une fois puis s'oublie. Ces écrans encombraient
	// auparavant l'en-tête de la section « Dépenses » de l'accueil, sous la
	// forme de six petits liens texte alignés — invisibles et intouchables au
	// pouce.
	//
	// Regroupées en sections plutôt qu'en une liste plate de quinze lignes :
	// au-delà d'une poignée d'entrées, une liste sans hiérarchie oblige à tout
	// relire pour retrouver la bonne. L'ordre des sections suit la fréquence
	// d'usage probable — le groupe et la répartition d'abord, l'administratif
	// à la fin — pas l'ordre dans lequel les fonctions ont été construites.
	const sections = $derived([
		{
			title: 'Groupe',
			entries: [
				{
					href: `${base}/members`,
					emoji: '👥',
					title: 'Membres et invitation',
					premium: false,
					hint: 'Ajouter, renommer ou retirer quelqu’un, générer un lien de partage.',
				},
				{
					href: `${base}/categories`,
					emoji: '🏷️',
					title: 'Catégories',
					hint: 'Ajouter vos propres catégories, masquer celles qui ne servent pas.',
					premium: false,
				},
				{
					href: `${base}/settings`,
					emoji: '⚙️',
					title: 'Paramètres et données',
					hint: 'Exporter la totalité du groupe, ou le supprimer définitivement.',
					premium: false,
				},
			],
		},
		{
			title: 'Répartition',
			entries: [
				{
					href: `${base}/profiles`,
					emoji: '⚖️',
					title: 'Profils de répartition',
					hint: 'Enregistrer une répartition réutilisable, comme « Courses 40/40/20 ».',
					premium: true,
				},
				{
					href: `${base}/recurring`,
					emoji: '🔁',
					title: 'Dépenses récurrentes',
					hint: 'Loyer, box, électricité : saisis une fois, générés chaque mois.',
					premium: true,
				},
				{
					href: `${base}/weight`,
					emoji: '🎚️',
					title: 'Ma part',
					hint: 'Porter plus ou moins que les autres, sans jamais déclarer un revenu.',
					premium: false,
				},
			],
		},
		{
			title: 'Argent hors dépenses',
			// Quatre registres proches : sans repère, choisir le bon suppose de
			// lire les quatre indices avant de cliquer. Une ligne d'aiguillage
			// répond à la question avant qu'elle ne se pose.
			intro:
				'Un dépannage personnel → Prêts. Une caution → Dépôts. Une collecte avant un achat commun → Appels de fonds. Un service rendu sans argent → Contributions.',
			entries: [
				{
					href: `${base}/fund-calls`,
					emoji: '🪙',
					title: 'Appels de fonds',
					hint: 'Faire verser chacun d’avance pour une dépense qui se prépare.',
					premium: false,
				},
				{
					href: `${base}/contributions`,
					emoji: '🤝',
					title: 'Contributions',
					hint: 'Les kilomètres, l’hébergement, le temps donné : ce qui compte sans être payé.',
					premium: false,
				},
				{
					href: `${base}/loans`,
					emoji: '🤲',
					title: 'Prêts entre membres',
					hint: 'Un dépannage personnel, suivi à part des charges du mois.',
					premium: false,
				},
				{
					href: `${base}/deposits`,
					emoji: '🔐',
					title: 'Dépôts de garantie',
					hint: 'Qui a versé quelle caution, et ce qui lui est rendu au départ.',
					premium: false,
				},
			],
		},
		{
			title: 'Vous',
			entries: [
				{
					href: `${base}/notifications`,
					emoji: '🔔',
					title: 'Vos notifications',
					hint: 'Recevoir votre solde par email à la clôture, ou ne rien recevoir.',
					premium: false,
				},
				{
					href: `${base}/iban`,
					emoji: '🏦',
					title: 'Votre IBAN',
					hint: 'Pour qu’on vous rembourse par QR code, sans recopier un numéro.',
					premium: false,
				},
				{
					href: `${base}/devices`,
					emoji: '📱',
					title: 'Appareils connectés',
					hint: 'Voir qui est connecté, et révoquer un téléphone perdu ou vendu.',
					premium: false,
				},
			],
		},
		{
			title: 'Autres',
			entries: [
				{
					href: `${base}/duplicate`,
					emoji: '📄',
					title: 'Dupliquer le groupe',
					hint: 'Repartir à zéro pour la rentrée, en gardant profils et récurrentes.',
					premium: false,
				},
				{
					href: `${base}/pricing`,
					emoji: '⭐',
					title: 'Abonnement du groupe',
					hint: 'Formule en cours, changement de formule et résiliation.',
					premium: false,
				},
			],
		},
	]);
</script>

<svelte:head>
	<title>Plus · Ardoise</title>
</svelte:head>

<main class="page">
	<h1>Plus</h1>

	{#each sections as section (section.title)}
		<div class="section-head"><h2>{section.title}</h2></div>
		{#if section.intro}
			<p class="section-intro">{section.intro}</p>
		{/if}
		<ul class="entries">
			{#each section.entries as entry (entry.href)}
				<li>
					<a href={entry.href}>
						<!-- Une icône par entrée : quinze lignes de texte se ressemblent
						     toutes, et on les relisait entièrement pour retrouver la
						     bonne. L'émoji sert de repère, pas de décoration. -->
						<span class="entry-icon" aria-hidden="true">{entry.emoji}</span>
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
	{/each}
</main>

<style>
	h1 {
		font-size: 1.5rem;
		margin: 0 0 1.25rem;
	}

	.section-intro {
		margin: 0 0 0.6rem;
		padding-inline: 0.15rem;
		color: var(--muted);
		font-size: 0.82rem;
		line-height: 1.5;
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

	.entry-icon {
		flex: none;
		width: 1.75rem;
		font-size: 1.2rem;
		line-height: 1;
		text-align: center;
	}

	.entries a {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.9rem 1rem;
		text-decoration: none;
		color: var(--ink);
	}

	.entries a:hover {
		background: var(--surface-3);
	}

	.text {
		display: flex;
		flex: 1;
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

</style>
