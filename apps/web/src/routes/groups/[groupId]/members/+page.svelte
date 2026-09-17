<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import {
		adminsOf,
		computeBalances,
		MEMBER_ROLES,
		memberCan,
		roleLabel,
		roleOf,
		wouldLeaveNoAdmin,
		type MemberRole,
		type Money,
		type SerializedProjections,
	} from '@zero/core';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import { createInvite, revokeInvite } from '$lib/api-client.js';
	import {
		addMember,
		markMemberLeft,
		rejoinMember,
		removeMember,
		renameMember,
		setMemberJoinDate,
	} from '$lib/commands/members.js';
	import { setMemberRole } from '$lib/commands/roles.js';
	import Modal from '$lib/components/Modal.svelte';
	import QrCode from '$lib/components/QrCode.svelte';
	import { formatDate, formatMoney } from '$lib/format.js';
	import { loadProjections, loadDomainEventsForBalances, replayGroup } from '$lib/replay.js';
	import { getSession, type GroupSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	const groupId = page.params.groupId as string;

	let session = $state<GroupSession | null>(null);
	let projections = $state<SerializedProjections | null>(null);
	let balances = $state<Map<string, Money>>(new Map());
	let error = $state<string | null>(null);

	let newName = $state('');
	let adding = $state(false);

	// Renommage en ligne : l'ancien écran ouvrait un `prompt()` natif, une boîte
	// grise système qui n'a ni le style de l'application, ni de bouton annuler
	// lisible, et qui est purement bloquante.
	let editingId = $state<string | null>(null);
	let editingName = $state('');

	let inviteToken = $state<string | null>(null);
	let inviteLink = $state<string | null>(null);
	let creatingInvite = $state(false);
	let revokingInvite = $state(false);
	let copied = $state(false);

	// Confirmation de retrait en ligne, au lieu d'un `confirm()` natif.
	let removingId = $state<string | null>(null);

	const currency = $derived(projections?.groups[0]?.currency ?? 'EUR');
	const allMembers = $derived(projections?.members ?? []);
	const activeMembers = $derived(allMembers.filter((m) => !m.removed));
	// Les anciens membres restent visibles, en lecture : règle 4 du lot B, « la
	// sortie d'un membre ne le supprime pas ».
	const formerMembers = $derived(allMembers.filter((m) => m.removed));

	/**
	 * Rôles (V2, lot B5). Le panneau ne s'ouvre qu'aux administrateurs, et le
	 * dernier d'entre eux ne peut pas se rétrograder : le groupe se retrouverait
	 * sans personne pour clôturer un mois ou redistribuer les rôles, sans compte,
	 * sans support, donc sans recours.
	 */
	let roleId = $state<string | null>(null);
	/** Le membre dont la fenêtre de rôle est ouverte, s'il y en a une. */
	const roleMember = $derived(allMembers.find((m) => m.memberId === roleId) ?? null);
	/**
	 * Le rôle que portera le prochain lien d'invitation. `undefined` = aucun rôle
	 * réglé, donc le rôle par défaut — le comportement d'avant ce lot.
	 */
	let inviteRole = $state<MemberRole | undefined>(undefined);
	const me = $derived(allMembers.find((m) => m.memberId === session?.memberId));
	const iAmAdmin = $derived(memberCan(me, 'manage_roles'));
	const admins = $derived(adminsOf(activeMembers));
	const lastAdminId = $derived(admins.length === 1 ? admins[0]?.memberId : null);

	function openRole(memberId: string) {
		roleId = roleId === memberId ? null : memberId;
		presenceId = null;
		error = null;
	}

	async function changeRole(memberId: string, role: MemberRole) {
		error = null;
		try {
			await setMemberRole(groupId, activeMembers, memberId, role);
			projections = await replayGroup(groupId);
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de changer ce rôle.';
		}
	}

	// Panneau de présence (dates d'entrée et de sortie), ouvert à la demande.
	let presenceId = $state<string | null>(null);
	let presenceJoin = $state('');
	let presenceLeave = $state('');
	let savingPresence = $state(false);
	/**
	 * Le membre dont la fenêtre de dates est ouverte. **Actifs seulement** :
	 * `presenceId` sert aussi, dans la liste des anciens membres, à ouvrir le
	 * champ de réintégration posé dans la ligne. Sans ce filtre, cliquer
	 * « Réintégrer » ouvrirait les deux à la fois.
	 */
	const presenceMember = $derived(activeMembers.find((m) => m.memberId === presenceId) ?? null);

	function todayIso(): string {
		const now = new Date();
		return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
	}

	function openPresence(memberId: string) {
		const member = allMembers.find((m) => m.memberId === memberId);
		presenceId = memberId;
		presenceJoin = member?.joinedOn ?? '';
		presenceLeave = member?.leftOn ?? '';
		editingId = null;
		removingId = null;
		error = null;
	}

	async function savePresence(memberId: string) {
		const member = allMembers.find((m) => m.memberId === memberId);
		if (!member) return;

		if (presenceJoin && presenceLeave && presenceLeave < presenceJoin) {
			error = 'La date de sortie ne peut pas précéder la date d’entrée.';
			return;
		}

		savingPresence = true;
		error = null;
		try {
			if (presenceJoin && presenceJoin !== member.joinedOn) {
				await setMemberJoinDate(groupId, memberId, presenceJoin);
			}
			if (presenceLeave && presenceLeave !== member.leftOn) {
				await markMemberLeft(groupId, memberId, presenceLeave);
			}
			await refresh();
			syncInBackground();
			presenceId = null;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’enregistrer ces dates.';
		} finally {
			savingPresence = false;
		}
	}

	async function handleRejoin(memberId: string) {
		savingPresence = true;
		error = null;
		try {
			await rejoinMember(groupId, memberId, presenceJoin || todayIso());
			await refresh();
			syncInBackground();
			presenceId = null;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de réintégrer ce membre.';
		} finally {
			savingPresence = false;
		}
	}

	function syncInBackground() {
		if (!session) return;
		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => session!.deviceToken);
		syncGroup(groupId, api).catch(() => {
			// Hors ligne : la modification est déjà visible localement.
		});
	}

	async function refresh() {
		balances = computeBalances(await loadDomainEventsForBalances(groupId));
		projections = await replayGroup(groupId);
	}

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		projections = await loadProjections(groupId);
		await refresh();

		// Le QR est généré d'emblée : inviter quelqu'un est la raison principale
		// d'ouvrir cet écran, et l'ancien parcours demandait un clic sur « Générer
		// un lien » avant de montrer quoi que ce soit — un geste de plus devant
		// quelqu'un qui attend, téléphone en main.
		//
		// Hors ligne ou sans droit d'inviter, on ne montre rien plutôt qu'une
		// erreur : le bouton reste disponible pour réessayer à la demande.
		if (iAmAdmin && !inviteLink) {
			await handleCreateInvite();
			error = null;
		}
	});

	async function handleAdd(event: SubmitEvent) {
		event.preventDefault();
		const name = newName.trim();
		if (!name) return;
		adding = true;
		error = null;
		try {
			await addMember(groupId, name);
			newName = '';
			await refresh();
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : "Impossible d'ajouter ce membre.";
		} finally {
			adding = false;
		}
	}

	async function startEditing(memberId: string, currentName: string) {
		editingId = memberId;
		editingName = currentName;
		removingId = null;
		await tick();
		document.getElementById(`rename-${memberId}`)?.focus();
	}

	async function commitRename(memberId: string, currentName: string) {
		const name = editingName.trim();
		editingId = null;
		if (!name || name === currentName) return;
		try {
			await renameMember(groupId, memberId, name);
			await refresh();
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de renommer ce membre.';
		}
	}

	async function confirmRemove(memberId: string) {
		removingId = null;
		try {
			await removeMember(groupId, memberId);
			await refresh();
			syncInBackground();
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de retirer ce membre.';
		}
	}

	async function handleCreateInvite() {
		if (!session) return;
		creatingInvite = true;
		error = null;
		try {
			// Un lien déjà affiché est remplacé, pas doublé : on révoque avant de
			// regénérer, sinon changer le rôle laisserait derrière soi un lien
			// toujours valable portant l'ancien.
			if (inviteToken) {
				await revokeInvite(groupId, session.deviceToken, inviteToken).catch(() => {});
			}
			const { token } = await createInvite(groupId, session.deviceToken, inviteRole);
			inviteToken = token;
			inviteLink = `${location.origin}/join/${token}`;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de créer le lien.';
		} finally {
			creatingInvite = false;
		}
	}

	async function copyInviteLink() {
		if (!inviteLink) return;
		await navigator.clipboard.writeText(inviteLink);
		copied = true;
		setTimeout(() => (copied = false), 2000);
	}

	async function handleRevokeInvite() {
		if (!session || !inviteToken) return;
		revokingInvite = true;
		error = null;
		try {
			await revokeInvite(groupId, session.deviceToken, inviteToken);
			inviteToken = null;
			inviteLink = null;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible de révoquer le lien.';
		} finally {
			revokingInvite = false;
		}
	}
