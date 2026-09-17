<script lang="ts">
	import { EMOJI_GROUPS } from '$lib/emojis.js';

	let {
		value = $bindable(),
		label = 'Émoji',
	}: { value: string; label?: string } = $props();

	let open = $state(false);

	function choose(emoji: string) {
		value = emoji;
		open = false;
	}
</script>

<div class="picker">
	<span class="label" id="emoji-label">{label}</span>
	<button
		type="button"
		class="current"
		aria-label="{label} : {value}. Choisir un émoji"
		aria-expanded={open}
		onclick={() => (open = !open)}
	>
		<span aria-hidden="true">{value}</span>
	</button>

	{#if open}
		<div class="panel" role="dialog" aria-labelledby="emoji-label">
			{#each EMOJI_GROUPS as group (group.label)}
				<p class="group-label">{group.label}</p>
				<div class="grid">
					{#each group.emojis as emoji (emoji)}
						<button
							type="button"
							class="cell"
							class:active={value === emoji}
							aria-label={emoji}
							onclick={() => choose(emoji)}
						>
							<span aria-hidden="true">{emoji}</span>
						</button>
					{/each}
				</div>
			{/each}
		</div>
	{/if}
</div>

<style>
	.picker {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}

	.label {
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--ink-2);
	}

	.current {
		display: flex;
		align-items: center;
		justify-content: center;
		width: var(--tap);
		height: var(--tap);
		border: 1px solid var(--line);
		border-radius: var(--r);
		background: var(--surface);
		font-size: 1.4rem;
		line-height: 1;
		cursor: pointer;
	}

	.current:hover {
		border-color: var(--accent);
	}

	.current[aria-expanded='true'] {
		border-color: var(--accent);
		box-shadow: 0 0 0 3px var(--accent-soft);
	}

	/* Le panneau flotte au-dessus du formulaire : dans une fenêtre modale déjà
	   étroite, l'insérer dans le flux repousserait le bouton « Ajouter » hors
	   de l'écran à chaque ouverture. */
	.panel {
		position: absolute;
		top: calc(var(--tap) + 1.9rem);
		left: 0;
		z-index: 5;
		width: min(19rem, 78vw);
		max-height: 15rem;
		overflow-y: auto;
		padding: 0.6rem;
		border: 1px solid var(--line);
		border-radius: var(--r-lg);
		background: var(--surface);
		box-shadow: var(--shadow-2, 0 8px 24px rgb(0 0 0 / 0.16));
	}

	.group-label {
		margin: 0.5rem 0 0.3rem;
		font-size: 0.72rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--faint);
	}

	.group-label:first-child {
		margin-top: 0;
	}

	.grid {
		display: grid;
		grid-template-columns: repeat(6, 1fr);
		gap: 0.15rem;
	}

	.cell {
		display: flex;
		align-items: center;
		justify-content: center;
		aspect-ratio: 1;
		border: none;
		border-radius: var(--r);
		background: none;
		font-size: 1.25rem;
		line-height: 1;
		cursor: pointer;
	}

	.cell:hover {
		background: var(--surface-3);
	}

	.cell.active {
		background: var(--accent-soft);
	}
</style>
