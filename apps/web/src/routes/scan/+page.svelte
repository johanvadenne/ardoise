<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import jsQR from 'jsqr';

	let videoEl = $state<HTMLVideoElement | null>(null);
	let stream: MediaStream | null = null;
	let frameRequest = 0;
	let canvas: HTMLCanvasElement | null = null;

	type ScanState = 'starting' | 'scanning' | 'denied' | 'unavailable' | 'found';
	let scanState = $state<ScanState>('starting');
	/** Un code lu mais qui n'est pas une invitation Ardoise : on le dit, plutôt que de rester muet. */
	let notAnInvite = $state(false);

	/**
	 * Rend le chemin `/join/<jeton>` si le contenu scanné en est un, quelle que
	 * soit sa forme — texte brut (`join/xyz`), lien relatif ou lien complet,
	 * **même d'un autre domaine**. Le jeton fait foi côté serveur : rejouer son
	 * chemin en local n'est pas moins sûr que suivre le lien d'origine, et
	 * rester strict sur le domaine aurait juste cassé un lien copié avec www.
	 * ou recopié à la main.
	 */
	function invitePathFrom(text: string): string | null {
		try {
			const url = new URL(text, location.origin);
			return /^\/join\/[^/]+$/.test(url.pathname) ? url.pathname : null;
		} catch {
			return null;
		}
	}

	function stopCamera() {
		cancelAnimationFrame(frameRequest);
		stream?.getTracks().forEach((track) => track.stop());
		stream = null;
	}

	function tick() {
		if (!videoEl || videoEl.readyState !== videoEl.HAVE_ENOUGH_DATA) {
			frameRequest = requestAnimationFrame(tick);
			return;
		}
		canvas ??= document.createElement('canvas');
		canvas.width = videoEl.videoWidth;
		canvas.height = videoEl.videoHeight;
		const ctx = canvas.getContext('2d', { willReadFrequently: true });
		if (!ctx) {
			frameRequest = requestAnimationFrame(tick);
			return;
		}
		ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
		const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
		const code = jsQR(frame.data, frame.width, frame.height);

		if (code?.data) {
			const path = invitePathFrom(code.data);
			if (path) {
				scanState = 'found';
				stopCamera();
				void goto(path);
				return;
			}
			// Un code lisible, mais pas une invitation : on le signale et on
			// continue de scanner, plutôt que de s'arrêter sur un faux positif.
			notAnInvite = true;
		}
		frameRequest = requestAnimationFrame(tick);
	}

	onMount(async () => {
		if (!navigator.mediaDevices?.getUserMedia) {
			scanState = 'unavailable';
			return;
		}
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				video: { facingMode: 'environment' },
				audio: false,
			});
		} catch {
			// Refus de permission, ou aucune caméra : deux états différents côté
			// système, mais rien à faire de plus ici dans les deux cas.
			scanState = 'denied';
			return;
		}
		if (!videoEl) {
			stopCamera();
			return;
		}
		videoEl.srcObject = stream;
		await videoEl.play();
		scanState = 'scanning';
		frameRequest = requestAnimationFrame(tick);
	});

	onDestroy(stopCamera);
</script>

<svelte:head>
	<title>Scanner une invitation · Ardoise</title>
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

	<h1>Scanner une invitation</h1>

	<div class="frame" class:hidden={scanState !== 'scanning' && scanState !== 'found'}>
		<!-- svelte-ignore a11y_media_has_caption -->
		<video bind:this={videoEl} playsinline muted></video>
	</div>

	{#if scanState === 'starting'}
		<p class="hint">Démarrage de la caméra…</p>
	{:else if scanState === 'scanning'}
		<p class="hint">Cadrez le QR code de l'invitation.</p>
	{:else if scanState === 'found'}
		<p class="hint">Code reconnu, ouverture…</p>
	{:else if scanState === 'denied'}
		<p class="alert alert-error" role="alert">
			Caméra refusée ou indisponible. Autorisez-la dans les réglages, ou ouvrez le lien
			d'invitation directement à la place.
		</p>
	{:else if scanState === 'unavailable'}
		<p class="alert alert-error" role="alert">
			Ce navigateur ne sait pas accéder à la caméra. Ouvrez le lien d'invitation directement à la
			place.
		</p>
	{/if}

	{#if notAnInvite && scanState === 'scanning'}
		<p class="hint">Ce code ne correspond pas à une invitation Ardoise.</p>
	{/if}
</main>

<style>
	.back {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		color: var(--muted);
		text-decoration: none;
		font-size: 0.85rem;
		font-weight: 600;
		margin-bottom: 1.25rem;
	}

	h1 {
		font-size: 1.35rem;
		margin: 0 0 1rem;
	}

	.frame {
		position: relative;
		aspect-ratio: 1;
		max-width: 24rem;
		margin: 0 auto 1rem;
		border-radius: var(--r-lg);
		overflow: hidden;
		background: #000;
	}

	.frame.hidden {
		display: none;
	}

	video {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.hint {
		text-align: center;
	}
</style>
