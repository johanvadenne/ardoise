<script lang="ts">
	import type { SplitFormState, SplitMode } from '$lib/split-form.js';

	interface Props {
		members: { memberId: string; name: string }[];
		currency: string;
		formState: SplitFormState;
	}

	let { members, currency, formState = $bindable() }: Props = $props();

	function setMode(mode: SplitMode) {
		formState = { ...formState, mode };
	}
</script>

<fieldset>
	<legend>Répartition</legend>
	<div class="modes">
		<label class="radio">
			<input type="radio" checked={formState.mode === 'equal'} onchange={() => setMode('equal')} />
			Parts égales
		</label>
		<label class="radio">
			<input
				type="radio"
				checked={formState.mode === 'weighted'}
				onchange={() => setMode('weighted')}
			/>
			Parts pondérées
		</label>
		<label class="radio">
			<input
				type="radio"
				checked={formState.mode === 'percentage'}
				onchange={() => setMode('percentage')}
			/>
			Pourcentages
		</label>
		<label class="radio">
			<input type="radio" checked={formState.mode === 'fixed'} onchange={() => setMode('fixed')} />
			Montants fixes
		</label>
	</div>

	<ul class="split-inputs">
		{#each members as member (member.memberId)}
			<li>
				<span class="member-name">{member.name}</span>
				{#if formState.mode === 'equal'}
					<input type="checkbox" bind:checked={formState.participating[member.memberId]} />
				{:else if formState.mode === 'weighted'}
					<input
						type="text"
						inputmode="decimal"
						bind:value={formState.weights[member.memberId]}
						class="small"
					/>
				{:else if formState.mode === 'percentage'}
					<input
						type="text"
						inputmode="decimal"
						bind:value={formState.percentages[member.memberId]}
						class="small"
					/>
					<span class="unit">%</span>
				{:else}
					<input
						type="text"
						inputmode="decimal"
						bind:value={formState.fixedAmounts[member.memberId]}
						class="small"
					/>
					<span class="unit">{currency}</span>
				{/if}
			</li>
		{/each}
	</ul>
</fieldset>

<style>
	fieldset {
		border: 1px solid #ddd;
		border-radius: 0.5rem;
		padding: 1rem;
	}

	.modes {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem 1.25rem;
		margin-bottom: 1rem;
	}

	.radio {
		display: flex;
		flex-direction: row;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.9rem;
	}

	input {
		padding: 0.5rem 0.6rem;
		border: 1px solid #ccc;
		border-radius: 0.4rem;
		font-size: 1rem;
	}

	input.small {
		width: 5rem;
	}

	.split-inputs {
		list-style: none;
		padding: 0;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.split-inputs li {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.member-name {
		flex: 1;
	}

	.unit {
		color: #666;
		font-size: 0.85rem;
	}
</style>
