<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { PRICING_CENTS, type PricingPlan, type SerializedProjections } from '@zero/core';
	import {
		ApiError,
		cancelSubscription,
		fetchSubscription,
		startCheckout,
		type SubscriptionInfo,
	} from '$lib/api-client.js';
	import InfoHint from '$lib/components/InfoHint.svelte';
	import { createExpense } from '$lib/commands/expenses.js';
	import { formatMoney } from '$lib/format.js';
	import { loadProjections } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { canOfferSubscription } from '$lib/platform.js';

	const groupId = page.params.groupId as string;

	// Tarifs fixes en euros (section 8 du doc produit, `PRICING_CENTS` dans
	// @zero/core), indépendants de la devise choisie pour les dépenses du
	// groupe — Stripe facture toujours en EUR.
	const PLANS: readonly {
		plan: PricingPlan;
		label: string;
		amountCents: number;
		period: string;
		note?: string;
		best?: boolean;
	}[] = [
		{
			plan: 'monthly',
			label: 'Mensuel',
			amountCents: PRICING_CENTS.monthly,
			period: 'par mois',
			note: 'Résiliable à tout moment, en un bouton.',
		},
		{
			plan: 'yearly',
			label: 'Annuel',
			amountCents: PRICING_CENTS.yearly,
			period: 'par an',
			note: `Soit ${formatMoney(Math.round(PRICING_CENTS.yearly / 12), 'EUR')} par mois.`,
			best: true,
		},
		{
			plan: 'lifetime',
			label: 'À vie',
			amountCents: PRICING_CENTS.lifetime,
			period: 'une seule fois',
			note: 'Aucun renouvellement, jamais.',
		},
	];

	const UNLOCKED = [
		'Dépenses récurrentes générées chaque mois',
		'Profils de répartition réutilisables',
		'Clôture mensuelle avec report de solde',
		'Exports détaillés CSV et PDF',
		'Justificatifs au-delà des 20 premiers',
	];

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let subscription = $state<SubscriptionInfo | null>(null);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let checkoutPlan = $state<PricingPlan | null>(null);
	let canceling = $state(false);
	let confirmingCancel = $state(false);
	let addingExpense = $state<PricingPlan | null>(null);
	let expenseAdded = $state(false);

	// V2 § 2 : dans une coque installée depuis un magasin, l'application
	// n'affiche **aucun prix** et ne propose **aucun achat**. On ne conteste pas
	// les règles d'Apple sur les achats intégrés, on reste hors de leur
	// périmètre — et la marge reste entière.
	const canSubscribe = canOfferSubscription();

	const activeMembers = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const currentPlan = $derived(PLANS.find((p) => p.plan === subscription?.plan) ?? null);

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
		try {
			subscription = await fetchSubscription(groupId, session.deviceToken);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de récupérer votre abonnement.';
		} finally {
			loading = false;
		}
	});

	async function handleSubscribe(plan: PricingPlan) {
		if (!session) return;
		checkoutPlan = plan;
		error = null;
		try {
			const { url } = await startCheckout(
				groupId,
				session.deviceToken,
				plan,
				`${location.origin}/groups/${groupId}/pricing`,
				`${location.origin}/groups/${groupId}/pricing`,
			);
			location.href = url;
		} catch (err) {
			if (err instanceof ApiError && err.code === 'payments_not_configured') {
				error = "Le paiement en ligne n'est pas encore disponible, revenez bientôt.";
			} else {
				error = err instanceof Error ? err.message : "Impossible de démarrer l'abonnement.";
			}
			checkoutPlan = null;
		}
	}

	// L215-1-1 : bouton toujours visible sur cette page, aucun appel ni justificatif —
	// un clic pour l'ouvrir, un clic pour confirmer.
	async function handleCancel() {
		if (!session) return;
		confirmingCancel = false;
		canceling = true;
		error = null;
		try {
			await cancelSubscription(groupId, session.deviceToken);
			subscription = await fetchSubscription(groupId, session.deviceToken);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de résilier pour le moment.';
		} finally {
			canceling = false;
		}
	}

	async function handleAddAsExpense(plan: PricingPlan, amountCents: number, label: string) {
		if (!session || activeMembers.length === 0) return;
		addingExpense = plan;
		error = null;
		try {
			await createExpense({
				groupId,
				label: `Abonnement Ardoise (${label.toLowerCase()})`,
				date: new Date().toISOString().slice(0, 10),
				payers: new Map([[session.memberId, amountCents]]),
				amountCents,
				split: { mode: 'equal', memberIds: activeMembers.map((m) => m.memberId) },
			});
			expenseAdded = true;
		} catch (err) {
			error = err instanceof Error ? err.message : "Impossible d'ajouter la dépense.";
		} finally {
			addingExpense = null;
		}
	}
