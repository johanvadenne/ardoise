<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import {
		DEFAULT_WEIGHT,
		sharePercentages,
		weightOn,
		weightsOn,
		type SerializedProjections,
	} from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import { setMemberWeight } from '$lib/commands/members.js';
	import { loadProjections, replayGroup } from '$lib/replay.js';
	import InfoHint from '$lib/components/InfoHint.svelte';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;

	/**
	 * Cet écran ne demande **jamais** un revenu, et l'application n'a nulle part
	 * où en ranger un : ni champ, ni événement, ni colonne. Ce qu'on saisit ici
	 * est un nombre de parts, sans unité — « je porte deux parts quand tu en
	 * portes une ». 1 600 € contre 3 200 € et 1 contre 2 donnent exactement la
	 * même répartition, et seule la seconde formulation reste à l'écran.
	 *
	 * Le poids traverse le journal, donc les autres appareils du groupe le
	 * reçoivent techniquement. C'est précisément pour ça qu'il ne doit rien
	 * porter d'autre qu'un rapport : ce que le groupe lit, ici comme ailleurs,
	 * c'est un pourcentage.
	 */
	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let loading = $state(true);
	let saving = $state(false);
	let error = $state<string | null>(null);
	let saved = $state(false);

	const today = new Date().toISOString().slice(0, 10);
	let weightInput = $state('1');
	let effectiveDate = $state(today);

	const members = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const me = $derived(members.find((m) => m.memberId === session?.memberId) ?? null);
	const myWeight = $derived(me ? weightOn(me, today) : DEFAULT_WEIGHT);
	const history = $derived([...(me?.weights ?? [])].reverse());

	/** L'aperçu tel que le groupe le verra, une fois le réglage enregistré. */
	const preview = $derived.by(() => {
		if (!me) return null;
		const parsed = parseFloat(weightInput.replace(',', '.'));
		if (!(parsed > 0)) return null;
		const current = weightsOn(members, members.map((m) => m.memberId), effectiveDate);
		const simulated = new Map(current);
		simulated.set(me.memberId, parsed);
		return sharePercentages(simulated);
	});

	/** Tout le monde au même poids : le prorata ne changerait alors rien. */
	const everyoneEqual = $derived.by(() => {
		if (!preview || preview.size < 2) return false;
		const values = [...preview.values()];
		return values.every((v) => Math.abs(v - values[0]!) < 0.05);
	});

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {
			// Hors ligne : le réglage est déjà appliqué localement.
		});
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
		weightInput = String(myWeight);
		loading = false;
	});

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		if (!session) return;
		error = null;
		saved = false;

		const parsed = parseFloat(weightInput.replace(',', '.'));
		if (!(parsed > 0) || !Number.isFinite(parsed)) {
			error = 'Indiquez un nombre de parts strictement positif.';
			return;
		}

		saving = true;
		try {
			await setMemberWeight(groupId, session.memberId, parsed, effectiveDate);
			projections = await replayGroup(groupId);
			syncInBackground();
			saved = true;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’enregistrer ce réglage.';
		} finally {
			saving = false;
		}
	}

	function setPreset(value: number) {
		weightInput = String(value);
		saved = false;
	}
</script>

<svelte:head>
	<title>Ma part · Ardoise</title>
</svelte:head>

