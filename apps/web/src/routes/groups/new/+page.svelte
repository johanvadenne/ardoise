<script lang="ts">
	import { goto } from '$app/navigation';
	import { PUBLIC_API_BASE_URL } from '$env/static/public';
	import { createGroup } from '$lib/api-client.js';
	import { GROUP_KINDS } from '$lib/group-kinds.js';
	import { saveSession } from '$lib/session.js';
	import { createHttpSyncApi, syncGroup } from '$lib/sync.js';

	let name = $state('');
	let currency = $state('EUR');
	let founderName = $state('');
	let kind = $state('coloc');
	let submitting = $state(false);
	let error = $state<string | null>(null);

	/**
	 * Les autres membres, saisis dès la création (point 3).
	 *
	 * Avant, on créait le groupe puis on allait ajouter chacun sur un autre
	 * écran. Ces gens-là n'ont besoin ni de compte ni d'application : les nommer
	 * tout de suite permet de saisir une première dépense à plusieurs sans
	 * quitter le parcours, et le lien d'invitation reste utile plus tard.
	 */
	let memberNames = $state<string[]>(['']);

	const filledMembers = $derived(memberNames.map((n) => n.trim()).filter((n) => n !== ''));
	const canSubmit = $derived(name.trim() !== '' && founderName.trim() !== '' && !submitting);

	function addMemberField() {
		memberNames = [...memberNames, ''];
	}

	function removeMemberField(index: number) {
		memberNames = memberNames.filter((_, i) => i !== index);
	}

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		submitting = true;
		error = null;

		try {
			const result = await createGroup({ name, currency, founderName, kind, memberNames: filledMembers });

			saveSession({
				groupId: result.groupId,
				groupName: name,
				memberId: result.memberId,
				memberName: founderName,
				deviceToken: result.deviceToken,
				deviceId: result.deviceId,
			});

			// Pulls back the group.created/member.added/device.linked events the
			// server just appended, so the local replay has something to show.
			const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => result.deviceToken);
			await syncGroup(result.groupId, api);

			await goto(`/groups/${result.groupId}/expenses`);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Une erreur est survenue.';
		} finally {
			submitting = false;
		}
	}
</script>

<svelte:head>
	<title>Créer un groupe — Ardoise</title>
</svelte:head>

<main class="page">
	<a class="back" href="/">
		<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
			<path
				d="M10 3 5 8l5 5"
				fill="none"
				stroke="currentColor"
				stroke-width="1.75"
				stroke-linecap="round"
				stroke-linejoin="round"
			/>
		</svg>
		Ardoise
	</a>

	<h1>Créer un groupe</h1>
	<p class="lede">
		Quelques secondes suffisent. Vous pourrez inviter les autres plus tard avec un lien ou un QR code.
	</p>

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	<form class="form" onsubmit={handleSubmit}>
		<label class="field">
			Nom du groupe
			<!-- svelte-ignore a11y_autofocus -->
			<input
				type="text"
				bind:value={name}
				placeholder="La Coloc"
				autocomplete="off"
				autofocus
				required
			/>
		</label>

		<label class="field">
			Votre prénom
			<input type="text" bind:value={founderName} placeholder="Alice" autocomplete="given-name" required />
		</label>

		<fieldset class="kinds">
			<legend>Type de groupe</legend>
			<div class="kind-grid" role="radiogroup" aria-label="Type de groupe">
				{#each GROUP_KINDS as option (option.id)}
					<label class="kind" class:active={kind === option.id}>
						<input
							type="radio"
							name="kind"
							class="sr-only"
							checked={kind === option.id}
							onchange={() => (kind = option.id)}
						/>
						<span class="kind-emoji" aria-hidden="true">{option.emoji}</span>
						<span class="kind-label">{option.label}</span>
					</label>
				{/each}
			</div>
			<span class="field-note">
				Une étiquette pour vous y retrouver entre plusieurs groupes. Elle ne change rien au
				fonctionnement : toutes les fonctions restent disponibles quel que soit le type.
			</span>
		</fieldset>

		<fieldset class="kinds">
			<legend>Les autres membres <span class="optional">— facultatif</span></legend>
			<ul class="member-fields">
				{#each memberNames as _, index (index)}
					<li>
						<input
							type="text"
							bind:value={memberNames[index]}
							placeholder="Prénom"
							autocomplete="off"
							aria-label="Prénom du membre {index + 1}"
						/>
						{#if memberNames.length > 1}
							<button
								type="button"
								class="btn-icon"
								aria-label="Retirer ce champ"
								onclick={() => removeMemberField(index)}
							>
								×
							</button>
						{/if}
					</li>
				{/each}
			</ul>
			<button type="button" class="link-action" onclick={addMemberField}>+ Ajouter un membre</button>
			<span class="field-note">
				Ils n'ont besoin ni de compte, ni d'application : vous pouvez saisir des dépenses à leur nom
				dès maintenant, et leur envoyer un lien plus tard — ou jamais.
			</span>
		</fieldset>

		<label class="field">
			Devise
			<select bind:value={currency}>
				<option value="EUR">Euro (€)</option>
				<option value="CHF">Franc suisse (CHF)</option>
				<option value="USD">Dollar américain ($)</option>
				<option value="GBP">Livre sterling (£)</option>
			</select>
			<span class="field-note">Elle vaut pour toutes les dépenses du groupe et ne change plus ensuite.</span>
		</label>

		<button class="btn btn-accent btn-block" type="submit" disabled={!canSubmit}>
			{submitting ? 'Création…' : 'Créer le groupe'}
		</button>
	</form>

	<p class="hint">
		Aucun compte, aucun mot de passe, aucune adresse email. Le groupe vit sur cet appareil et se
		synchronise avec ceux que vous invitez.
	</p>
</main>

<style>
	.back {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		min-height: var(--tap);
		margin-left: -0.25rem;
		padding-inline: 0.25rem;
		color: var(--muted);
		font-size: 0.9rem;
		text-decoration: none;
	}

	.back:hover {
		color: var(--ink);
	}

	.kinds {
		border: 1px solid var(--line);
		border-radius: var(--r-lg);
		background: var(--surface);
		padding: 0.6rem 1rem 0.85rem;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.kinds legend {
		padding-inline: 0.35rem;
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--ink-2);
	}

	.kind-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(6.5rem, 1fr));
		gap: 0.4rem;
	}

	.kind {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.2rem;
		padding: 0.55rem 0.35rem;
		border: 1px solid var(--line);
		border-radius: var(--r);
		background: var(--surface);
		cursor: pointer;
		text-align: center;
	}

	.kind.active {
		border-color: var(--accent);
		box-shadow: var(--shadow-1);
	}

	.kind:has(input:focus-visible) {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	.kind-emoji {
		font-size: 1.35rem;
		line-height: 1;
	}

	.kind-label {
		font-size: 0.78rem;
		font-weight: 600;
		color: var(--ink-2);
	}

	.member-fields {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}

	.member-fields li {
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}

	.member-fields input {
		flex: 1;
		min-width: 0;
	}

	.link-action {
		align-self: flex-start;
		background: none;
		border: none;
		padding: 0;
		color: var(--accent-ink);
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}

	.link-action:hover {
		text-decoration: underline;
	}

	.optional {
		font-weight: 400;
		color: var(--muted);
	}

	.field-note {
		font-weight: 400;
		font-size: 0.8rem;
		color: var(--muted);
	}
</style>
