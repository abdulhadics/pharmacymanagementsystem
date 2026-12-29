import { beforeEach, describe, expect, it } from "vitest";
import { addStock, hasTestDb, rid, seedWorld, stockOf, type World } from "./helpers";
import { createSale, createSalesReturn, getReceipt } from "@/server/services/sales";
import { saveMedicine } from "@/server/services/medicines";
import { ShortStockError, UserError } from "@/server/errors";
import { addDays, todayKey } from "@/lib/domain/dates";

const run = hasTestDb ? describe : describe.skip;
const cash = { cardPaisa: 0, creditPaisa: 0, tenderedPaisa: 0 };

run("POS sales against a real database", () => {
  let w: World;
  beforeEach(async () => {
    w = await seedWorld();
  });

  it("sells boxes, strips and loose tablets from the same stock, earliest expiry first (FR-LSE-01..03, FR-POS-02)", async () => {
    await addStock(w, w.panadolId, "LATE", addDays(todayKey(), 400), 100);
    await addStock(w, w.panadolId, "EARLY", addDays(todayKey(), 60), 15);
    const r = await createSale(w.db, w.counter1, {
      clientRequestId: rid(),
      lines: [
        { medicineId: w.panadolId, unitName: "Strip", quantity: 1 }, // 10 tablets
        { medicineId: w.panadolId, unitName: "Tablet", quantity: 8 }, // 8 tablets -> 5 from EARLY, 3 from LATE
      ],
      payment: cash,
    });
    expect(r.billNo).toBe("B-000001");
    expect(await stockOf(w, w.panadolId)).toEqual({ LATE: 97, EARLY: 0 });
    const receipt = await getReceipt(w.db, r.saleId);
    expect(receipt!.sale.totalPaisa).toBe(3000 + 8 * 300);
    expect(receipt!.sale.lines[1].batches.map((b) => [b.batchNo, b.quantityBase])).toEqual([
      ["EARLY", 5],
      ["LATE", 3],
    ]);
    expect(receipt!.sale.lines.map((l) => l.unitName)).toEqual(["Strip", "Tablet"]);
  });

  it("never sells an expired batch (FR-INV-07)", async () => {
    await addStock(w, w.panadolId, "OK", addDays(todayKey(), 100), 5);
    await w.db.batch.create({
      data: { medicineId: w.panadolId, batchNo: "EXPIRED", expiryDate: new Date(`${addDays(todayKey(), -1)}T00:00:00Z`), quantity: 500, unitCostPaisa: 100 },
    });
    await expect(
      createSale(w.db, w.counter1, { clientRequestId: rid(), lines: [{ medicineId: w.panadolId, unitName: "Tablet", quantity: 6 }], payment: cash }),
    ).rejects.toBeInstanceOf(ShortStockError);
    expect(await stockOf(w, w.panadolId)).toEqual({ OK: 5, EXPIRED: 500 });
  });

  it("blocks loose sale of a medicine marked not for loose sale (FR-LSE-05)", async () => {
    const m = await saveMedicine(w.db, w.admin, null, {
      brandName: "Augmentin",
      allowLooseSale: false,
      units: [
        { name: "Tablet", factor: 1, salePricePaisa: null },
        { name: "Strip", factor: 6, salePricePaisa: 60000 },
      ],
    });
    await addStock(w, m.id, "A1", addDays(todayKey(), 300), 60);
    await expect(
      createSale(w.db, w.counter1, { clientRequestId: rid(), lines: [{ medicineId: m.id, unitName: "Tablet", quantity: 2 }], payment: cash }),
    ).rejects.toThrow(/not sold as loose/);
    await createSale(w.db, w.counter1, { clientRequestId: rid(), lines: [{ medicineId: m.id, unitName: "Strip", quantity: 1 }], payment: cash });
    expect(await stockOf(w, m.id)).toEqual({ A1: 54 });
  });

  it("two counters racing for the last stock: never oversells, and the loser is told which item is short (FR-CTR-01..03)", async () => {
    await addStock(w, w.panadolId, "B1", addDays(todayKey(), 200), 10);
    const attempt = (counter: World["counter1"]) =>
      createSale(w.db, counter, { clientRequestId: rid(), lines: [{ medicineId: w.panadolId, unitName: "Strip", quantity: 1 }], payment: cash });
    const results = await Promise.allSettled([attempt(w.counter1), attempt(w.counter2)]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0].reason).toBeInstanceOf(ShortStockError);
    expect(failed[0].reason.message).toMatch(/Panadol 500mg/);
    expect(await stockOf(w, w.panadolId)).toEqual({ B1: 0 });
  });

  it("20 simultaneous sales of 1 tablet against 12 in stock: exactly 12 succeed, bill numbers unique with no gaps (FR-CTR-04)", async () => {
    await addStock(w, w.panadolId, "B1", addDays(todayKey(), 200), 7);
    await addStock(w, w.panadolId, "B2", addDays(todayKey(), 300), 5);
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) =>
        createSale(w.db, i % 2 ? w.counter1 : w.counter2, { clientRequestId: rid(), lines: [{ medicineId: w.panadolId, unitName: "Tablet", quantity: 1 }], payment: cash }),
      ),
    );
    const ok = results.filter((r) => r.status === "fulfilled").map((r) => (r as PromiseFulfilledResult<{ billNo: string }>).value.billNo);
    expect(ok).toHaveLength(12);
    expect(new Set(ok).size).toBe(12);
    expect([...ok].sort()).toEqual(Array.from({ length: 12 }, (_, i) => `B-${String(i + 1).padStart(6, "0")}`));
    expect(await stockOf(w, w.panadolId)).toEqual({ B1: 0, B2: 0 });
    const moved = await w.db.stockMovement.aggregate({ where: { type: "SALE" }, _sum: { quantityChange: true } });
    expect(moved._sum.quantityChange).toBe(-12);
  });

  it("saving the same bill twice (network retry) creates only one bill (FR-CTR-06)", async () => {
    await addStock(w, w.panadolId, "B1", addDays(todayKey(), 200), 50);
    const id = rid();
    const input = { clientRequestId: id, lines: [{ medicineId: w.panadolId, unitName: "Strip", quantity: 2 }], payment: cash };
    const [a, b] = await Promise.all([createSale(w.db, w.counter1, input), createSale(w.db, w.counter1, input)]);
    expect(a.saleId).toBe(b.saleId);
    expect(await w.db.sale.count()).toBe(1);
    expect(await stockOf(w, w.panadolId)).toEqual({ B1: 30 });
  });

  it("a failed sale leaves nothing behind: no stock taken, no bill number used (NFR-05)", async () => {
    await addStock(w, w.panadolId, "B1", addDays(todayKey(), 200), 50);
    await expect(
      createSale(w.db, w.counter1, {
        clientRequestId: rid(),
        lines: [{ medicineId: w.panadolId, unitName: "Strip", quantity: 1 }],
        payment: { cardPaisa: 0, creditPaisa: 3000, tenderedPaisa: 0 }, // credit with no customer
      }),
    ).rejects.toThrow(/registered customer/);
    expect(await stockOf(w, w.panadolId)).toEqual({ B1: 50 });
    const next = await createSale(w.db, w.counter1, { clientRequestId: rid(), lines: [{ medicineId: w.panadolId, unitName: "Strip", quantity: 1 }], payment: cash });
    expect(next.billNo).toBe("B-000001");
  });

  it("refuses a bill when a price changed after it was rung up", async () => {
    await addStock(w, w.panadolId, "B1", addDays(todayKey(), 200), 50);
    await expect(
      createSale(w.db, w.counter1, { clientRequestId: rid(), lines: [{ medicineId: w.panadolId, unitName: "Strip", quantity: 1 }], payment: cash, expectedTotalPaisa: 2500 }),
    ).rejects.toThrow(/price changed/);
  });

  it("enforces discount limits for the cashier but lets Admin go past them (FR-POS-03)", async () => {
    await addStock(w, w.panadolId, "B1", addDays(todayKey(), 200), 50);
    const line = { medicineId: w.panadolId, unitName: "Strip", quantity: 1, discount: { type: "PERCENT" as const, value: 25 } };
    await expect(createSale(w.db, w.counter1, { clientRequestId: rid(), lines: [line], payment: cash })).rejects.toThrow(/limit/);
    const r = await createSale(w.db, w.admin, { clientRequestId: rid(), lines: [line], payment: cash });
    expect((await getReceipt(w.db, r.saleId))!.sale.totalPaisa).toBe(2250);
  });

  it("returns loose tablets to the batch they came from and refunds what was paid (FR-POS-08, FR-LSE-07)", async () => {
    await addStock(w, w.panadolId, "EARLY", addDays(todayKey(), 60), 4);
    await addStock(w, w.panadolId, "LATE", addDays(todayKey(), 400), 100);
    const sale = await createSale(w.db, w.counter1, {
      clientRequestId: rid(),
      lines: [{ medicineId: w.panadolId, unitName: "Tablet", quantity: 6 }],
      billDiscount: { type: "AMOUNT", value: 100 },
      payment: cash,
    });
    const receipt = (await getReceipt(w.db, sale.saleId))!;
    const late = receipt.sale.lines[0].batches.find((b) => b.batchNo === "LATE")!;
    const ret = await createSalesReturn(w.db, w.pharmacist, { saleId: sale.saleId, items: [{ allocationId: late.allocationId, quantityBase: 2 }], refundMethod: "CASH" });
    expect(ret.totalPaisa).toBe(Math.round(((1800 - 100) * 2) / 6));
    expect(await stockOf(w, w.panadolId)).toEqual({ EARLY: 0, LATE: 100 });
    await expect(
      createSalesReturn(w.db, w.pharmacist, { saleId: sale.saleId, items: [{ allocationId: late.allocationId, quantityBase: 1 }], refundMethod: "CASH" }),
    ).rejects.toThrow(/can still be returned/);
    await expect(
      createSalesReturn(w.db, w.counter1, { saleId: sale.saleId, items: [{ allocationId: late.allocationId, quantityBase: 1 }], refundMethod: "CASH" }),
    ).rejects.toBeInstanceOf(UserError); // cashiers cannot process returns
  });
});
