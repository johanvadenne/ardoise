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
	import { createExpense } from '$lib/commands/expenses.js';
	import { formatMoney } from '$lib/format.js';
	import { loadCachedProjections } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';

	const groupId = page.params.groupId as string;

	// Tarifs fixes en euros (section 8 du doc produit, `PRICING_CENTS` dans
	// @zero/core), indépendants de la devise choisie pour les dépenses du
	// groupe — Stripe facture toujours en EUR.
	const PLANS: readonly { plan: PricingPlan; label: string; amountCents: number; blurb: string }[] = [
		{ plan: 'monthly', label: 'Mensuel', amountCents: PRICING_CENTS.monthly, blurb: '2,50 € par mois' },
		{ plan: 'yearly', label: 'Annuel', amountCents: PRICING_CENTS.yearly, blurb: '20 € par an' },
		{ plan: 'lifetime', label: 'À vie', amountCents: PRICING_CENTS.lifetime, blurb: '39 € une seule fois' },
	];

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let subscription = $state<SubscriptionInfo | null>(null);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let checkoutPlan = $state<PricingPlan | null>(null);
	let canceling = $state(false);
	let addingExpense = $state<PricingPlan | null>(null);
	let expenseAdded = $state(false);

	const activeMembers = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const currentPlanLabel = $derived(PLANS.find((p) => p.plan === subscription?.plan)?.label ?? null);

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadCachedProjections(groupId);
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
				error = "Le paiement en ligne n'est pas encore disponible — revenez bientôt.";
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
		if (!confirm('Résilier votre abonnement Zéro ? Il restera actif jusqu’à la fin de la période déjà payée.')) return;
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
				label: `Abonnement Zéro (${label.toLowerCase()})`,
				date: new Date().toISOString().slice(0, 10),
				payerId: session.memberId,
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
	<title>Tarifs — Zéro</title>
</svelte:head>

<main>
	<a class="back" href="/groups/{groupId}">← Retour</a>
	<h1>Tarifs</h1>
	<p class="intro">
		Zéro reste gratuit pour l'usage courant. Ces fonctions soutiennent le développement de
		l'application et débloquent les dépenses récurrentes, les profils de répartition personnalisés,
		la clôture de période et les exports détaillés.
	</p>

	{#if error}
		<p class="error">{error}</p>
	{/if}

	{#if loading}
		<p class="status">Chargement…</p>
	{:else if subscription?.entitled}
		<section class="current">
			<p>
				<strong>Abonnement actif{currentPlanLabel ? ` — ${currentPlanLabel}` : ''}.</strong>
				{#if subscription.currentPeriodEnd}
					Renouvellement le {new Date(subscription.currentPeriodEnd).toLocaleDateString('fr-FR')}.
				{/if}
			</p>
			{#if subscription.status !== 'lifetime'}
				<button class="cancel" onclick={handleCancel} disabled={canceling}>
					{canceling ? 'Résiliation…' : 'Résilier mon abonnement'}
				</button>
			{/if}
			{#if currentPlanLabel}
				{@const current = PLANS.find((p) => p.plan === subscription?.plan)}
				{#if current}
					<button
						class="secondary"
						onclick={() => handleAddAsExpense(current.plan, current.amountCents, current.label)}
						disabled={addingExpense !== null || expenseAdded || activeMembers.length === 0}
					>
						{#if expenseAdded}
							Ajouté aux dépenses ✓
						{:else if addingExpense === current.plan}
							Ajout…
						{:else}
							Ajouter comme dépense partagée
						{/if}
					</button>
					<p class="hint">
						Répartie également entre les {activeMembers.length} membre(s) — environ
						{formatMoney(Math.round(current.amountCents / activeMembers.length) || 0, 'EUR')} chacun.
					</p>
				{/if}
			{/if}
		</section>
	{:else}
		<div class="plans">
			{#each PLANS as p (p.plan)}
				<article class="plan">
					<h2>{p.label}</h2>
					<p class="price">{p.blurb}</p>
					<button onclick={() => handleSubscribe(p.plan)} disabled={checkoutPlan !== null}>
						{checkoutPlan === p.plan ? '…' : "S'abonner"}
					</button>
				</article>
			{/each}
		</div>
	{/if}
</main>

<style>
	main {
		max-width: 32rem;
		margin: 0 auto;
		padding: 2rem 1.5rem;
		font-family: system-ui, sans-serif;
	}

	.back {
		color: #666;
		text-decoration: none;
		font-size: 0.9rem;
	}

	.intro {
		color: #555;
		font-size: 0.9rem;
	}

	.status {
		color: #666;
		font-size: 0.9rem;
	}

	.error {
		color: #b00020;
		font-size: 0.9rem;
	}

	.plans {
		display: grid;
		gap: 1rem;
		margin-top: 1.5rem;
	}

	.plan {
		border: 1px solid #ddd;
		border-radius: 0.6rem;
		padding: 1rem 1.2rem;
	}

	.plan h2 {
		margin: 0 0 0.2rem;
		font-size: 1.1rem;
	}

	.price {
		color: #555;
		margin: 0 0 0.8rem;
	}

	.current {
		margin-top: 1.5rem;
		border: 1px solid #ddd;
		border-radius: 0.6rem;
		padding: 1rem 1.2rem;
	}

	.hint {
		color: #666;
		font-size: 0.85rem;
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

	button.secondary {
		background: transparent;
		color: #111;
		border: 1px solid #ccc;
		margin-top: 0.5rem;
	}

	button.cancel {
		background: transparent;
		color: #b00020;
		border: 1px solid #b00020;
		margin-top: 0.75rem;
		display: block;
	}

	button:disabled {
		opacity: 0.6;
		cursor: default;
	}
</style>
