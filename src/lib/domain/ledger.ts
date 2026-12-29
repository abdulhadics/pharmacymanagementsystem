/**
 * Udhaar (customer credit) and supplier accounts as ledgers (FR-CUS-04, FR-CUS-07, FR-PUR-05).
 *
 * A balance is never stored and edited. It is always the sum of entries. A wrong entry is
 * cancelled by adding a REVERSAL entry with the opposite amount, so the statement shows the
 * mistake and its correction, and nothing can be changed silently.
 */
import type { Paisa } from "./money";

export interface LedgerEntryLike {
  id: number;
  type: string;
  amountPaisa: Paisa;
  createdAt: Date;
  reversesId?: number | null;
}

export function balanceOf(entries: { amountPaisa: Paisa }[]): Paisa {
  return entries.reduce((s, e) => s + e.amountPaisa, 0);
}

export interface StatementRow<T extends LedgerEntryLike> {
  entry: T;
  debitPaisa: Paisa; // increases what is owed
  creditPaisa: Paisa; // decreases what is owed
  balancePaisa: Paisa; // running balance after this row
  reversed: boolean;
}

/** A statement with a running balance, oldest first (FR-CUS-04). */
export function buildStatement<T extends LedgerEntryLike>(entries: T[]): StatementRow<T>[] {
  const sorted = [...entries].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id);
  const reversedIds = new Set(sorted.filter((e) => e.reversesId != null).map((e) => e.reversesId!));
  let running = 0;
  return sorted.map((entry) => {
    running += entry.amountPaisa;
    return {
      entry,
      debitPaisa: entry.amountPaisa > 0 ? entry.amountPaisa : 0,
      creditPaisa: entry.amountPaisa < 0 ? -entry.amountPaisa : 0,
      balancePaisa: running,
      reversed: reversedIds.has(entry.id),
    };
  });
}

export class LedgerError extends Error {}

/** Checks a reversal is allowed and returns the reversing amount. */
export function reversalFor(entry: LedgerEntryLike, alreadyReversed: boolean): Paisa {
  if (entry.type === "REVERSAL") throw new LedgerError("A reversal cannot itself be reversed. Add a new entry instead.");
  if (alreadyReversed) throw new LedgerError("This entry has already been reversed");
  return -entry.amountPaisa;
}

export interface CreditCheck {
  balanceBefore: Paisa;
  balanceAfter: Paisa;
  limitPaisa: Paisa | null;
  overLimit: boolean;
}

/** Will this credit sale take the customer past their limit? (FR-CUS-02, FR-CUS-08) */
export function checkCreditLimit(balanceBefore: Paisa, creditAdded: Paisa, limitPaisa: Paisa | null): CreditCheck {
  const balanceAfter = balanceBefore + creditAdded;
  return {
    balanceBefore,
    balanceAfter,
    limitPaisa,
    overLimit: limitPaisa != null && creditAdded > 0 && balanceAfter > limitPaisa,
  };
}
