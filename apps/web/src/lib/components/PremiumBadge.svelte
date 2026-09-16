<script lang="ts">
	/**
	 * Marque une fonctionnalité incluse dans l'abonnement du groupe.
	 *
	 * Un seul composant pour tous les écrans concernés : c'est ce qui garantit
	 * que le même signe veut dire la même chose partout. Un repère qui change de
	 * forme d'un écran à l'autre n'est plus un repère.
	 *
	 * L'étincelle plutôt qu'un cadenas : rien n'est verrouillé en lecture dans
	 * cette application, et la création reste possible dès l'abonnement pris.
	 * Un cadenas annoncerait une porte fermée là où il n'y a qu'un prix.
	 */
	interface Props {
		/** Sans le mot, pour une ligne serrée où seule l'icône tient. */
		compact?: boolean;
	}

	let { compact = false }: Props = $props();
</script>

<span class="premium" class:compact>
	<span class="mark" aria-hidden="true">✨</span>
	{#if compact}
		<span class="sr-only">Fonctionnalité payante</span>
	{:else}
		Payant
	{/if}
</span>

<style>
	.premium {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-full);
		padding: 0.05rem 0.5rem;
		font-size: 0.7rem;
		font-weight: 600;
		color: var(--muted);
		white-space: nowrap;
		vertical-align: middle;
	}

	.premium.compact {
		border: none;
		padding: 0;
	}

	.mark {
		font-size: 0.8rem;
		line-height: 1;
	}
</style>
