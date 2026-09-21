<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import type { NotificationLevel, SerializedProjections } from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import {
		deleteFcmToken,
		deletePushSubscription,
		fetchMemberEmail,
		fetchVapidPublicKey,
		linkMemberEmail,
		saveFcmToken,
		savePushSubscription,
		sendTestPush,
		unlinkMemberEmail,
	} from '$lib/api-client.js';
	import InfoHint from '$lib/components/InfoHint.svelte';
	import { currentPushState, disablePush, enablePush, type PushState } from '$lib/push.js';
	import { currentFcmState, disableFcmPush, enableFcmPush, isFcmAvailable } from '$lib/push-fcm.js';
	import {
		collectPushDiagnostics,
		showLocalNotification,
		type PushDiagnostics,
	} from '$lib/push-diagnostics.js';
	import { setNotificationLevel } from '$lib/commands/members.js';
	import { loadProjections, replayGroup } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;

	const LEVELS: readonly { level: NotificationLevel; label: string; hint: string }[] = [
		{
			level: 'all',
			label: 'Tout',
			hint: 'Le récapitulatif mensuel, et les rappels quand vous n’avez rien saisi depuis deux semaines.',
		},
		{
			level: 'closures',
			label: 'Clôtures et soldes uniquement',
			hint: 'Un email par mois à la clôture, rien d’autre.',
		},
		{ level: 'none', label: 'Rien', hint: 'Aucun email, jamais. Sans exception.' },
	];

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let email = $state('');
	let linkedEmail = $state<string | null>(null);
	let loading = $state(true);
	let saving = $state(false);
	let error = $state<string | null>(null);
	let saved = $state(false);

	// Dans l'APK (Capacitor), c'est toujours vrai, et le Web Push (jamais
	// disponible dans une WebView) toujours faux : les deux chemins ne se
	// chevauchent jamais sur le même appareil.
	const usingFcm = isFcmAvailable();
	let pushState = $state<PushState>('unsupported');
	let pushBusy = $state(false);
	/** Vide tant qu'on n'a pas interrogé le serveur, ou s'il n'en a pas. */
	let vapidKey = $state('');
	let testing = $state(false);
	let testSent = $state(false);
	let diagnostics = $state<PushDiagnostics | null>(null);
	let localBusy = $state(false);

	async function handleLocalNotification() {
		localBusy = true;
		error = null;
		try {
			await showLocalNotification();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Affichage impossible.';
		} finally {
			localBusy = false;
			diagnostics = await collectPushDiagnostics();
		}
	}

	async function handleTestPush() {
		if (!session) return;
		testing = true;
		error = null;
		try {
			const { delivered } = await sendTestPush(groupId, session.deviceToken);
			if (delivered === 0) {
				// Zéro appareil touché : l'abonnement de ce navigateur n'est pas
				// enregistré pour ce groupe. Le dire, plutôt que d'afficher un
				// succès qui ferait chercher la panne du côté du téléphone.
				error = 'Aucun appareil enregistré pour vous dans ce groupe. Désactivez puis réactivez les notifications ci-dessus.';
				return;
			}
			testSent = true;
			setTimeout(() => (testSent = false), 4000);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Envoi impossible.';
		} finally {
			testing = false;
		}
	}

	const me = $derived(
		(projections?.members ?? []).find((m) => m.memberId === session?.memberId) ?? null,
	);
	const level = $derived<NotificationLevel>(me?.notificationLevel ?? 'all');
	// Le nom du groupe dans le titre : ces réglages sont par groupe, et rien à
	// l'écran ne disait lequel on était en train de régler.
	const groupName = $derived(projections?.groups[0]?.name ?? session?.groupName ?? '');

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {});
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
		try {
			const result = await fetchMemberEmail(groupId, session.deviceToken, session.memberId);
			linkedEmail = result.email;
			email = result.email ?? '';
		} catch {
			// Hors ligne : on ne sait pas, on ne prétend pas savoir.
			linkedEmail = null;
		} finally {
			loading = false;
		}

		if (usingFcm) {
			pushState = await currentFcmState();
		} else {
			pushState = await currentPushState();
			try {
				vapidKey = (await fetchVapidPublicKey()).publicKey;
			} catch {
				// Serveur injoignable : on ne propose pas une activation qui échouerait.
				vapidKey = '';
			}
		}
		diagnostics = await collectPushDiagnostics();
	});

	async function handleLink(event: SubmitEvent) {
		event.preventDefault();
		if (!session || !email.trim()) return;
		saving = true;
		error = null;
		saved = false;
		try {
			await linkMemberEmail(groupId, session.deviceToken, session.memberId, email.trim());
			linkedEmail = email.trim();
			saved = true;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’enregistrer cette adresse.';
		} finally {
			saving = false;
		}
	}

	async function handleUnlink() {
		if (!session) return;
		saving = true;
		error = null;
		try {
			await unlinkMemberEmail(groupId, session.deviceToken, session.memberId);
			linkedEmail = null;
			email = '';
			saved = false;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de retirer cette adresse.';
		} finally {
			saving = false;
		}
	}

	async function handleEnablePush() {
		if (!session) return;
		if (!usingFcm && !vapidKey) return;
		pushBusy = true;
		error = null;
		try {
			if (usingFcm) {
				const token = await enableFcmPush();
				if (!token) {
					pushState = await currentFcmState();
					return;
				}
				await saveFcmToken(groupId, session.deviceToken, token);
			} else {
				const subscription = await enablePush(vapidKey);
				if (!subscription) {
					// Refus de l'autorisation : ce n'est pas une erreur, c'est une
					// réponse. On relit l'état plutôt que d'afficher un message rouge.
					pushState = await currentPushState();
					return;
				}
				await savePushSubscription(groupId, session.deviceToken, subscription);
			}
			pushState = 'enabled';
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’activer les notifications.';
		} finally {
			pushBusy = false;
		}
	}

	async function handleDisablePush() {
		if (!session) return;
		pushBusy = true;
		error = null;
		try {
			// L'ordre compte : on se désabonne d'abord côté appareil. Si le
			// serveur est injoignable, l'appareil ne reçoit déjà plus rien, et la
			// ligne morte sera nettoyée au premier envoi qui échoue.
			if (usingFcm) {
				const token = await disableFcmPush();
				if (token) await deleteFcmToken(groupId, session.deviceToken, token);
				pushState = await currentFcmState();
			} else {
				const endpoint = await disablePush();
				if (endpoint) await deletePushSubscription(groupId, session.deviceToken, endpoint);
				pushState = await currentPushState();
			}
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de désactiver les notifications.';
		} finally {
			pushBusy = false;
		}
	}

	async function handleLevel(next: NotificationLevel) {
		if (!session || next === level) return;
		error = null;
		try {
			await setNotificationLevel(groupId, session.memberId, next);
			projections = await replayGroup(groupId);
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’enregistrer ce réglage.';
		}
	}
