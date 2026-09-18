<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { remapSplitMembers, splitInputFromJSON, type SerializedProjections } from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import InfoHint from '$lib/components/InfoHint.svelte';
	import { createGroup } from '$lib/api-client.js';
	import { addMember } from '$lib/commands/members.js';
	import { createRecurring } from '$lib/commands/recurring.js';
	import { createSplitProfile } from '$lib/commands/split-profiles.js';
	import { loadProjections } from '$lib/replay.js';
	import { getSession, saveSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let newName = $state('');
	let carry = $state<Record<string, boolean>>({});
	let working = $state(false);
	let error = $state<string | null>(null);
	let skipped = $state<string[]>([]);

	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const activeMembers = $derived((projections?.members ?? []).filter((m) => !m.removed));
	const others = $derived(activeMembers.filter((m) => m.memberId !== session?.memberId));
	const profiles = $derived(projections?.splitProfiles ?? []);
	const templates = $derived(projections?.recurringExpenses ?? []);

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
		newName = `${projections?.groups[0]?.name ?? 'Groupe'} (suite)`;
		// Tout le monde repris par défaut : c'est le cas courant d'une coloc qui
		// repart avec les mêmes personnes et un compteur remis à zéro.
		carry = Object.fromEntries(
			(projections?.members ?? []).filter((m) => !m.removed).map((m) => [m.memberId, true]),
		);
	});

	async function handleDuplicate(event: SubmitEvent) {
		event.preventDefault();
		if (!session || !newName.trim()) return;

		working = true;
		error = null;
		const notCopied: string[] = [];

		try {
			const created = await createGroup({
				name: newName.trim(),
				currency,
				founderName: session.memberName,
			});

			saveSession({
				groupId: created.groupId,
				groupName: newName.trim(),
				memberId: created.memberId,
				memberName: session.memberName,
				deviceToken: created.deviceToken,
			});

			const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => created.deviceToken);
			// Le groupe neuf n'existe localement qu'après cette première
			// synchronisation : sans elle, les membres qu'on va ajouter se
			// grefferaient sur un journal vide.
			await syncGroup(created.groupId, api);

			// Les identifiants changent tous : on garde la trace de qui devient qui,
			// pour retracer les profils et les récurrentes derrière.
			const idMap = new Map<string, string>([[session.memberId, created.memberId]]);
			for (const member of others) {
				if (!carry[member.memberId]) continue;
				idMap.set(member.memberId, await addMember(created.groupId, member.name));
			}

			for (const profile of profiles) {
				const definition = remapSplitMembers(splitInputFromJSON(profile.definition), idMap);
				if (!definition) {
					notCopied.push(`Profil « ${profile.name} »`);
					continue;
				}
				await createSplitProfile(created.groupId, profile.name, definition);
			}

			for (const template of templates) {
				const payerId = idMap.get(template.payerId);
				const split = remapSplitMembers(splitInputFromJSON(template.split), idMap);
				// Un modèle dont le payeur ne revient pas n'a plus de sens : on ne
				// désigne pas un payeur à sa place, on le signale.
				if (!payerId || !split) {
					notCopied.push(`Récurrente « ${template.label} »`);
					continue;
				}
				await createRecurring(created.groupId, {
					label: template.label,
					payerId,
					amountCents: template.amount,
					dayOfMonth: template.dayOfMonth,
					split,
				});
			}

			await syncGroup(created.groupId, api).catch(() => {
				// Hors ligne : tout est déjà local, la synchro suivra.
			});

			if (notCopied.length > 0) {
				skipped = notCopied;
				working = false;
				return;
			}

			await goto(`/groups/${created.groupId}/expenses`);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de dupliquer ce groupe.';
			working = false;
		}
	}
</script>

<svelte:head>
	<title>Dupliquer le groupe · Ardoise</title>
</svelte:head>

<main class="page">
	<h1>Dupliquer ce groupe</h1>
	<p class="lede">Repartir à neuf en gardant vos réglages.</p>
	<InfoHint label="Ce qui est repris, et ce qui ne l'est pas">
		<p>Sont repris : les profils de répartition et les dépenses récurrentes.</p>
		<p><strong>Aucune dépense, aucun solde</strong> n'est repris : c'est tout l'intérêt.</p>
	</InfoHint>

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	{#if skipped.length > 0}
		<div class="alert alert-warn">
			<p class="skipped-title">Le nouveau groupe est créé, mais tout n'a pas pu être repris :</p>
			<ul>
				{#each skipped as item (item)}
					<li>{item}</li>
				{/each}
			</ul>
			<p class="skipped-why">
				Ces éléments désignaient uniquement des personnes que vous n'avez pas reprises.
			</p>
		</div>
		<a class="btn btn-accent btn-block" href="/">Ouvrir le nouveau groupe</a>
	{:else}
		<form class="form" onsubmit={handleDuplicate}>
			<label class="field">
				Nom du nouveau groupe
				<input type="text" bind:value={newName} required />
			</label>

			<fieldset>
				<legend>Membres à reprendre</legend>
				<ul class="members">
					<li class="you">
						<span>{session?.memberName ?? 'Vous'}</span>
						<span class="badge">vous, toujours repris</span>
					</li>
					{#each others as member (member.memberId)}
						<li>
							<label class="row-label">
								<input type="checkbox" bind:checked={carry[member.memberId]} />
								<span>{member.name}</span>
							</label>
						</li>
					{/each}
				</ul>
				{#if others.length === 0}
					<p class="hint">Vous êtes seul dans ce groupe : il n'y a personne d'autre à reprendre.</p>
				{/if}
			</fieldset>

			<div class="card summary">
				<p>Sera recopié :</p>
				<ul>
					<li>{profiles.length} profil(s) de répartition</li>
					<li>{templates.length} dépense(s) récurrente(s)</li>
				</ul>
				<p class="summary-not">Ne sera pas recopié : les dépenses, les soldes, l'historique.</p>
			</div>

			<button class="btn btn-accent btn-block" type="submit" disabled={working || !newName.trim()}>
				{working ? 'Duplication…' : 'Créer le nouveau groupe'}
			</button>
		</form>
	{/if}
</main>

<style>
	fieldset {
		border: 1px solid var(--line);
		border-radius: var(--r-lg);
		background: var(--surface);
		padding: 0.85rem 1rem 1rem;
		margin: 0;
	}

	legend {
		padding-inline: 0.35rem;
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--ink-2);
	}

	.members {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.members li + li {
		border-top: 1px solid var(--line);
	}

	.row-label {
		display: flex;
		align-items: center;
		gap: 0.65rem;
		min-height: var(--tap);
		cursor: pointer;
	}

	.you {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		min-height: var(--tap);
		color: var(--muted);
	}

	.summary {
		padding: 0.9rem 1rem;
		font-size: 0.9rem;
	}

	.summary p {
		margin: 0 0 0.4rem;
		font-weight: 600;
	}

	.summary ul {
		margin: 0;
		padding-left: 1.2rem;
		color: var(--ink-2);
	}

	.summary-not {
		margin: 0.6rem 0 0;
		font-weight: 400;
		color: var(--muted);
	}

	.skipped-title {
		margin: 0 0 0.4rem;
		font-weight: 600;
	}

	.alert-warn ul {
		margin: 0;
		padding-left: 1.2rem;
	}

	.skipped-why {
		margin: 0.5rem 0 0;
	}
</style>
