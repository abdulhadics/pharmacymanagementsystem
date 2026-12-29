/**
 * Money helpers. All amounts are whole paisa (integers): Rs 12.50 is 1250.
 * Integers never suffer floating-point drift (0.1 + 0.2 !== 0.3), so bill totals,
 * udhaar balances and reports always add up exactly.
 */

export type Paisa = number;

/** Parse what a user typed ("12", "12.5", "1,250.75") into paisa. Throws on bad input. */
export function parseRupees(input: string | number): Paisa {
  if (typeof input === "number") {
    if (!Number.isFinite(input)) throw new Error("Amount is not a number");
    return Math.round(input * 100);
  }
  const cleaned = input.replace(/,/g, "").replace(/^Rs\.?\s*/i, "").trim();
  if (cleaned === "") return 0;
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error(`"${input}" is not a valid amount`);
  }
  const negative = cleaned.startsWith("-");
  const [whole, frac = ""] = cleaned.replace("-", "").split(".");
  const paisa = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return negative ? -paisa : paisa;
}

/** 1250 -> "1,250.00" */
export function formatAmount(paisa: Paisa): string {
  const negative = paisa < 0;
  const abs = Math.abs(Math.round(paisa));
  const rupees = Math.floor(abs / 100);
  const rest = String(abs % 100).padStart(2, "0");
  return `${negative ? "-" : ""}${rupees.toLocaleString("en-PK")}.${rest}`;
}

/** 1250 -> "Rs 12.50" */
export function formatPKR(paisa: Paisa): string {
  return `Rs ${formatAmount(paisa)}`;
}

/** Paisa as a plain number of rupees, for Excel cells. */
export function toRupees(paisa: Paisa): number {
  return Math.round(paisa) / 100;
}

/** Percentage of an amount, rounded to the nearest paisa. */
export function percentOf(amount: Paisa, percent: number): Paisa {
  return Math.round((amount * percent) / 100);
}

/**
 * Split `total` across parts in proportion to `weights`, so that the parts add up to
 * exactly `total` (largest-remainder method). Used to spread a bill discount over lines.
 */
export function allocateProportionally(total: Paisa, weights: number[]): Paisa[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (weights.length === 0) return [];
  if (sum <= 0) {
    const result = weights.map(() => 0);
    result[0] = total;
    return result;
  }
  const exact = weights.map((w) => (total * w) / sum);
  const floors = exact.map((x) => Math.floor(x));
  let remainder = total - floors.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; remainder > 0; k = (k + 1) % order.length, remainder--) {
    floors[order[k].i] += 1;
  }
  return floors;
}
