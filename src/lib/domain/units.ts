/**
 * Pack sizes and loose sales (FR-INV-03, FR-LSE-01..05).
 *
 * Every medicine counts stock in its SMALLEST unit. Bigger units (strip, box) are just a
 * factor: 1 Strip = 10 Tablets, 1 Box = 10 Strips = 100 Tablets. Selling a box takes 100
 * from the same number that loose tablet sales take from, so the counts can never disagree.
 */
import type { Paisa } from "./money";

export type LooseRounding = "NONE" | "NEAREST_RUPEE" | "UP_RUPEE" | "NEAREST_HALF";

export interface UnitDef {
  name: string;
  /** How many smallest units are in one of this unit. The smallest unit has factor 1. */
  factor: number;
  /** Sale price of one of this unit in paisa, or null to derive it (smallest unit only). */
  salePricePaisa: number | null;
}

export function sortUnits<T extends { factor: number }>(units: T[]): T[] {
  return [...units].sort((a, b) => a.factor - b.factor);
}

/** Checks a medicine's pack levels before they are saved. Returns a list of problems. */
export function validateUnits(units: UnitDef[]): string[] {
  const problems: string[] = [];
  const sorted = sortUnits(units);
  if (sorted.length === 0) problems.push("At least one unit is needed");
  if (sorted.length && sorted[0].factor !== 1) problems.push("The smallest unit must have a factor of 1");
  const factors = new Set<number>();
  const names = new Set<string>();
  for (const u of sorted) {
    if (!Number.isInteger(u.factor) || u.factor < 1) problems.push(`${u.name}: factor must be a whole number of 1 or more`);
    if (factors.has(u.factor)) problems.push(`Two units have the same factor ${u.factor}`);
    if (names.has(u.name.toLowerCase())) problems.push(`Unit name "${u.name}" is used twice`);
    factors.add(u.factor);
    names.add(u.name.toLowerCase());
    if (u.factor > 1 && (u.salePricePaisa == null || u.salePricePaisa <= 0)) {
      problems.push(`${u.name}: sale price is required`);
    }
  }
  // Each bigger unit should be a whole multiple of the next smaller one (box = 10 strips).
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].factor % sorted[i - 1].factor !== 0) {
      problems.push(`${sorted[i].name} (${sorted[i].factor}) is not a whole number of ${sorted[i - 1].name} (${sorted[i - 1].factor})`);
    }
  }
  if (sorted.length === 1 && (sorted[0].salePricePaisa == null || sorted[0].salePricePaisa <= 0)) {
    problems.push(`${sorted[0].name}: sale price is required`);
  }
  return problems;
}

export function roundLoosePrice(paisa: number, rule: LooseRounding): Paisa {
  switch (rule) {
    case "NONE":
      return Math.round(paisa);
    case "NEAREST_RUPEE":
      return Math.max(100, Math.round(paisa / 100) * 100);
    case "UP_RUPEE":
      return Math.ceil(paisa / 100) * 100;
    case "NEAREST_HALF":
      return Math.max(50, Math.round(paisa / 50) * 50);
  }
}

/**
 * Price of ONE of `unit`. Pack prices are taken as entered. For a unit without its own price
 * (normally the loose tablet) the price is worked out from the smallest priced pack above it
 * and rounded with the pharmacy's rounding rule (FR-LSE-04, SRS 9.1 point 3).
 */
export function unitPrice(units: UnitDef[], unit: UnitDef, rounding: LooseRounding): Paisa {
  if (unit.salePricePaisa != null && unit.salePricePaisa > 0) return unit.salePricePaisa;
  const priced = sortUnits(units).find((u) => u.factor > unit.factor && u.salePricePaisa != null && u.salePricePaisa > 0);
  if (!priced) throw new Error(`No price set for ${unit.name}`);
  const exact = (priced.salePricePaisa! * unit.factor) / priced.factor;
  return roundLoosePrice(exact, rounding);
}

/**
 * Units the counter may sell. If the medicine is "not for loose sale" (FR-LSE-05), the
 * smallest unit is hidden, unless it is the only unit (a syrup bottle, an inhaler).
 */
export function sellableUnits<T extends { factor: number }>(units: T[], allowLooseSale: boolean): T[] {
  const sorted = sortUnits(units);
  if (allowLooseSale || sorted.length <= 1) return sorted;
  return sorted.filter((u) => u.factor > 1);
}

export function toBaseQuantity(quantity: number, factor: number): number {
  if (!Number.isInteger(quantity) || quantity <= 0) throw new Error("Quantity must be a whole number above 0");
  return quantity * factor;
}

/**
 * 234 tablets with Box(100), Strip(10), Tablet(1) -> "2 Box, 3 Strip, 4 Tablet" (FR-LSE-02).
 */
export function describeQuantity(quantityBase: number, units: { name: string; factor: number }[]): string {
  if (quantityBase === 0) return "0";
  const sorted = sortUnits(units).reverse();
  let left = Math.abs(quantityBase);
  const parts: string[] = [];
  for (const u of sorted) {
    const n = Math.floor(left / u.factor);
    if (n > 0) {
      parts.push(`${n} ${u.name}`);
      left -= n * u.factor;
    }
  }
  return (quantityBase < 0 ? "-" : "") + parts.join(", ");
}
