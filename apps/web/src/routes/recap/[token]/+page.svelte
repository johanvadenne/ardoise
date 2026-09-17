<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { fetchPublicRecap, unsubscribeFromRecap, type PublicRecap } from '$lib/api-client.js';
	import { formatDateShort, formatMoney, formatMonth, shiftMonth } from '$lib/format.js';

	/**
	 * Consultation en lecture seule (V1.1, lot C).
	 *
	 * Cette page est faite pour quelqu'un qui n'a **rien** : pas de compte, pas
	 * d'application, parfois pas l'envie. Le lien reçu par email suffit, et rien
	 * ici ne peut modifier quoi que ce soit — le jeton n'ouvre qu'en lecture, et
	 * seulement les chiffres de cette personne.
	 */
	const token = page.params.token as string;

	let data = $state<PublicRecap | null>(null);
	let month = $state(new Date().toISOString().slice(0, 7));
	let loading = $state(true);
	let error = $state<string | null>(null);
	let unsubscribed = $state(false);
	let confirmingUnsubscribe = $state(false);

	const currency = $derived(data?.currency ?? 'EUR');

	async function load(target: string) {
		loading = true;
		error = null;
		try {
			data = await fetchPublicRecap(token, target);
			month = target;
		} catch {
			error = "Ce lien n'est plus valide. Demandez-en un nouveau à un membre du groupe.";
		} finally {
			loading = false;
		}
	}

	onMount(async () => {
		// Le lien de désinscription des emails pointe ici avec ce paramètre :
		// on ouvre alors la page directement sur la confirmation.
		confirmingUnsubscribe = page.url.searchParams.get('desinscription') === '1';
		await load(page.url.searchParams.get('mois') ?? month);
	});

	async function handleUnsubscribe() {
		try {
			await unsubscribeFromRecap(token);
			unsubscribed = true;
			confirmingUnsubscribe = false;
		} catch {
			error = 'Impossible de vous désinscrire pour le moment.';
		}
	}
</script>

<svelte:head>
	<title>Votre récapitulatif · Ardoise</title>
	<!-- Un lien privé n'a rien à faire dans un index de moteur de recherche. -->
	<meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main class="page">
	{#if unsubscribed}
		<h1>C'est fait</h1>
		<p class="lede">
			Vous ne recevrez plus d'email de ce groupe. Vos dépenses et votre solde, eux, ne changent pas :
			seuls les envois s'arrêtent.
		</p>
	{:else if loading}
		<p class="muted loading">Chargement…</p>
	{:else if error}
		<h1>Lien inutilisable</h1>
		<p class="alert alert-error" role="alert">{error}</p>
	{:else if data}
		<p class="kicker">{data.groupName}</p>
		<h1>{data.recap.memberName}</h1>

		<nav class="stepper" aria-label="Choix du mois">
			<button class="btn-icon" onclick={() => load(shiftMonth(month, -1))} aria-label="Mois précédent">
				‹
			</button>
			<span class="month">{formatMonth(month)}</span>
			<button class="btn-icon" onclick={() => load(shiftMonth(month, 1))} aria-label="Mois suivant">
				›
			</button>
		</nav>

		<section class="card hero">
			<p class="hero-label">
				{#if data.recap.balance === 0}
					Vous êtes à jour
				{:else if data.recap.balance > 0}
					On vous doit
				{:else}
					Vous devez
				{/if}
			</p>
			<p
				class="hero-amount tabular"
				class:amount-positive={data.recap.balance > 0}
				class:amount-negative={data.recap.balance < 0}
				class:amount-settled={data.recap.balance === 0}
			>
				{formatMoney(Math.abs(data.recap.balance), currency)}
			</p>
		</section>

		<div class="section-head"><h2>Sur le mois</h2></div>
		<ul class="rows card">
			<li>
				<span class="label">Vous avez avancé</span>
				<span class="tabular">{formatMoney(data.recap.paid, currency)}</span>
			</li>
			<li>
				<span class="label">Votre part</span>
				<span class="tabular">{formatMoney(data.recap.owed, currency)}</span>
			</li>
			<li>
				<span class="label">Dépensé par le groupe</span>
				<span class="tabular">{formatMoney(data.recap.groupTotal, currency)}</span>
			</li>
		</ul>

		<div class="section-head"><h2>Vos lignes</h2></div>
		<ul class="rows card">
			{#each data.recap.lines as line (line.date + line.label)}
				<li>
					<span class="day">{formatDateShort(line.date)}</span>
					<span class="label">
						{line.label}
						{#if line.paidByMe}<span class="badge">payé par vous</span>{/if}
					</span>
					<span class="tabular">{formatMoney(line.share, currency)}</span>
				</li>
			{:else}
				<li class="empty">Aucune dépense ne vous concernait ce mois-ci.</li>
			{/each}
		</ul>

		<div class="unsub">
			{#if confirmingUnsubscribe}
				<p class="hint">Ne plus recevoir d'email de ce groupe ?</p>
				<div class="unsub-actions">
					<button class="btn btn-danger btn-sm" onclick={handleUnsubscribe}>
						Me désinscrire
					</button>
					<button class="btn btn-ghost btn-sm" onclick={() => (confirmingUnsubscribe = false)}>
						Annuler
					</button>
				</div>
			{:else}
				<button class="btn btn-ghost btn-sm" onclick={() => (confirmingUnsubscribe = true)}>
					Ne plus recevoir ces emails
				</button>
			{/if}
		</div>

		<p class="hint">
			Cette page est en lecture seule. Pour saisir des dépenses, il faut rejoindre le groupe dans
			l'application.
		</p>
	{/if}
</main>

<style>
	.loading {
		text-align: center;
		padding: 3rem 0;
	}

	.kicker {
		margin: 0;
		color: var(--muted);
		font-size: 0.85rem;
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}

	.stepper {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		margin: 1rem 0;
	}

	.stepper .btn-icon {
		font-size: 1.5rem;
		border-color: var(--line);
		background: var(--surface);
	}

	.month {
		flex: 1;
		text-align: center;
		font-weight: 600;
		text-transform: capitalize;
	}

	.hero {
		padding: 1.5rem 1.25rem;
		text-align: center;
	}

	.hero-label {
		margin: 0 0 0.35rem;
		color: var(--muted);
		font-size: 0.85rem;
		font-weight: 600;
	}

	.hero-amount {
		margin: 0;
		font-size: clamp(2rem, 11vw, 2.75rem);
		font-weight: 700;
		letter-spacing: -0.03em;
		line-height: 1.05;
	}

	.day {
		flex: none;
		width: 4.25rem;
		color: var(--muted);
		font-size: 0.8rem;
	}

	.label {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex: 1 1 8rem;
		min-width: 0;
	}

	.unsub {
		margin-top: 2rem;
		padding-top: 1rem;
		border-top: 1px solid var(--line);
	}

	.unsub-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
</style>
