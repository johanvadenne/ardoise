<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { money } from '@zero/core';
	import InfoHint from '$lib/components/InfoHint.svelte';
	import SepaQr from '$lib/components/SepaQr.svelte';
	import { forgetIban, IbanError, loadIban, saveIban, type IbanStorageMode } from '$lib/iban.js';
	import { getSession, type GroupSession } from '$lib/session.js';

	const groupId = page.params.groupId as string;

	const MODES: readonly { mode: IbanStorageMode; label: string; hint: string }[] = [
		{
			mode: 'none',
			label: 'Ne rien conserver',
			hint: 'Vous saisissez votre IBAN au moment de produire un QR code, et il disparaît avec l’écran. Rien n’est gardé, nulle part.',
		},
		{
			mode: 'local',
			label: 'Sur cet appareil seulement',
			hint: 'Chiffré ici, avec une clé que ce navigateur refuse de divulguer. Jamais envoyé à nos serveurs, et donc perdu si vous changez d’appareil, et invisible aux autres membres.',
		},
		{
			mode: 'synced',
			label: 'Partagé avec le groupe',
			hint: 'Chiffré côté serveur. Les autres membres peuvent vous rembourser sans rien vous demander. C’est le plus pratique, et c’est aussi celui qui expose le plus.',
		},
	];

	let session = $state<GroupSession | null>(null);
	let mode = $state<IbanStorageMode>('none');

	// Le QR à usage unique : ces deux champs ne sont jamais enregistrés, ni
	// localement ni sur le serveur. Ils disparaissent avec l'écran.
	let oneShotIban = $state('');
	let oneShotAmount = $state('');
	const oneShotCents = $derived(
		money(Math.max(0, Math.round((parseFloat(oneShotAmount.replace(',', '.')) || 0) * 100))),
	);
	let iban = $state('');
	let stored = $state<string | null>(null);
	let loading = $state(true);
	let saving = $state(false);
	let saved = $state(false);
	let error = $state<string | null>(null);

	onMount(async () => {
		session = getSession(groupId);
		if (!session) {
			await goto('/');
			return;
		}
		const current = await loadIban(groupId, session.memberId, session.deviceToken);
		mode = current.mode;
		stored = current.iban;
		iban = current.iban ?? '';
		loading = false;
	});

	async function handleSave(event: SubmitEvent) {
		event.preventDefault();
		if (!session) return;
		saving = true;
		error = null;
		saved = false;
		try {
			await saveIban(groupId, session.memberId, session.deviceToken, mode, iban);
			stored = mode === 'none' ? null : iban;
			if (mode === 'none') iban = '';
			saved = true;
		} catch (err) {
			error = err instanceof IbanError ? err.message : 'Impossible d’enregistrer cet IBAN.';
		} finally {
			saving = false;
		}
	}

	async function handleForget() {
		if (!session) return;
		saving = true;
		error = null;
		try {
			await forgetIban(groupId, session.memberId, session.deviceToken);
			stored = null;
			iban = '';
			mode = 'none';
			saved = false;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Impossible d’effacer cet IBAN.';
		} finally {
			saving = false;
		}
	}
</script>

<svelte:head>
	<title>Votre IBAN · Ardoise</title>
</svelte:head>

<main class="page">
	<h1>Votre IBAN</h1>
	<p class="lede">Pour être remboursé par QR code.</p>
	<InfoHint label="Comment marche le QR de virement">
		<p>
			La personne qui vous doit de l'argent le scanne avec son application bancaire, qui préremplit
			tout.
		</p>
		<p>Plus d'IBAN recopié à la main, plus de chiffre inversé.</p>
	</InfoHint>

	{#if error}
		<p class="alert alert-error" role="alert">{error}</p>
	{/if}

	{#if !loading}
		<div class="section-head"><h2>Où le conserver</h2></div>
		<ul class="rows card modes">
			{#each MODES as option (option.mode)}
				<li>
					<label class="row-label">
						<input type="radio" name="iban-mode" value={option.mode} bind:group={mode} />
						<span class="text">
							<span class="label">{option.label}</span>
							<span class="hint-inline">{option.hint}</span>
						</span>
					</label>
				</li>
			{/each}
		</ul>

		<form class="form save" onsubmit={handleSave}>
			{#if mode !== 'none'}
				<label class="field">
					IBAN
					<input
						type="text"
						bind:value={iban}
						placeholder="FR76 3000 6000 0112 3456 7890 189"
						autocomplete="off"
						spellcheck="false"
					/>
					<span class="field-note">
						Sa clé de contrôle est vérifiée avant enregistrement : un chiffre faux est refusé tout
						de suite, pas le jour du virement.
					</span>
				</label>
			{/if}

			<div class="actions">
				<button class="btn btn-accent" type="submit" disabled={saving || (mode !== 'none' && !iban.trim())}>
					{saving ? 'Enregistrement…' : 'Enregistrer ce choix'}
				</button>
				{#if stored}
					<button class="btn btn-ghost" type="button" onclick={handleForget} disabled={saving}>
						Effacer mon IBAN
					</button>
				{/if}
			</div>
		</form>

		{#if saved}
			<p class="hint saved">Enregistré ✓</p>
		{/if}

		{#if mode === 'none'}
			<!-- « Ne rien conserver » promettait de produire un QR à la demande, et
			     cet écran n'offrait aucun moyen de le faire : il n'y avait même pas
			     de champ où saisir un IBAN. La promesse existe maintenant pour de
			     bon. Rien n'est enregistré : ni ici, ni sur le serveur. -->
			<div class="section-head"><h2>Produire un QR maintenant</h2></div>
			<section class="card block">
				<p class="explain">Saisi ici, utilisé tout de suite, jamais enregistré.</p>
				<label class="field">
					IBAN
					<input
						type="text"
						bind:value={oneShotIban}
						placeholder="FR76 3000 6000 0112 3456 7890 189"
						autocomplete="off"
						spellcheck="false"
					/>
				</label>
				<label class="field">
					Montant <span class="optional">facultatif</span>
					<input type="text" inputmode="decimal" bind:value={oneShotAmount} placeholder="25,00" />
				</label>

				{#if oneShotIban.trim()}
					<SepaQr
						beneficiaryName={session?.memberName ?? ''}
						iban={oneShotIban}
						amount={oneShotCents}
						remittanceInfo={session?.groupName ?? ''}
					/>
				{/if}
			</section>
		{/if}

		<p class="hint">
			Quel que soit le mode, votre IBAN n'entre jamais dans l'historique du groupe : celui-ci ne
			s'efface pas, or une coordonnée bancaire doit pouvoir être corrigée et supprimée.
		</p>
	{/if}
</main>

<style>
	.modes > li {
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

	.save {
		margin-top: 1.25rem;
	}

	.field-note {
		font-weight: 400;
		font-size: 0.8rem;
		color: var(--muted);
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
</style>
