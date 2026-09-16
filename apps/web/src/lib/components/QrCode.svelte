<script lang="ts">
	interface Props {
		/** La chaîne à encoder. Une URL, ici. */
		value: string;
		/** Décrit ce que le code contient, pour qui ne peut pas le voir. */
		label: string;
	}

	let { value, label }: Props = $props();

	let svg = $state('');

	/**
	 * Le tracé est **local** : rien n'est envoyé à un service tiers, donc aucun
	 * lien d'invitation ne sort de l'appareil pour être transformé en image.
	 * C'est la même règle que pour le QR de virement, et pour la même raison.
	 *
	 * La bibliothèque est chargée à la demande, jamais au démarrage : elle ne
	 * sert que sur les écrans qui affichent un code, et le budget de poids de la
	 * page d'entrée n'a pas à la porter.
	 */
	$effect(() => {
		if (!value) {
			svg = '';
			return;
		}

		let cancelled = false;
		void import('qrcode-generator').then(({ default: qrcode }) => {
			if (cancelled) return;
			// Type 0 = le plus petit qui contienne la charge ; correction « M »,
			// le compromis habituel pour un code affiché à l'écran.
			const qr = qrcode(0, 'M');
			qr.addData(value);
			qr.make();
			svg = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
		});

		return () => {
			cancelled = true;
		};
	});
</script>

{#if svg}
	<figure class="qr">
		<!-- Fond blanc imposé, y compris en thème sombre : un QR code inversé
		     n'est lu par presque aucun appareil photo. -->
		<div class="code" role="img" aria-label={label}>{@html svg}</div>
	</figure>
{/if}

<style>
	.qr {
		margin: 0;
		display: flex;
		justify-content: center;
	}

	.code {
		width: min(14rem, 62vw);
		padding: 0.75rem;
		background: #ffffff;
		border-radius: var(--r);
		border: 1px solid var(--line);
	}

	.code :global(svg) {
		display: block;
		width: 100%;
		height: auto;
	}
</style>
