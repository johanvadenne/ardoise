import { goto } from '$app/navigation';
import type { FeatureLock } from '@zero/core';

/**
 * Le geste qu'on vient de faire est-il permis par l'abonnement ?
 *
 * Quand il ne l'est pas, on **ouvre la page tarifs** au lieu d'afficher un
 * message rouge. Un refus sans issue laisse quelqu'un devant un bouton qui ne
 * marche pas, sans rien pour avancer ; l'écran des tarifs dit ce qui est
 * inclus et permet de souscrire dans la foulée.
 *
 * Rend `true` quand l'appelant peut continuer.
 */
export async function ensureEntitled(groupId: string, lock: FeatureLock): Promise<boolean> {
	if (!lock.locked) return true;
	await goto(`/groups/${groupId}/pricing`);
	return false;
}