<main class="page">
	<h1>Ma part</h1>
	<p class="lede">Le nombre de parts que vous portez.</p>
	<InfoHint label="À quoi servent les parts">
		<p>Partager moitié-moitié est mathématiquement égal, et pas toujours juste.</p>
		<p>Ces parts ne s'appliquent qu'aux dépenses réparties « au prorata ».</p>
	</InfoHint>

	<!-- Le premier bloc de l'écran dit ce qui n'est pas demandé. C'est
	     volontaire : sans lui, « ma part » se lit comme une case où déclarer son
	     salaire à ses colocataires. -->
	<InfoHint
		summary="On ne vous demande pas vos revenus."
		label="En savoir plus sur la confidentialité"
	>
		<p>
			Aucun montant n'est saisi ici, et l'application n'a aucun endroit pour en stocker un. Vous
			indiquez seulement un rapport : une part, deux parts.
		</p>
		<p>Le groupe ne voit que le pourcentage qui en découle.</p>
	</InfoHint>

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	{#if loading}
		<p class="muted">Chargement…</p>
	{:else if !me}
		<p class="alert alert-error" role="alert">
			Impossible de vous retrouver dans ce groupe sur cet appareil.
		</p>
	{:else}
		<div class="section-head"><h2>Combien de parts portez-vous ?</h2></div>
		<section class="card block">
			<form class="form" onsubmit={handleSubmit}>
				<div class="presets">
					<button type="button" class="btn btn-secondary btn-sm" onclick={() => setPreset(1)}>
						Une part
					</button>
					<button type="button" class="btn btn-secondary btn-sm" onclick={() => setPreset(1.5)}>
						Une part et demie
					</button>
					<button type="button" class="btn btn-secondary btn-sm" onclick={() => setPreset(2)}>
						Deux parts
					</button>
				</div>

				<div class="field-row">
					<label class="field">
						Mes parts
						<input
							type="text"
							inputmode="decimal"
							class="tabular"
							bind:value={weightInput}
							oninput={() => (saved = false)}
							required
						/>
					</label>

					<label class="field">
						À partir du
						<input type="date" bind:value={effectiveDate} required />
					</label>
				</div>

				<!-- La non-rétroactivité, dite là où la date se choisit plutôt que
				     dans une note de bas de page. C'est elle qui rend sûr le fait de
				     corriger son poids : rien de ce qui est déjà réparti ne bouge. -->
				<p class="hint">
					Ce réglage vaut pour les dépenses datées de ce jour et après. Les dépenses déjà réparties
					gardent leur ventilation, y compris dans les périodes clôturées.
				</p>

				{#if preview}
					<div class="preview">
						<h3>Ce que le groupe verra</h3>
						<ul>
							{#each members as member (member.memberId)}
								<li>
									<span class="who">{member.name}</span>
									<span class="pct tabular">
										{preview.get(member.memberId)?.toLocaleString('fr-FR') ?? ' '} %
									</span>
								</li>
							{/each}
						</ul>
						{#if everyoneEqual}
							<p class="hint">
								Tout le monde porte la même part : une répartition « au prorata » donnerait le même
								résultat que des parts égales.
							</p>
						{/if}
					</div>
				{/if}

				<button class="btn btn-accent btn-block" type="submit" disabled={saving}>
					{saving ? 'Enregistrement…' : 'Enregistrer ma part'}
				</button>
			</form>

			{#if saved}
				<p class="hint saved">Part enregistrée ✓</p>
			{/if}
		</section>

		{#if history.length > 0}
			<div class="section-head"><h2>Vos réglages successifs</h2></div>
			<ul class="rows card">
				{#each history as entry (entry.effectiveDate)}
					<li>
						<span class="who">
							{entry.weight.toLocaleString('fr-FR')} part{entry.weight > 1 ? 's' : ''}
						</span>
						<span class="muted">à partir du {entry.effectiveDate}</span>
					</li>
				{/each}
			</ul>
			<InfoHint label="Comment l'historique est utilisé">
				<p>
					L'historique sert au calcul : une dépense de mars se répartit avec la part de mars, même
					si vous l'avez changée depuis.
				</p>
			</InfoHint>
		{:else}
			<InfoHint summary="Aucun réglage pour l'instant." label="Ce que ça change">
				<p>
					Sans réglage, vous portez une part comme tout le monde, et les répartitions « au prorata »
					se comportent exactement comme des parts égales.
				</p>
			</InfoHint>
		{/if}
	{/if}
</main>

<style>

	.block {
		padding: 1.1rem;
	}

	.presets {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-bottom: 0.25rem;
	}

	.preview {
		border: 1px solid var(--line);
		border-radius: var(--r);
		background: var(--surface-3);
		padding: 0.85rem 1rem;
	}

	.preview h3 {
		margin: 0 0 0.5rem;
		font-size: 0.8rem;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--faint);
	}

	.preview ul {
		list-style: none;
		padding: 0;
		margin: 0;
	}

	.preview li {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
		padding: 0.35rem 0;
		font-size: 0.9rem;
		color: var(--ink-2);
	}

	.preview li + li {
		border-top: 1px solid var(--line);
	}

	.preview .hint {
		margin-bottom: 0;
	}

	.who {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.pct {
		flex: none;
		font-weight: 600;
	}

	.saved {
		color: var(--accent-ink);
		font-weight: 600;
	}
</style>
