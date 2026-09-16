<script lang="ts">
	import { buildSepaQrPayload, SepaQrError, type Money } from '@zero/core';
	import { formatMoney } from '$lib/format.js';

	interface Props {
		beneficiaryName: string;
		iban: string;
		amount: Money;
		remittanceInfo?: string;
	}

	let { beneficiaryName, iban, amount, remittanceInfo }: Props = $props();

	let svg = $state('');
	let error = $state<string | null>(null);

	/**
	 * La bibliothèque de tracé est chargée **à la demande**, jamais au démarrage :
	 * elle ne sert que sur cet écran, et le budget de poids de la page d'entrée
	 * (200 Ko) n'a pas à la porter.
	 */
	$effect(() => {
		const payload = (() => {
			try {
				error = null;
				return buildSepaQrPayload({ beneficiaryName, iban, amount, ...(remittanceInfo ? { remittanceInfo } : {}) });
			} catch (err) {
				error = err instanceof SepaQrError ? err.message : 'QR code impossible à produire.';
				return null;
			}
		})();

		if (!payload) {
			svg = '';
			return;
		}

		let cancelled = false;
		void import('qrcode-generator').then(({ default: qrcode }) => {
			if (cancelled) return;
			// Type 0 = le plus petit qui contienne la charge ; correction « M »,
			// le compromis habituel pour un code affiché à l'écran et scanné de
			// près.
			const qr = qrcode(0, 'M');
			qr.addData(payload);
			qr.make();
			svg = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
		});

		return () => {
			cancelled = true;
		};
	});
</script>

{#if error}
	<p class="alert alert-error" role="alert">{error}</p>
{:else if svg}
	<figure class="qr">
		<!-- Tracé localement à partir de l'IBAN : aucune requête, aucun service
		     tiers ne voit passer une coordonnée bancaire. -->
		<div class="code">{@html svg}</div>
		<figcaption>
			Scannez avec votre application bancaire pour préremplir un virement de
			<strong>{formatMoney(amount, 'EUR')}</strong> vers {beneficiaryName}.
		</figcaption>
	</figure>
{/if}

<style>
	.qr {
		margin: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.75rem;
	}

	/* Fond blanc imposé, y compris en thème sombre : un QR code inversé n'est
	   pas lu par la moitié des applications bancaires. */
	.code {
		width: min(15rem, 70vw);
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

	figcaption {
		color: var(--muted);
		font-size: 0.85rem;
		line-height: 1.5;
		text-align: center;
		max-width: 22rem;
	}
</style>
