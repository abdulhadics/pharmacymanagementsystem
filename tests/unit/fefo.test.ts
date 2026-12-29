import { describe, expect, it } from "vitest";
import { allocateFefo, sellableQuantity } from "@/lib/domain/fefo";
import { isExpired, isNearExpiry, parseExpiry } from "@/lib/domain/dates";

const today = "2026-12-29";
const batches = [
  { id: 3, batchNo: "C", expiryDate: "2027-06-30", quantity: 50 },
  { id: 1, batchNo: "A", expiryDate: "2027-01-31", quantity: 8 },
  { id: 2, batchNo: "OLD", expiryDate: "2026-11-30", quantity: 100 }, // expired
  { id: 4, batchNo: "B", expiryDate: "2027-03-31", quantity: 0 },
];

describe("FEFO batch picking (FR-POS-02, FR-INV-07)", () => {
  it("takes from the earliest-expiring batch first", () => {
    const r = allocateFefo(batches, 5, today);
    expect(r).toEqual({ ok: true, allocations: [{ batchId: 1, batchNo: "A", expiryDate: "2027-01-31", quantityBase: 5 }] });
  });

  it("splits across batches when the first runs out", () => {
    const r = allocateFefo(batches, 20, today);
    expect(r.ok && r.allocations.map((a) => [a.batchNo, a.quantityBase])).toEqual([
      ["A", 8],
      ["C", 12],
    ]);
  });

  it("never sells from an expired batch, even if it has stock", () => {
    const r = allocateFefo(batches, 100, today);
    expect(r).toEqual({ ok: false, available: 58, requested: 100 });
    expect(sellableQuantity(batches, today)).toBe(58);
  });

  it("treats the expiry date itself as still sellable, and the next day as expired", () => {
    expect(isExpired("2026-12-29", today)).toBe(false);
    expect(isExpired("2026-12-28", today)).toBe(true);
  });

  it("breaks ties between same-expiry batches by the older batch", () => {
    const r = allocateFefo(
      [
        { id: 9, batchNo: "new", expiryDate: "2027-05-31", quantity: 5 },
        { id: 7, batchNo: "old", expiryDate: "2027-05-31", quantity: 5 },
      ],
      6,
      today,
    );
    expect(r.ok && r.allocations.map((a) => a.batchNo)).toEqual(["old", "new"]);
  });
});

describe("expiry dates", () => {
  it("reads month/year expiry as the last day of that month", () => {
    expect(parseExpiry("08/2027")).toBe("2027-08-31");
    expect(parseExpiry("2/2028")).toBe("2028-02-29");
    expect(parseExpiry("2027-04")).toBe("2027-04-30");
    expect(parseExpiry("06/27")).toBe("2027-06-30");
    expect(parseExpiry("2027-05-15")).toBe("2027-05-15");
    expect(() => parseExpiry("13/2027")).toThrow();
  });

  it("flags near-expiry within the window but not expired stock", () => {
    expect(isNearExpiry("2027-03-01", today, 90)).toBe(true);
    expect(isNearExpiry("2027-06-01", today, 90)).toBe(false);
    expect(isNearExpiry("2026-12-01", today, 90)).toBe(false);
  });
});
