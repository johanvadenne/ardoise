<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { memberCan, type SerializedProjections } from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import { revokeDevice } from '$lib/commands/roles.js';
	import {
		clearLockCode,
		hasLockCode,
		isLockCodeSupported,
		MIN_LOCK_CODE_LENGTH,
		setLockCode,
	} from '$lib/group-lock.js';
	import { loadProjections, replayGroup } from '$lib/replay.js';
	import InfoHint from '$lib/components/InfoHint.svelte';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let confirmingId = $state<string | null>(null);
	let revoking = $state<string | null>(null);

	const members = $derived(projections?.members ?? []);
	const me = $derived(members.find((m) => m.memberId === session?.memberId));
	const iAmAdmin = $derived(memberCan(me, 'manage_roles'));
	const memberNameById = $derived(new Map(members.map((m) => [m.memberId, m.name])));
	const devices = $derived(projections?.devices ?? []);

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {
			// Hors ligne : la révocation part à la prochaine synchronisation. Tant
			// qu'elle n'est pas passée, l'appareil visé continue d'écrire — on ne
			// promet donc rien de plus que ce qui est vrai.
		});
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
		locked = await hasLockCode(groupId);
		loading = false;
		syncInBackground();
	});

	/** Le verrou par code, propre à cet appareil (V2, lot B5). */
	let locked = $state(false);
	let codeInput = $state('');
	let savingCode = $state(false);
	let codeMessage = $state<string | null>(null);
	/** HTTPS requis : voir `isLockCodeSupported`. */
	const codeSupported = isLockCodeSupported();

	async function handleSetCode(event: SubmitEvent) {
		event.preventDefault();
		savingCode = true;
		error = null;
		codeMessage = null;
		try {
			await setLockCode(groupId, codeInput);
			locked = true;
			codeInput = '';
			codeMessage = 'Code activé. Il sera demandé à la prochaine ouverture du groupe.';
		} catch (err) {
			error = err instanceof Error ? err.message : "Impossible d'activer ce code.";
		} finally {
			savingCode = false;
		}
	}

	async function handleClearCode(event: SubmitEvent) {
		event.preventDefault();
		savingCode = true;
		error = null;
		codeMessage = null;
		try {
			await clearLockCode(groupId, codeInput);
			locked = false;
			codeInput = '';
			codeMessage = 'Code retiré.';
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de retirer ce code.';
		} finally {
			savingCode = false;
		}
	}

	async function handleRevoke(deviceId: string) {
		confirmingId = null;
		revoking = deviceId;
		error = null;
		try {
			await revokeDevice(groupId, deviceId);
			projections = await replayGroup(groupId);
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de révoquer cet appareil.';
		} finally {
			revoking = null;
		}
	}
</script>

<svelte:head>
	<title>Appareils — Ardoise</title>
</svelte:head>

