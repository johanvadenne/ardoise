import { remainingOn, type LoanProjection, type SerializedProjections } from '@zero/core';
import { categoryLabel } from './categories.js';
import { describePayers } from './format.js';

function csvField(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function csvRow(fields: readonly string[]): string {
  return fields.map(csvField).join(',');
}

function formatAmount(cents: number): string {
  return (cents / 100).toFixed(2);
}

/**
 * "CSV complet des dépenses et remboursements" (Lot 2, whole-group history —
 * not period-scoped). One row per expense, one per settlement.
 */
export function projectionsToCsv(
  projections: SerializedProjections,
  memberNameById: ReadonlyMap<string, string>,
  /** Les prêts, sur leur propre section : ce ne sont pas des dépenses. */
  loans: readonly LoanProjection[] = [],
): string {
  const name = (memberId: string) => memberNameById.get(memberId) ?? memberId;
  const rows = [csvRow(['Type', 'Date', 'Libellé', 'Montant', 'De', 'Vers', 'Catégorie'])];

  for (const expense of projections.expenses) {
    rows.push(
      csvRow([
        'Dépense',
        expense.date,
        expense.label,
        formatAmount(expense.amount),
        describePayers(expense.payers, memberNameById),
        '',
        // Le libellé lisible, pas l'identifiant stocké : un tableur doit
        // afficher « Courses », pas « courses ». Sans émoji — une feuille de
        // calcul se trie et se filtre, elle ne se scanne pas du regard.
        categoryLabel(expense.category),
      ]),
    );
  }

  for (const settlement of projections.settlements) {
    rows.push(
      csvRow([
        'Remboursement',
        '',
        '',
        formatAmount(settlement.amount),
        name(settlement.fromMemberId),
        name(settlement.toMemberId),
        '',
      ]),
    );
  }

  // Les prêts figurent dans l'export, mais **sur leur propre section** : les
  // mêler aux dépenses reproduirait dans un tableur exactement la confusion que
  // le produit évite à l'écran.
  for (const loan of loans) {
    if (loan.cancelled) continue;
    rows.push(
      csvRow([
        'Prêt',
        loan.date,
        loan.note ?? '',
        formatAmount(loan.amount),
        name(loan.lenderId),
        name(loan.borrowerId),
        `Reste ${formatAmount(remainingOn(loan))}`,
      ]),
    );
  }

  return rows.join('\n');
}

/** "Export intégral du groupe en JSON, gratuit, accessible à tous" (section 7). */
export function projectionsToExportJson(projections: SerializedProjections): string {
  return JSON.stringify(projections, null, 2);
}

/** Triggers a browser download — the caller owns nothing, this is fire-and-forget. */
export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
