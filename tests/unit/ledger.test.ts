import { describe, expect, it } from "vitest";
import { balanceOf, buildStatement, checkCreditLimit, reversalFor } from "@/lib/domain/ledger";

const t = (n: number) => new Date(Date.UTC(2026, 11, n));
const entries = [
  { id: 1, type: "OPENING_BALANCE", amountPaisa: 50000, createdAt: t(1) },
  { id: 2, type: "CREDIT_SALE", amountPaisa: 12000, createdAt: t(2) },
  { id: 3, type: "PAYMENT", amountPaisa: -20000, createdAt: t(3) },
  { id: 4, type: "CREDIT_SALE", amountPaisa: 9900, createdAt: t(4) },
  { id: 5, type: "REVERSAL", amountPaisa: -9900, createdAt: t(5), reversesId: 4 },
];

describe("udhaar ledger (FR-CUS-04, FR-CUS-07)", () => {
  it("balance is the sum of entries", () => {
    expect(balanceOf(entries)).toBe(42000);
  });

  it("statement shows a running balance and marks reversed entries", () => {
    const rows = buildStatement(entries);
    expect(rows.map((r) => r.balancePaisa)).toEqual([50000, 62000, 42000, 51900, 42000]);
    expect(rows[3].reversed).toBe(true);
    expect(rows[2].creditPaisa).toBe(20000);
  });

  it("a reversal cancels exactly, once, and cannot itself be reversed", () => {
    expect(reversalFor(entries[1], false)).toBe(-12000);
    expect(() => reversalFor(entries[3], true)).toThrow(/already/);
    expect(() => reversalFor(entries[4], false)).toThrow(/cannot itself/);
  });

  it("warns when a credit sale passes the credit limit (FR-CUS-02)", () => {
    expect(checkCreditLimit(42000, 10000, 50000).overLimit).toBe(true);
    expect(checkCreditLimit(42000, 8000, 50000).overLimit).toBe(false);
    expect(checkCreditLimit(42000, 10000, null).overLimit).toBe(false);
  });
});