<main class="page">
	<h1>Appareils connectés</h1>
	<p class="lede">
		Chaque téléphone ou ordinateur qui a rejoint ce groupe apparaît ici. Un appareil perdu, vendu, ou
		celui d'un colocataire parti se révoque d'ici.
	</p>

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	{#if loading}
		<p class="muted">Chargement…</p>
	{:else if devices.length === 0}
		<p class="card empty">Aucun appareil enregistré pour l'instant.</p>
	{:else}
		<ul class="rows card devices">
			{#each devices as device (device.deviceId)}
				{@const isMine = device.deviceId === session?.deviceId}
				<li>
					{#if confirmingId === device.deviceId}
						<span class="confirm-text">
							Révoquer cet appareil de {memberNameById.get(device.memberId) ?? 'ce membre'} ?
						</span>
						<button class="btn btn-danger btn-sm" onclick={() => handleRevoke(device.deviceId)}>
							Révoquer
						</button>
						<button class="btn btn-ghost btn-sm" onclick={() => (confirmingId = null)}>
							Annuler
						</button>
					{:else}
						<span class="text">
							<span class="who">
								{memberNameById.get(device.memberId) ?? 'Membre inconnu'}
								{#if isMine}<span class="badge badge-accent">cet appareil</span>{/if}
							</span>
							<span class="id">{device.deviceId.slice(0, 8)}</span>
						</span>
						{#if iAmAdmin && !isMine}
							<button
								class="btn btn-secondary btn-sm"
								disabled={revoking === device.deviceId}
								onclick={() => (confirmingId = device.deviceId)}
							>
								{revoking === device.deviceId ? 'Révocation…' : 'Révoquer'}
							</button>
						{/if}
					{/if}
				</li>
			{/each}
		</ul>
	{/if}

	{#if !iAmAdmin && !loading}
		<p class="hint">Seul un administrateur peut révoquer un appareil.</p>
	{/if}

	<div class="section-head"><h2>Code de verrouillage</h2></div>
	<section class="card block">
		<p class="explain">
			Un code demandé à l'ouverture du groupe, sur <strong>cet appareil</strong>. Il protège contre
			quelqu'un qui attrape votre téléphone déverrouillé — pas contre grand-chose d'autre : les
			données restent lisibles par qui sait fouiller la mémoire du navigateur. C'est un verrou
			d'écran, pas un coffre-fort, et mieux vaut le savoir.
		</p>

		{#if !codeSupported}
			<p class="alert alert-info">
				Cette fonction demande une connexion sécurisée (HTTPS), ou l'ouverture depuis
				<code>localhost</code>. Sur une adresse locale en <code>http://</code>, le navigateur
				n'autorise pas le chiffrement nécessaire — le code ne pourrait donc rien protéger.
			</p>
		{:else if locked}
			<form class="form" onsubmit={handleClearCode}>
				<label class="field">
					Code actuel
					<input type="password" inputmode="numeric" autocomplete="off" bind:value={codeInput} />
				</label>
				<button class="btn btn-secondary" type="submit" disabled={savingCode}>
					{savingCode ? 'Retrait…' : 'Retirer le code'}
				</button>
			</form>
			<p class="hint">
				Le code en cours est demandé pour le retirer : sans ça, le verrou ne servirait à rien.
			</p>
		{:else}
			<form class="form" onsubmit={handleSetCode}>
				<label class="field">
					Nouveau code <span class="optional">— {MIN_LOCK_CODE_LENGTH} caractères au minimum</span>
					<input type="password" inputmode="numeric" autocomplete="off" bind:value={codeInput} />
				</label>
				<button class="btn btn-accent" type="submit" disabled={savingCode || !codeInput}>
					{savingCode ? 'Enregistrement…' : 'Activer le code'}
				</button>
			</form>
			<p class="hint">
				Le code ne quitte jamais cet appareil : il n'est ni synchronisé, ni envoyé au serveur, ni
				récupérable. Oublié, il faut retirer l'application et rejoindre le groupe avec une nouvelle
				invitation — les données, elles, ne sont pas perdues.
			</p>
		{/if}

		{#if codeMessage}
			<p class="hint saved">{codeMessage}</p>
		{/if}
	</section>

	<!-- Dire exactement ce que la révocation fait, et ce qu'elle ne fait pas.
	     « Révoquer » laisse croire à un effacement ; ici c'est un retrait de
	     droits, et l'historique reste entier — c'est voulu, un journal amputé
	     serait pire que le problème qu'on cherche à régler. -->
	<InfoHint summary="Un appareil révoqué ne peut plus rien lire ni écrire." label="En savoir plus sur la révocation">
		<p>Il lui faudra une nouvelle invitation pour revenir.</p>
		<p>
			Ce qu'il a saisi auparavant reste en place — dépenses, remboursements, justificatifs. On lui
			retire l'avenir, pas le passé.
		</p>
	</InfoHint>
	{#if !session?.deviceId}
		<p class="hint">
			Cet appareil s'est connecté avant que l'application ne retienne les identifiants d'appareil : il
			n'est donc pas reconnu dans la liste ci-dessus. Faites attention à ne pas le révoquer.
		</p>
	{/if}
</main>

<style>
	.devices li {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
	}

	.text {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-width: 0;
		gap: 0.15rem;
	}

	.who {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		font-weight: 600;
		font-size: 0.95rem;
	}

	.id {
		color: var(--faint);
		font-size: 0.78rem;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
	}
	.block {
		padding: 1.1rem;
	}

	.explain {
		margin: 0 0 1rem;
		color: var(--ink-2);
		font-size: 0.9rem;
		line-height: 1.55;
	}

	.optional {
		font-weight: 400;
		color: var(--muted);
	}

	.saved {
		color: var(--accent-ink);
		font-weight: 600;
	}
</style>
