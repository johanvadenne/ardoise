import { computeSplit, generateEventId, generateId, money, sharesToJSON, type WireEvent } from '@zero/core';
import { PUBLIC_API_BASE_URL } from '$env/static/public';
import { createGroup } from './api-client.js';
import { saveSession, listSessions } from './session.js';
import { createHttpSyncApi, syncGroup } from './sync.js';

/**
 * Le groupe de démonstration, créé une fois au premier lancement.
 *
 * C'est un **vrai groupe**, pas une maquette : mêmes événements, mêmes
 * soldes, mêmes écrans. On peut y saisir une dépense, clôturer, exporter. Le
 * seul moyen honnête de montrer ce que fait l'application est de la faire
 * marcher, et un faux groupe en lecture seule mentirait sur ce qui l'attend.
 *
 * Il se supprime comme n'importe quel groupe, depuis Paramètres. Le drapeau
 * ci-dessous garantit qu'il ne revient pas après : rien n'est plus agaçant
 * qu'un contenu d'exemple qui se recrée tout seul.
 */
const CREATED_KEY = 'ardoise.demo.created';

export function demoAlreadyOffered(): boolean {
	try {
		return localStorage.getItem(CREATED_KEY) === '1';
	} catch {
		// Stockage local refusé (navigation privée stricte) : on s'abstient
		// plutôt que de recréer un groupe de démonstration à chaque ouverture.
		return true;
	}
}

function markOffered(): void {
	try {
		localStorage.setItem(CREATED_KEY, '1');
	} catch {
		// Sans mémoire du geste, mieux vaut ne rien avoir créé du tout — mais
		// le groupe existe déjà ici. On laisse faire : l'utilisateur pourra le
		// supprimer, et le cas est marginal.
	}
}

interface DemoExpense {
	readonly label: string;
	readonly daysAgo: number;
	readonly amountCents: number;
	readonly payer: string;
	readonly category: string;
}

const DEMO_EXPENSES: readonly DemoExpense[] = [
	{ label: 'Loyer', daysAgo: 21, amountCents: 96000, payer: 'Alice', category: 'logement' },
	{ label: 'Courses', daysAgo: 14, amountCents: 8745, payer: 'Bruno', category: 'courses' },
	{ label: 'Internet', daysAgo: 12, amountCents: 3199, payer: 'Chloé', category: 'internet' },
	{ label: 'Électricité', daysAgo: 9, amountCents: 7420, payer: 'Alice', category: 'energie' },
	{ label: 'Produits ménagers', daysAgo: 6, amountCents: 2310, payer: 'Chloé', category: 'menage' },
	{ label: 'Restaurant', daysAgo: 3, amountCents: 6600, payer: 'Bruno', category: 'restaurant' },
	{ label: 'Courses', daysAgo: 1, amountCents: 5480, payer: 'Alice', category: 'courses' },
];

function isoDaysAgo(days: number): string {
	const date = new Date();
	date.setDate(date.getDate() - days);
	return date.toISOString().slice(0, 10);
}

/**
 * Crée le groupe de démonstration s'il n'a jamais été proposé et que la
 * personne n'a aucun groupe. Rend son identifiant, ou `null` si rien n'a été
 * fait — hors ligne compris, où l'on ne montre rien plutôt qu'une erreur.
 */
export async function createDemoGroupIfNeeded(): Promise<string | null> {
	if (demoAlreadyOffered()) return null;
	if (listSessions().length > 0) {
		// Quelqu'un qui a déjà des groupes n'a rien à découvrir : on note le
		// geste comme fait, pour ne plus jamais y revenir.
		markOffered();
		return null;
	}

	try {
		const result = await createGroup({
			name: 'Groupe de démonstration',
			currency: 'EUR',
			founderName: 'Alice',
			kind: 'coloc',
			memberNames: ['Bruno', 'Chloé'],
		});

		markOffered();
		saveSession({
			groupId: result.groupId,
			groupName: 'Groupe de démonstration',
			memberId: result.memberId,
			memberName: 'Alice',
			deviceToken: result.deviceToken,
			deviceId: result.deviceId,
			isDemo: true,
		});

		const api = createHttpSyncApi(PUBLIC_API_BASE_URL, () => result.deviceToken);
		// Première synchronisation : ramène `group.created` et les `member.added`
		// que le serveur vient d'écrire, sans quoi on ne connaît pas encore les
		// identifiants des autres membres.
		await syncGroup(result.groupId, api);

		const { loadProjections } = await import('./replay.js');
		const projections = await loadProjections(result.groupId);
		const byName = new Map(projections.members.map((m) => [m.name, m.memberId]));
		const everyone = projections.members.map((m) => m.memberId);
		if (everyone.length === 0) return result.groupId;

		const events: WireEvent[] = DEMO_EXPENSES.filter((e) => byName.has(e.payer)).map((expense) => {
			const total = money(expense.amountCents);
			const shares = computeSplit(total, { mode: 'equal', memberIds: everyone });
			return {
				id: generateEventId(),
				type: 'expense.created',
				clientTs: new Date().toISOString(),
				payload: {
					v: 2,
					expenseId: generateId(),
					label: expense.label,
					date: isoDaysAgo(expense.daysAgo),
					payers: { [byName.get(expense.payer)!]: expense.amountCents },
					amount: expense.amountCents,
					shares: sharesToJSON(shares),
					category: expense.category,
				},
			} as WireEvent;
		});

		const { enqueueEvent } = await import('./sync.js');
		for (const event of events) await enqueueEvent(result.groupId, event);
		await syncGroup(result.groupId, api);

		return result.groupId;
	} catch {
		// Hors ligne, ou serveur indisponible : pas de groupe de démonstration,
		// et surtout pas de message d'erreur sur le tout premier écran.
		return null;
	}
}