</script>

<svelte:head>
	<title>Notifications · Ardoise</title>
</svelte:head>

<main class="page">
	<h1>Vos notifications{groupName ? ` · ${groupName}` : ''}</h1>
	<InfoHint label="Pourquoi ce réglage est par groupe">
		<p>Suivre de près une colocation n'oblige pas à suivre de près tout le reste.</p>
	</InfoHint>

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	<div class="section-head"><h2>Sur ce téléphone</h2></div>
	<section class="card block">
		<p class="explain">
			Une notification quand quelqu'un ajoute une dépense, et quand on vous rembourse.
		</p>

		{#if pushState === 'unsupported'}
			<p class="muted">Ce navigateur ne sait pas les afficher.</p>
		{:else if pushState === 'denied'}
			<p class="muted">
				Les notifications sont bloquées pour ce site. Le navigateur ne redemandera pas : il faut les
				réautoriser dans ses réglages.
			</p>
		{:else if !usingFcm && !vapidKey}
			<p class="muted">Pas encore disponibles sur ce serveur.</p>
		{:else if pushState === 'enabled'}
			<div class="actions">
				<button class="btn btn-accent" onclick={handleTestPush} disabled={testing}>
					{testSent ? 'Envoyée ✓' : testing ? 'Envoi…' : 'Envoyer un test'}
				</button>
				<button class="btn btn-ghost" onclick={handleDisablePush} disabled={pushBusy}>
					{pushBusy ? 'Désactivation…' : 'Désactiver ici'}
				</button>
			</div>
			<!-- On ne se notifie jamais soi-même : sans ce bouton, vérifier que
			     tout marche demandait deux personnes et deux téléphones. -->
			<p class="hint">Le test arrive sur cet appareil, dans quelques secondes.</p>
		{:else}
			<button class="btn btn-accent" onclick={handleEnablePush} disabled={pushBusy}>
				{pushBusy ? 'Activation…' : 'Activer les notifications'}
			</button>
		{/if}

		<!-- Le réglage porte sur **cet appareil**, pas sur la personne : le même
		     membre peut vouloir être prévenu sur son téléphone et pas sur la
		     tablette posée dans la cuisine. -->
		<p class="hint">Réglage propre à cet appareil. « Rien » ci-dessous coupe tout, partout.</p>
	</section>

	<div class="section-head"><h2>Votre adresse email</h2></div>
	<section class="card block">
		<p class="explain">Facultatif : votre solde par email à chaque clôture.</p>

		{#if loading}
			<p class="muted">Chargement…</p>
		{:else}
			<form class="form" onsubmit={handleLink}>
				<label class="field">
					Adresse email
					<input type="email" bind:value={email} placeholder="vous@exemple.fr" autocomplete="email" />
				</label>
				<div class="actions">
					<button class="btn btn-accent" type="submit" disabled={saving || !email.trim()}>
						{saving ? 'Enregistrement…' : linkedEmail ? 'Mettre à jour' : 'Enregistrer'}
					</button>
					{#if linkedEmail}
						<button class="btn btn-ghost" type="button" onclick={handleUnlink} disabled={saving}>
							Retirer mon adresse
						</button>
					{/if}
				</div>
			</form>

			{#if saved}
				<p class="hint saved">Adresse enregistrée ✓</p>
			{/if}

			<p class="hint">
				Elle n'est jamais inscrite dans l'historique du groupe, et disparaît réellement si vous la
				retirez ou si le groupe est supprimé.
			</p>
		{/if}
	</section>

	<div class="section-head"><h2>Ce que vous recevez</h2></div>
	<ul class="rows card levels">
		{#each LEVELS as option (option.level)}
			<li>
				<label class="row-label">
					<input
						type="radio"
						name="notification-level"
						checked={level === option.level}
						onchange={() => handleLevel(option.level)}
					/>
					<span class="text">
						<span class="label">{option.label}</span>
						<span class="hint-inline">{option.hint}</span>
					</span>
				</label>
			</li>
		{/each}
	</ul>
	{#if !linkedEmail && !loading}
		<p class="hint">
			Sans adresse enregistrée, ce réglage ne change rien : rien ne part nulle part.
		</p>
	{/if}

	<!-- Un état, pas une opinion. « Ça ne marche pas » ne dit pas lequel des
	     quatre maillons casse ; ce bloc les montre tous. -->
	<div class="section-head"><h2>Diagnostic</h2></div>
	<section class="card block">
		{#if diagnostics}
			<dl class="diag">
				<dt>Autorisation</dt>
				<dd>{diagnostics.permission}</dd>
				<dt>Service worker</dt>
				<dd>
					{diagnostics.serviceWorkerRegistered ? 'enregistré' : 'absent'}{diagnostics.serviceWorkerActive
						? ', actif'
						: ', inactif'}
				</dd>
				<dt>Abonnement</dt>
				<dd>{diagnostics.hasSubscription ? diagnostics.endpointPrefix : 'aucun'}</dd>
				<dt>Mode</dt>
				<dd>{diagnostics.standalone ? 'application installée' : 'onglet du navigateur'}</dd>
				<dt>Version active</dt>
				<!-- Le fichier réellement en train de contrôler la page. Après une
				     mise à jour du service worker, c'est la seule ligne qui dit si
				     l'appareil tourne encore sur l'ancienne version ou déjà sur la
				     nouvelle : les trois lignes du dessus restent identiques dans
				     les deux cas. -->
				<dd>{diagnostics.scriptUrl || 'inconnue'}</dd>
			</dl>

			<button class="btn btn-secondary" onclick={handleLocalNotification} disabled={localBusy}>
				{localBusy ? 'Affichage…' : 'Afficher une notification locale'}
			</button>
			<InfoHint label="À quoi sert ce test">
				<p>
					Celle-ci ne passe ni par le serveur ni par Google. Si elle n'apparaît pas, c'est le
					système qui la retient, et aucune correction ailleurs n'y changera rien.
				</p>
			</InfoHint>
		{:else}
			<p class="muted">Lecture de l'état…</p>
		{/if}
	</section>
</main>

<style>
	.diag {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 0.3rem 0.75rem;
		margin: 0 0 1rem;
		font-size: 0.85rem;
	}

	.diag dt {
		color: var(--muted);
	}

	.diag dd {
		margin: 0;
		font-weight: 600;
		word-break: break-all;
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

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.saved {
		color: var(--accent-ink);
		font-weight: 600;
	}

	.levels > li {
		padding: 0;
	}

	.row-label {
		display: flex;
		align-items: flex-start;
		gap: 0.75rem;
		width: 100%;
		padding: 0.85rem 1rem;
		cursor: pointer;
	}

	.row-label:hover {
		background: var(--surface-3);
	}

	.row-label input {
		margin-top: 0.15rem;
	}

	.text {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		min-width: 0;
	}

	.label {
		font-weight: 600;
	}

	.hint-inline {
		color: var(--muted);
		font-size: 0.82rem;
		line-height: 1.45;
	}
</style>