</script>

<svelte:head>
	<title>Abonnement · Ardoise</title>
</svelte:head>

<main class="page">
	<h1>Abonnement du groupe</h1>
	<p class="lede">Un abonnement par groupe, pas par personne.</p>
	<InfoHint label="Ce que l'abonnement change">
		<p>Ardoise reste gratuit pour l'usage courant, et la lecture n'est jamais bloquée.</p>
		<p>Une seule personne paie, tout le groupe en profite.</p>
	</InfoHint>

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	{#if loading}
		<p class="muted">Chargement…</p>
	{:else if subscription?.entitled}
		<section class="card current">
			<p class="current-head">
				<span class="badge badge-accent">Actif</span>
				{#if currentPlan}<strong>Formule {currentPlan.label.toLowerCase()}</strong>{/if}
			</p>
			{#if subscription.currentPeriodEnd}
				<p class="renew">
					Renouvellement le {new Date(subscription.currentPeriodEnd).toLocaleDateString('fr-FR')}.
				</p>
			{:else if subscription.status === 'lifetime'}
				<p class="renew">Aucun renouvellement : c'est réglé une fois pour toutes.</p>
			{/if}

			{#if currentPlan}
				<button
					class="btn btn-secondary btn-block share"
					onclick={() => handleAddAsExpense(currentPlan.plan, currentPlan.amountCents, currentPlan.label)}
					disabled={addingExpense !== null || expenseAdded || activeMembers.length === 0}
				>
					{#if expenseAdded}
						Ajouté aux dépenses ✓
					{:else if addingExpense === currentPlan.plan}
						Ajout…
					{:else}
						Partager le coût entre les membres
					{/if}
				</button>
				<p class="hint">
					Crée une dépense de {formatMoney(currentPlan.amountCents, 'EUR')} répartie également entre
					les {activeMembers.length} membre(s), soit environ
					{formatMoney(Math.round(currentPlan.amountCents / Math.max(activeMembers.length, 1)), 'EUR')}
					chacun.
				</p>
			{/if}

			{#if subscription.status !== 'lifetime'}
				<div class="cancel-zone">
					{#if confirmingCancel}
						<p class="cancel-text">
							L'abonnement restera actif jusqu'à la fin de la période déjà payée. Vos données ne
							sont ni supprimées ni bloquées en lecture.
						</p>
						<div class="actions">
							<button class="btn btn-danger" onclick={handleCancel} disabled={canceling}>
								{canceling ? 'Résiliation…' : 'Confirmer la résiliation'}
							</button>
							<button class="btn btn-ghost" onclick={() => (confirmingCancel = false)}>Annuler</button>
						</div>
					{:else}
						<button class="btn btn-ghost cancel" onclick={() => (confirmingCancel = true)} disabled={canceling}>
							Résilier mon abonnement
						</button>
					{/if}
				</div>
			{/if}
		</section>
	{:else}
		<div class="section-head"><h2>Ce que l'abonnement débloque</h2></div>
		<ul class="unlocked card">
			{#each UNLOCKED as feature (feature)}
				<li>{feature}</li>
			{/each}
		</ul>
		<!-- Relie le repère vu ailleurs dans l'application à cette page : sans
		     ça, l'étincelle reste un signe qu'on ne sait pas lire. -->
		<p class="hint">Dans l'application, ces fonctions sont signalées par ✨.</p>

		{#if !canSubscribe}
			<!-- Coque installée depuis un magasin : aucun montant, aucun bouton
			     d'achat. La souscription se fait sur le site, et l'application se
			     contente ensuite de reconnaître un groupe déjà abonné. -->
			<p class="alert alert-info store-notice">
				L'abonnement se souscrit depuis le site d'Ardoise, dans un navigateur. Une fois le groupe
				abonné, cette application le reconnaîtra toute seule.
			</p>
		{:else}
			<div class="section-head"><h2>Formules</h2></div>
			<div class="plans">
				{#each PLANS as p (p.plan)}
				<article class="card plan" class:best={p.best}>
					{#if p.best}<span class="badge badge-accent best-badge">Le plus choisi</span>{/if}
					<h3>{p.label}</h3>
					<p class="price tabular">
						{formatMoney(p.amountCents, 'EUR')}
						<span class="period">{p.period}</span>
					</p>
					{#if p.note}<p class="note">{p.note}</p>{/if}
					<button
						class="btn btn-block {p.best ? 'btn-accent' : 'btn-secondary'}"
						onclick={() => handleSubscribe(p.plan)}
						disabled={checkoutPlan !== null}
					>
						{checkoutPlan === p.plan ? 'Ouverture…' : 'Choisir cette formule'}
					</button>
				</article>
				{/each}
			</div>
		{/if}

		<p class="hint">
			Sans abonnement, tout ce qui est déjà enregistré reste lisible, modifiable et exportable. Seule
			la création de nouvelles récurrentes, de profils et la clôture sont concernées.
		</p>
	{/if}
</main>

<style>
	.current {
		padding: 1.1rem;
	}

	.current-head {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		margin: 0;
	}

	.renew {
		margin: 0.5rem 0 0;
		color: var(--muted);
		font-size: 0.9rem;
	}

	.share {
		margin-top: 1rem;
	}

	.cancel-zone {
		margin-top: 1.25rem;
		padding-top: 1rem;
		border-top: 1px solid var(--line);
	}

	.cancel {
		padding-inline: 0;
		text-decoration: underline;
	}

	.cancel-text {
		margin: 0 0 0.75rem;
		font-size: 0.9rem;
		color: var(--ink-2);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.store-notice {
		margin-top: 1.25rem;
	}

	.unlocked {
		list-style: none;
		margin: 0;
		padding: 0.9rem 1rem;
	}

	.unlocked li {
		position: relative;
		padding-left: 1.5rem;
		font-size: 0.9rem;
		line-height: 1.5;
	}

	.unlocked li + li {
		margin-top: 0.5rem;
	}

	.unlocked li::before {
		content: '✓';
		position: absolute;
		left: 0;
		color: var(--accent);
		font-weight: 700;
	}

	.plans {
		display: grid;
		gap: 0.75rem;
	}

	.plan {
		position: relative;
		padding: 1.1rem;
	}

	.plan.best {
		border-color: var(--accent);
		box-shadow: var(--shadow-2);
	}

	.best-badge {
		position: absolute;
		top: -0.65rem;
		right: 1rem;
		background: var(--surface);
	}

	.plan h3 {
		margin: 0;
		font-size: 1rem;
	}

	.price {
		margin: 0.2rem 0 0;
		font-size: 1.6rem;
		font-weight: 700;
		letter-spacing: -0.02em;
	}

	.period {
		font-size: 0.85rem;
		font-weight: 500;
		color: var(--muted);
		letter-spacing: 0;
	}

	.note {
		margin: 0.15rem 0 0.9rem;
		color: var(--muted);
		font-size: 0.85rem;
	}
</style>
