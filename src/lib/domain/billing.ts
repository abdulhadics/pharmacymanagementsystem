/**
 * Bill arithmetic (FR-POS-03, FR-POS-04, FR-CUS-06). Pure functions shared by the POS screen
 * (to show totals as the cashier types) and the server (which recalculates everything and
 * never trusts totals sent by the browser).
 */
import { allocateProportionally, percentOf, type Paisa } from "./money";

export type Discount = { type: "AMOUNT"; value: Paisa } | { type: "PERCENT"; value: number };

export interface BillLineInput {
  unitPricePaisa: Paisa;
  quantity: number;
  discount?: Discount | null;
}

export interface BillLineResult {
  subtotalPaisa: Paisa;
  discountPaisa: Paisa;
  totalPaisa: Paisa; // after item discount
  netPaisa: Paisa; // after item discount and this line's share of the bill discount
}

export interface BillResult {
  lines: BillLineResult[];
  subtotalPaisa: Paisa;
  itemDiscountPaisa: Paisa;
  billDiscountPaisa: Paisa;
  totalPaisa: Paisa;
}

export interface DiscountLimits {
  maxItemDiscountPct: number;
  maxBillDiscountPct: number;
  /** Admin may go past the limits (the limits are there to control counter staff). */
  bypass?: boolean;
}

export class BillError extends Error {}

function discountAmount(base: Paisa, d: Discount | null | undefined): Paisa {
  if (!d || d.value === 0) return 0;
  if (d.value < 0) throw new BillError("Discount cannot be negative");
  if (d.type === "PERCENT") {
    if (d.value > 100) throw new BillError("Discount cannot be more than 100%");
    return percentOf(base, d.value);
  }
  return Math.round(d.value);
}

export function calculateBill(lines: BillLineInput[], billDiscount: Discount | null | undefined, limits: DiscountLimits): BillResult {
  const partial = lines.map((l, i) => {
    if (!Number.isInteger(l.quantity) || l.quantity <= 0) throw new BillError(`Line ${i + 1}: quantity must be a whole number above 0`);
    if (!Number.isInteger(l.unitPricePaisa) || l.unitPricePaisa < 0) throw new BillError(`Line ${i + 1}: invalid price`);
    const subtotal = l.unitPricePaisa * l.quantity;
    const disc = discountAmount(subtotal, l.discount);
    if (disc > subtotal) throw new BillError(`Line ${i + 1}: discount is more than the line amount`);
    if (!limits.bypass && disc > percentOf(subtotal, limits.maxItemDiscountPct) && disc > 0) {
      throw new BillError(`Line ${i + 1}: item discount is above the ${limits.maxItemDiscountPct}% limit`);
    }
    return { subtotalPaisa: subtotal, discountPaisa: disc, totalPaisa: subtotal - disc };
  });

  const subtotalPaisa = partial.reduce((s, l) => s + l.subtotalPaisa, 0);
  const itemDiscountPaisa = partial.reduce((s, l) => s + l.discountPaisa, 0);
  const afterItems = subtotalPaisa - itemDiscountPaisa;
  const billDiscountPaisa = discountAmount(afterItems, billDiscount);
  if (billDiscountPaisa > afterItems) throw new BillError("Bill discount is more than the bill amount");
  if (!limits.bypass && billDiscountPaisa > percentOf(afterItems, limits.maxBillDiscountPct) && billDiscountPaisa > 0) {
    throw new BillError(`Bill discount is above the ${limits.maxBillDiscountPct}% limit`);
  }

  // Spread the bill discount over the lines so returns refund the real price paid.
  const shares = allocateProportionally(billDiscountPaisa, partial.map((l) => l.totalPaisa));
  const result = partial.map((l, i) => ({ ...l, netPaisa: l.totalPaisa - shares[i] }));

  return {
    lines: result,
    subtotalPaisa,
    itemDiscountPaisa,
    billDiscountPaisa,
    totalPaisa: afterItems - billDiscountPaisa,
  };
}

export interface PaymentInput {
  cardPaisa: Paisa;
  creditPaisa: Paisa; // part of the bill put on udhaar
  tenderedPaisa: Paisa; // cash the customer hands over
}

export interface PaymentResult {
  cashPaisa: Paisa;
  cardPaisa: Paisa;
  creditPaisa: Paisa;
  tenderedPaisa: Paisa;
  changePaisa: Paisa;
}

/**
 * Splits the bill total into card, credit and cash, and works out change.
 * cash due = total - card - credit; the customer must hand over at least that much cash.
 */
export function settlePayment(totalPaisa: Paisa, p: PaymentInput): PaymentResult {
  for (const [k, v] of Object.entries(p)) {
    if (!Number.isInteger(v) || v < 0) throw new BillError(`${k} must be 0 or more`);
  }
  if (p.cardPaisa + p.creditPaisa > totalPaisa) throw new BillError("Card and credit together are more than the bill");
  const cashPaisa = totalPaisa - p.cardPaisa - p.creditPaisa;
  const tendered = cashPaisa > 0 && p.tenderedPaisa === 0 ? cashPaisa : p.tenderedPaisa; // exact cash if left blank
  if (tendered < cashPaisa) throw new BillError("Cash received is less than the cash due");
  return { cashPaisa, cardPaisa: p.cardPaisa, creditPaisa: p.creditPaisa, tenderedPaisa: tendered, changePaisa: tendered - cashPaisa };
}

/**
 * Refund for returning `returnBase` smallest units of a line that sold `lineBase` units for
 * `lineNet` paisa in total. Rounded to the paisa; the last units returned get whatever is left,
 * so a full return always refunds exactly what was paid.
 */
export function refundAmount(lineNet: Paisa, lineBase: number, alreadyReturnedBase: number, returnBase: number): Paisa {
  if (returnBase <= 0) return 0;
  if (alreadyReturnedBase + returnBase > lineBase) throw new BillError("Cannot return more than was sold");
  const refundedSoFar = Math.round((lineNet * alreadyReturnedBase) / lineBase);
  const refundedAfter = Math.round((lineNet * (alreadyReturnedBase + returnBase)) / lineBase);
  return refundedAfter - refundedSoFar;
}
