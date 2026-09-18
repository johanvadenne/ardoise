import { describe, expect, it } from 'vitest';
import { contributionActivity, fundCallActivity, loanActivity } from '../src/lib/activity.js';

const GROUP = 'g1';
const ME = 'me';
const OTHER = 'other';
const THIRD = 'third';

function fundCall(status: string) {
	return {
		fundCallId: `fc-${status}`,
		label: 'Week-end',
		collectorId: ME,
		amount: 30000,
		shares: { [ME]: 15000, [OTHER]: 15000 },
		dueDate: '2026-03-10',
		paid: {},
		status,
	} as never;
}

describe('les trois états d’un appel de fonds', () => {
	it('« Récolte en cours » tant que tout n’est pas versé', () => {
		const [item] = fundCallActivity([fundCall('open')], GROUP);
		expect(item?.stateLabel).toBe('Récolte en cours');
		expect(item?.tone).toBe('waiting');
	});

	it('« Récolté » quand les versements sont complets', () => {
		expect(fundCallActivity([fundCall('funded')], GROUP)[0]?.stateLabel).toBe('Récolté');
	});

	it('« Payé » une fois la dépense réelle créée', () => {
		expect(fundCallActivity([fundCall('converted')], GROUP)[0]?.stateLabel).toBe('Payé');
	});

	it('se range à sa date d’échéance, pas à sa création', () => {
		expect(fundCallActivity([fundCall('open')], GROUP)[0]?.date).toBe('2026-03-10');
	});
});

describe('contributions', () => {
	const contribution = (status: string) =>
		({
			contributionId: `c-${status}`,
			memberId: OTHER,
			kind: 'mileage',
			label: 'Trajet',
			date: '2026-03-02',
			amount: 19200,
			shares: {},
			acceptedBy: [],
			rejectedBy: [],
			status,
		}) as never;

	it('montre l’attente, l’acceptation et le refus', () => {
		expect(contributionActivity([contribution('pending')], GROUP)[0]?.stateLabel).toBe('En attente');
		expect(contributionActivity([contribution('accepted')], GROUP)[0]?.stateLabel).toBe('Acceptée');
		expect(contributionActivity([contribution('rejected')], GROUP)[0]?.stateLabel).toBe('Refusée');
	});
});

describe('prêts : visibles des seuls concernés', () => {
	const loan = (over: Record<string, unknown> = {}) =>
		({
			loanId: 'l1',
			lenderId: ME,
			borrowerId: OTHER,
			amount: 20000,
			date: '2026-03-04',
			note: 'Dépannage',
			dueDate: null,
			repaidAmount: 0,
			cancelled: false,
			...over,
		}) as never;

	it('apparaît pour le prêteur', () => {
		expect(loanActivity([loan()], GROUP, ME)).toHaveLength(1);
	});

	it('apparaît pour l’emprunteur', () => {
		expect(loanActivity([loan()], GROUP, OTHER)).toHaveLength(1);
	});

	it('n’apparaît pas pour un tiers', () => {
		expect(loanActivity([loan()], GROUP, THIRD)).toHaveLength(0);
	});

	it('passe à « Remboursé » quand tout est rendu', () => {
		expect(loanActivity([loan({ repaidAmount: 20000 })], GROUP, ME)[0]?.stateLabel).toBe('Remboursé');
	});

	it('« Annulé » l’emporte sur le reste', () => {
		expect(loanActivity([loan({ cancelled: true, repaidAmount: 20000 })], GROUP, ME)[0]?.stateLabel).toBe(
			'Annulé',
		);
	});

	it('se rabat sur « Prêt » quand la note est vide', () => {
		expect(loanActivity([loan({ note: '   ' })], GROUP, ME)[0]?.label).toBe('Prêt');
	});
});
