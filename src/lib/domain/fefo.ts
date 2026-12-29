/**
 * FEFO: First Expiry, First Out (FR-POS-02, FR-INV-07).
 *
 * Given a medicine's batches, take the requested number of smallest units from the batch
 * that expires first, then the next, and so on. Expired batches are never used. This is a
 * pure function (no database), so it is easy to test; the sale service calls it while
 * holding row locks on the batches.
 */
import { isExpired } from "./dates";

export interface BatchStock {
  id: number;
  batchNo: string;
  expiryDate: string; // YYYY-MM-DD
  quantity: number; // smallest units on hand
}

export interface Allocation {
  batchId: number;
  batchNo: string;
  expiryDate: string;
  quantityBase: number;
}

export type FefoResult =
  | { ok: true; allocations: Allocation[] }
  | { ok: false; available: number; requested: number };

/** Sort order used everywhere: earliest expiry first, then oldest batch (lowest id). */
export function fefoOrder<T extends { expiryDate: string; id: number }>(batches: T[]): T[] {
  return [...batches].sort((a, b) => (a.expiryDate === b.expiryDate ? a.id - b.id : a.expiryDate < b.expiryDate ? -1 : 1));
}

export function allocateFefo(batches: BatchStock[], requested: number, today: string): FefoResult {
  if (!Number.isInteger(requested) || requested <= 0) throw new Error("Requested quantity must be a whole number above 0");
  const usable = fefoOrder(batches).filter((b) => b.quantity > 0 && !isExpired(b.expiryDate, today));
  const available = usable.reduce((sum, b) => sum + b.quantity, 0);
  if (available < requested) return { ok: false, available, requested };

  const allocations: Allocation[] = [];
  let left = requested;
  for (const b of usable) {
    if (left === 0) break;
    const take = Math.min(b.quantity, left);
    allocations.push({ batchId: b.id, batchNo: b.batchNo, expiryDate: b.expiryDate, quantityBase: take });
    left -= take;
  }
  return { ok: true, allocations };
}

/** Total sellable (non-expired) stock. */
export function sellableQuantity(batches: BatchStock[], today: string): number {
  return batches.filter((b) => !isExpired(b.expiryDate, today)).reduce((s, b) => s + b.quantity, 0);
}
