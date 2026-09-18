import type {
	ContributionProjectionJSON,
	FundCallProjectionJSON,
	LoanProjection,
} from '@zero/core';

/**
 * Ce qui apparaît dans la liste des dépenses, au-delà des dépenses.
 *
 * Un appel de fonds, une contribution et un prêt n'étaient visibles que sur
 * leur propre écran, derrière « Plus ». On les créait, puis on les oubliait :
 * rien dans le parcours quotidien ne rappelait qu'une récolte attendait des
 * versements. Ils rejoignent donc la liste que tout le monde ouvre.
 *
 * **Ce ne sont pas des dépenses pour autant.** Ils portent un état, ils ne
 * comptent pas dans le total du mois, et un appel de fonds converti en dépense
 * réelle ne doit pas la doubler. Le mélange serait pire que l'oubli : il
 * ferait croire à de l'argent sorti deux fois.
 */
export type ActivityKind = 'fund-call' | 'contribution' | 'loan';

/** Comment l'état se lit : ce qu'on attend, ce qui est acquis, ce qui est clos. */
export type ActivityTone = 'waiting' | 'done' | 'settled' | 'off';

export interface ActivityItem {
	readonly id: string;
	readonly kind: ActivityKind;
	readonly label: string;
	/** `YYYY-MM-DD`, pour se ranger parmi les dépenses du même mois. */
	readonly date: string;
	readonly amount: number;
	readonly stateLabel: string;
	readonly tone: ActivityTone;
	readonly href: string;
	readonly emoji: string;
}

const FUND_CALL_STATES: Record<string, { label: string; tone: ActivityTone }> = {
	// Les mots demandés, dans l'ordre du cycle de vie : on récolte, c'est
	// récolté, puis c'est payé.
	open: { label: 'Récolte en cours', tone: 'waiting' },
	funded: { label: 'Récolté', tone: 'done' },
	converted: { label: 'Payé', tone: 'settled' },
	cancelled: { label: 'Annulé', tone: 'off' },
};

const CONTRIBUTION_STATES: Record<string, { label: string; tone: ActivityTone }> = {
	pending: { label: 'En attente', tone: 'waiting' },
	accepted: { label: 'Acceptée', tone: 'settled' },
	rejected: { label: 'Refusée', tone: 'off' },
};

export function fundCallActivity(
	calls: readonly FundCallProjectionJSON[],
	groupId: string,
): ActivityItem[] {
	return calls.map((call) => {
		const state = FUND_CALL_STATES[call.status] ?? { label: call.status, tone: 'waiting' as const };
		return {
			id: call.fundCallId,
			kind: 'fund-call' as const,
			label: call.label,
			// La date d'échéance plutôt que celle de création : un appel se range
			// au moment où on l'attend, pas au moment où on l'a tapé.
			date: call.dueDate,
			amount: call.amount,
			stateLabel: state.label,
			tone: state.tone,
			href: `/groups/${groupId}/fund-calls`,
			emoji: '🪙',
		};
	});
}

export function contributionActivity(
	contributions: readonly ContributionProjectionJSON[],
	groupId: string,
): ActivityItem[] {
	return contributions.map((contribution) => {
		const state = CONTRIBUTION_STATES[contribution.status] ?? {
			label: contribution.status,
			tone: 'waiting' as const,
		};
		return {
			id: contribution.contributionId,
			kind: 'contribution' as const,
			label: contribution.label,
			date: contribution.date,
			amount: contribution.amount,
			stateLabel: state.label,
			tone: state.tone,
			href: `/groups/${groupId}/contributions`,
			emoji: '🤝',
		};
	});
}

/**
 * Les prêts, **restreints aux deux personnes concernées**.
 *
 * À dire sans détour : c'est de la discrétion, pas de la confidentialité. Le
 * journal d'événements est répliqué en entier sur l'appareil de chaque membre
 * — qui sait ouvrir un inspecteur lit tout. Ce filtre évite qu'un prêt entre
 * deux colocataires s'affiche sous les yeux des autres à chaque ouverture de
 * l'application ; il ne le cache à personne de déterminé.
 *
 * Une vraie confidentialité demanderait de chiffrer ces événements pour les
 * seuls concernés, ce qui est un autre chantier.
 */
export function loanActivity(
	loans: readonly LoanProjection[],
	groupId: string,
	viewerId: string,
): ActivityItem[] {
	return loans
		.filter((loan) => loan.lenderId === viewerId || loan.borrowerId === viewerId)
		.map((loan) => {
			const outstanding = loan.amount - loan.repaidAmount;
			const state = loan.cancelled
				? { label: 'Annulé', tone: 'off' as ActivityTone }
				: outstanding <= 0
					? { label: 'Remboursé', tone: 'settled' as ActivityTone }
					: { label: 'En cours', tone: 'waiting' as ActivityTone };
			return {
				id: loan.loanId,
				kind: 'loan' as const,
				label: loan.note?.trim() || 'Prêt',
				date: loan.date,
				amount: loan.amount,
				stateLabel: state.label,
				tone: state.tone,
				href: `/groups/${groupId}/loans`,
				emoji: '🤲',
			};
		});
}