</script>

<svelte:head>
	<title>Membres · Ardoise</title>
</svelte:head>

<main class="page">
	<h1>Membres</h1>

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	<ul class="members card">
		{#each activeMembers as member (member.memberId)}
			{@const amount = balances.get(member.memberId) ?? 0}
			<li class:editing={editingId === member.memberId}>
				{#if editingId === member.memberId}
					<input
						id="rename-{member.memberId}"
						type="text"
						aria-label="Nouveau nom de {member.name}"
						bind:value={editingName}
						onkeydown={(e) => {
							if (e.key === 'Enter') commitRename(member.memberId, member.name);
							if (e.key === 'Escape') editingId = null;
						}}
					/>
					<button class="btn btn-accent" onclick={() => commitRename(member.memberId, member.name)}>
						Enregistrer
					</button>
					<button class="btn btn-ghost" onclick={() => (editingId = null)}>Annuler</button>
				{:else if removingId === member.memberId}
					<span class="confirm-text">Retirer {member.name} du groupe ?</span>
					<button class="btn btn-danger" onclick={() => confirmRemove(member.memberId)}>Retirer</button>
					<button class="btn btn-ghost" onclick={() => (removingId = null)}>Annuler</button>
				{:else}
					<span class="name">{member.name}</span>
					<span
						class="balance tabular"
						class:amount-positive={amount > 0}
						class:amount-negative={amount < 0}
						class:amount-settled={amount === 0}
					>
						{#if amount === 0}
							réglé
						{:else if amount > 0}
							+{formatMoney(amount, currency)}
						{:else}
							−{formatMoney(-amount, currency)}
						{/if}
					</span>
					<!-- Le rôle **effectif**, y compris quand il vient du défaut. On
					     n'affichait auparavant que les rôles explicitement réglés, ce qui
					     rendait les administrateurs invisibles : dans un groupe neuf, tout
					     le monde est administrateur sans qu'aucun événement le dise. -->
					<span class="badge role" class:reader={roleOf(member) === 'reader'}>
						{roleLabel(roleOf(member))}
					</span>
					<span class="actions">
						{#if iAmAdmin}
							<button
								class="btn btn-ghost btn-sm"
								aria-label="Rôle de {member.name}"
								onclick={() => openRole(member.memberId)}
							>
								Rôle
							</button>
						{/if}
						<button
							class="btn btn-ghost btn-sm"
							aria-label="Dates de présence de {member.name}"
							onclick={() => openPresence(member.memberId)}
						>
							Dates
						</button>
						<button
							class="btn-icon"
							aria-label="Renommer {member.name}"
							onclick={() => startEditing(member.memberId, member.name)}
						>
							✎
						</button>
						<button
							class="btn-icon"
							aria-label="Retirer {member.name}"
							onclick={() => {
								removingId = member.memberId;
								editingId = null;
							}}
						>
							×
						</button>
					</span>
				{/if}

			</li>
		{/each}
	</ul>

	{#if formerMembers.length > 0}
		<div class="section-head">
			<h2>Anciens membres</h2>
		</div>
		<ul class="rows card members">
			{#each formerMembers as member (member.memberId)}
				{@const amount = balances.get(member.memberId) ?? 0}
				<li>
					<span class="name former">{member.name}</span>
					<span class="stay">
						{#if member.joinedOn && member.leftOn}
							du {formatDate(member.joinedOn)} au {formatDate(member.leftOn)}
						{:else if member.leftOn}
							parti le {formatDate(member.leftOn)}
						{:else}
							retiré, sans date
						{/if}
					</span>
					{#if amount !== 0}
						<!-- Règle 5 du lot B : un membre sortant avec un solde non nul
						     conserve ce solde. La sortie ne solde rien toute seule. -->
						<span
							class="balance tabular"
							class:amount-positive={amount > 0}
							class:amount-negative={amount < 0}
						>
							{amount > 0 ? '+' : '−'}{formatMoney(Math.abs(amount), currency)}
						</span>
					{/if}
					<span class="actions">
						{#if presenceId === member.memberId}
							<input type="date" class="rejoin-date" bind:value={presenceJoin} />
							<button
								class="btn btn-accent btn-sm"
								onclick={() => handleRejoin(member.memberId)}
								disabled={savingPresence}
							>
								{savingPresence ? '…' : 'Confirmer'}
							</button>
							<button class="btn btn-ghost btn-sm" onclick={() => (presenceId = null)}>
								Annuler
							</button>
						{:else}
							<button class="btn btn-secondary btn-sm" onclick={() => openPresence(member.memberId)}>
								Réintégrer
							</button>
						{/if}
					</span>
				</li>
			{/each}
		</ul>
		<p class="hint">
			Un ancien membre n'est jamais supprimé : il reste dans l'historique des périodes où il était
			là, avec son solde s'il en avait un.
		</p>
	{/if}

	{#if roleMember}
		<Modal open title="Rôle de {roleMember.name}" onclose={() => (roleId = null)}>
			<p class="explain">
				Un <strong>contributeur</strong> saisit et corrige les dépenses. Un membre en
				<strong>lecture seule</strong> consulte sans rien écrire : il reste maître de ses propres
				notifications. Un <strong>administrateur</strong> peut en plus clôturer un mois, gérer les
				membres et distribuer les rôles.
			</p>
			<div class="role-choices" role="radiogroup" aria-label="Rôle de {roleMember.name}">
				{#each MEMBER_ROLES as option (option)}
					{@const blocked = wouldLeaveNoAdmin(activeMembers, {
						memberId: roleMember.memberId,
						role: option,
					})}
					<label
						class="role-choice"
						class:active={roleOf(roleMember) === option}
						class:blocked
					>
						<input
							type="radio"
							name="role-choice"
							class="sr-only"
							checked={roleOf(roleMember) === option}
							disabled={blocked}
							onchange={() => changeRole(roleMember!.memberId, option)}
						/>
						{roleLabel(option)}
					</label>
				{/each}
			</div>
			{#if lastAdminId === roleMember.memberId}
				<!-- Dire pourquoi c'est bloqué, et dire quoi faire à la place : un
				     bouton grisé sans explication est une impasse. -->
				<p class="hint">
					{roleMember.name} est le seul administrateur. Nommez quelqu'un d'autre avant de changer son
					rôle : sans administrateur, plus personne ne pourrait clôturer un mois ni redistribuer les
					rôles.
				</p>
			{/if}

			{#snippet footer()}
				<button class="btn btn-ghost" type="button" onclick={() => (roleId = null)}>Fermer</button>
			{/snippet}
		</Modal>
	{/if}

	{#if presenceMember}
		<Modal open title="Dates de {presenceMember.name}" onclose={() => (presenceId = null)}>
			<p class="explain">
				Une dépense n'est répartie qu'entre les membres présents à sa date, et une récurrente est
				calculée au prorata des jours de présence.
			</p>
			<div class="presence-fields">
				<label class="field">
					Entré le
					<input type="date" bind:value={presenceJoin} />
				</label>
				<label class="field">
					Sorti le
					<input type="date" bind:value={presenceLeave} />
				</label>
			</div>

			{#snippet footer()}
				<button
					class="btn btn-accent"
					type="button"
					onclick={() => savePresence(presenceMember!.memberId)}
					disabled={savingPresence}
				>
					{savingPresence ? 'Enregistrement…' : 'Enregistrer'}
				</button>
				<a
					class="btn btn-secondary"
					href="/groups/{groupId}/members/{presenceMember.memberId}/departure"
				>
					Préparer son départ
				</a>
				<button class="btn btn-ghost" type="button" onclick={() => (presenceId = null)}>
					Annuler
				</button>
			{/snippet}
		</Modal>
	{/if}

	<form class="add" onsubmit={handleAdd}>
		<input type="text" placeholder="Nom du nouveau membre" aria-label="Nom du nouveau membre" bind:value={newName} />
		<button class="btn btn-secondary" type="submit" disabled={adding || !newName.trim()}>
			{adding ? 'Ajout…' : 'Ajouter'}
		</button>
	</form>
	<section class="invite">
		<h2>Inviter</h2>
		{#if inviteLink}
			<!-- Le QR évite le passage par une messagerie : la personne en face
			     scanne et entre, sans qu'un lien d'invitation traîne dans une
			     conversation où il reste valable sept jours. Il est généré dès
			     l'ouverture de l'écran : c'est la raison principale d'y venir. -->
			<QrCode value={inviteLink} label="QR code du lien d'invitation" />
			<p class="link">{inviteLink}</p>
			<div class="invite-actions">
				<button class="btn btn-accent" onclick={copyInviteLink}>
					{copied ? 'Lien copié ✓' : 'Copier le lien'}
				</button>
				<button class="btn btn-ghost" onclick={handleRevokeInvite} disabled={revokingInvite}>
					{revokingInvite ? 'Révocation…' : 'Révoquer'}
				</button>
			</div>
		{:else if creatingInvite}
			<p class="hint">Génération du lien…</p>
		{:else}
			<button class="btn btn-secondary" onclick={handleCreateInvite}>Générer un lien</button>
		{/if}

		{#if iAmAdmin}
			<label class="field invite-role">
				Rôle donné par ce lien
				<select
					value={inviteRole ?? ''}
					onchange={(e) =>
						(inviteRole = e.currentTarget.value ? (e.currentTarget.value as MemberRole) : undefined)}
				>
					<option value="">Ne rien imposer</option>
					{#each MEMBER_ROLES as option (option)}
						<option value={option}>{roleLabel(option)}</option>
					{/each}
				</select>
			</label>
			<!-- Le sélecteur restait caché dès qu'un lien existait : on ne pouvait
			     plus choisir de rôle sans révoquer d'abord, ce qui donnait
			     l'impression que le réglage ne servait à rien. -->
			{#if inviteLink}
				<button class="btn btn-ghost btn-sm" onclick={handleCreateInvite} disabled={creatingInvite}>
					{creatingInvite ? 'Génération…' : 'Regénérer le lien avec ce rôle'}
				</button>
			{/if}
			<p class="hint">
				Le rôle ne s'applique qu'à un membre qui n'en a pas encore. Il ne rétrograde jamais
				quelqu'un qui rattache un second appareil.
			</p>
		{/if}
	</section>
</main>

<style>
	h1 {
		font-size: 1.5rem;
		margin: 0 0 1.25rem;
	}


	.members {
		list-style: none;
		margin: 0;
		padding: 0;
		overflow: hidden;
	}

	.members li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		padding: 0.4rem 0.4rem 0.4rem 1rem;
		min-height: 3.25rem;
	}

	.members li + li {
		border-top: 1px solid var(--line);
	}

	.members li.editing {
		background: var(--surface-3);
	}

	/* Nom, solde, rôle et actions tiennent sur **une** ligne. Avant, la ligne
	   avait le droit de se casser : sur un téléphone, « Rôle » et « Dates »
	   passaient dessous et rien ne s'alignait d'un membre à l'autre. C'est le
	   nom qui cède maintenant, en se tronquant — lui seul peut le faire sans
	   perte d'information, puisqu'il est répété partout ailleurs. */
	.name {
		flex: 1 1 auto;
		min-width: 2.5rem;
		font-weight: 600;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.balance {
		flex: none;
		font-size: 0.9rem;
		font-weight: 600;
	}

	.members li .badge.role {
		flex: none;
	}

	.confirm-text {
		flex: 1 1 100%;
		font-size: 0.9rem;
		color: var(--ink-2);
	}

	.actions {
		display: flex;
		flex: none;
		gap: 0.15rem;
	}

	/* Le panneau de dates prend toute la largeur de la ligne, sous le nom. */
	.presence-fields {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
		margin-bottom: 0.75rem;
	}

	.presence-fields .field {
		flex: 1 1 9rem;
	}

	.former {
		color: var(--muted);
	}

	.stay {
		flex: 1 1 100%;
		color: var(--muted);
		font-size: 0.8rem;
	}

	.rejoin-date {
		width: 9.5rem;
		min-height: 2.25rem;
	}

	.add {
		display: flex;
		gap: 0.5rem;
		margin-top: 1rem;
	}

	.add input {
		flex: 1;
	}

	.hint {
		color: var(--muted);
		font-size: 0.85rem;
		line-height: 1.5;
		margin: 0.6rem 0 0;
	}

	.invite {
		margin-top: 2.5rem;
		padding-top: 1.5rem;
		border-top: 1px solid var(--line);
	}

	.invite h2 {
		font-size: 1.05rem;
		margin: 0 0 0.5rem;
	}

	.link {
		background: var(--surface-3);
		border-radius: var(--r);
		padding: 0.6rem 0.75rem;
		font-size: 0.85rem;
		word-break: break-all;
		margin: 0 0 0.75rem;
	}

	.invite-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.badge.role {
		flex: none;
		font-size: 0.72rem;
	}

	.badge.role.reader {
		opacity: 0.75;
	}

	.explain {
		margin: 0 0 0.85rem;
		color: var(--ink-2);
		font-size: 0.9rem;
		line-height: 1.55;
	}

	.role-choices {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		margin-bottom: 0.5rem;
	}

	.role-choice {
		display: inline-flex;
		align-items: center;
		min-height: 2.25rem;
		padding: 0.35rem 0.8rem;
		border: 1px solid var(--line);
		border-radius: var(--r-sm);
		background: var(--surface);
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--muted);
		cursor: pointer;
	}

	.role-choice.active {
		border-color: var(--accent);
		color: var(--ink);
		box-shadow: var(--shadow-1);
	}

	.role-choice:has(input:focus-visible) {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
</style>
