import { beforeEach, describe, expect, it } from "vitest";
import { addStock, hasTestDb, rid, seedWorld, stockOf, type World } from "./helpers";
import { createSale, createSalesReturn, getReceipt } from "@/server/services/sales";
import { customerBalance, customerStatement, outstandingCustomers, receiveCustomerPayment, reverseCustomerEntry, saveCustomer } from "@/server/services/customers";
import { createPurchase, createPurchaseReturn, paySupplier, saveSupplier, supplierStatement } from "@/server/services/purchases";
import { adjustStock, reorderSuggestions, stockAlerts } from "@/server/services/stock";
import { addDays, todayKey } from "@/lib/domain/dates";

const run = hasTestDb ? describe : describe.skip;

run("customers and udhaar", () => {
  let w: World;
  beforeEach(async () => {
    w = await seedWorld();
    await addStock(w, w.panadolId, "B1", addDays(todayKey(), 300), 1000);
  });

  it("part-paid bill goes to udhaar, payment and reversal are separate entries (FR-CUS-03..07)", async () => {
    const c = await saveCustomer(w.db, w.admin, null, { name: "Ahmed Khan", phone: "03001234567", creditLimitPaisa: 1000000, openingBalancePaisa: 50000 });
    const sale = await createSale(w.db, w.counter1, {
      clientRequestId: rid(),
      customerId: c.id,
      lines: [{ medicineId: w.panadolId, unitName: "Box", quantity: 1 }], // Rs 300
      payment: { cardPaisa: 0, creditPaisa: 20000, tenderedPaisa: 10000 },
    });
    expect(await customerBalance(w.db, c.id)).toBe(70000);
    expect((await getReceipt(w.db, sale.saleId))!.sale.customerBalanceAfterPaisa).toBe(70000);

    const pay = await receiveCustomerPayment(w.db, w.counter1, { customerId: c.id, amountPaisa: 30000, method: "CASH" });
    expect(pay.receiptNo).toBe("RC-000001");
    expect(await customerBalance(w.db, c.id)).toBe(40000);

    // A payment was typed wrongly: reverse it instead of editing the balance.
    const payEntry = await w.db.customerLedgerEntry.findFirstOrThrow({ where: { type: "PAYMENT" } });
    await expect(reverseCustomerEntry(w.db, w.counter1, payEntry.id, "typo")).rejects.toThrow(); // cashier may not
    await reverseCustomerEntry(w.db, w.admin, payEntry.id, "Entered twice");
    await expect(reverseCustomerEntry(w.db, w.admin, payEntry.id, "again")).rejects.toThrow(/already/);
    expect(await customerBalance(w.db, c.id)).toBe(70000);

    const st = (await customerStatement(w.db, c.id))!;
    expect(st.rows.map((r) => r.entry.type)).toEqual(["OPENING_BALANCE", "CREDIT_SALE", "PAYMENT", "REVERSAL"]);
    expect(st.rows.map((r) => r.balancePaisa)).toEqual([50000, 70000, 40000, 70000]);
    const out = await outstandingCustomers(w.db);
    expect(out[0]).toMatchObject({ name: "Ahmed Khan", balance: 70000 });
  });

  it("warns at the credit limit and only saves once the cashier confirms (FR-CUS-02)", async () => {
    const c = await saveCustomer(w.db, w.admin, null, { name: "Bilal", creditLimitPaisa: 10000 });
    const input = {
      clientRequestId: rid(),
      customerId: c.id,
      lines: [{ medicineId: w.panadolId, unitName: "Strip" as const, quantity: 5 }], // Rs 150
      payment: { cardPaisa: 0, creditPaisa: 15000, tenderedPaisa: 0 },
    };
    await expect(createSale(w.db, w.counter1, input)).rejects.toMatchObject({ code: "CREDIT_LIMIT" });
    expect(await w.db.sale.count()).toBe(0);
    await createSale(w.db, w.counter1, { ...input, confirmOverLimit: true });
    expect(await customerBalance(w.db, c.id)).toBe(15000);
  });

  it("a return on a credit bill reduces the customer's balance", async () => {
    const c = await saveCustomer(w.db, w.admin, null, { name: "Sana" });
    const sale = await createSale(w.db, w.counter1, {
      clientRequestId: rid(),
      customerId: c.id,
      lines: [{ medicineId: w.panadolId, unitName: "Strip", quantity: 2 }],
      payment: { cardPaisa: 0, creditPaisa: 6000, tenderedPaisa: 0 },
    });
    const r = (await getReceipt(w.db, sale.saleId))!;
    await createSalesReturn(w.db, w.admin, { saleId: sale.saleId, items: [{ allocationId: r.sale.lines[0].batches[0].allocationId, quantityBase: 10 }], refundMethod: "CUSTOMER_ACCOUNT" });
    expect(await customerBalance(w.db, c.id)).toBe(3000);
  });
});

run("purchases, suppliers and stock", () => {
  let w: World;
  beforeEach(async () => {
    w = await seedWorld();
  });

  it("receiving a purchase adds stock, bonus lowers the unit cost, and the supplier balance follows (FR-PUR-02..05)", async () => {
    const s = await saveSupplier(w.db, w.admin, null, { name: "Muller & Phipps", openingBalancePaisa: 100000 });
    const expiry = addDays(todayKey(), 500);
    const p = await createPurchase(w.db, w.pharmacist, {
      supplierId: s.id,
      invoiceNo: "INV-77",
      invoiceDate: todayKey(),
      lines: [{ medicineId: w.panadolId, unitName: "Box", batchNo: "pn501", expiry, quantity: 10, bonusQuantity: 2, unitCostPaisa: 24000 }],
    });
    expect(p.totalPaisa).toBe(240000);
    const batch = await w.db.batch.findFirstOrThrow({ where: { batchNo: "PN501" } });
    expect(batch.quantity).toBe(1200);
    expect(Number(batch.unitCostPaisa)).toBeCloseTo(200); // 2,400 Rs / 1,200 tablets = Rs 2

    await expect(
      createPurchase(w.db, w.pharmacist, { supplierId: s.id, invoiceNo: "INV-77", invoiceDate: todayKey(), lines: [{ medicineId: w.panadolId, unitName: "Box", batchNo: "X", expiry, quantity: 1, unitCostPaisa: 1 }] }),
    ).rejects.toThrow(/already entered/);

    await createPurchaseReturn(w.db, w.pharmacist, { supplierId: s.id, purchaseId: p.id, lines: [{ batchId: batch.id, quantityBase: 100, amountPaisa: 24000 }] });
    await paySupplier(w.db, w.admin, { supplierId: s.id, amountPaisa: 50000, method: "BANK" });
    const st = (await supplierStatement(w.db, s.id))!;
    expect(st.balancePaisa).toBe(100000 + 240000 - 24000 - 50000);
    expect(await stockOf(w, w.panadolId)).toEqual({ PN501: 1100 });
  });

  it("stock adjustments need a reason and cannot take stock below zero (FR-INV-08)", async () => {
    const b = await addStock(w, w.panadolId, "B1", addDays(todayKey(), 300), 30);
    await adjustStock(w.db, w.pharmacist, { batchId: b, quantityChange: -5, reason: "DAMAGED", note: "Wet strip" });
    await expect(adjustStock(w.db, w.pharmacist, { batchId: b, quantityChange: -50, reason: "LOST" })).rejects.toThrow(/Not enough stock/);
    await expect(adjustStock(w.db, w.pharmacist, { batchId: b, quantityChange: 5, reason: "DAMAGED" })).rejects.toThrow(/count correction/);
    await expect(adjustStock(w.db, w.counter1, { batchId: b, quantityChange: -1, reason: "LOST" })).rejects.toThrow(/permission/);
    expect(await stockOf(w, w.panadolId)).toEqual({ B1: 25 });
    expect(await w.db.auditLog.count({ where: { action: "STOCK_ADJUSTMENT" } })).toBe(1);
  });

  it("flags low stock, near-expiry and expired stock, and suggests a reorder (FR-INV-05, FR-INV-06, FR-PUR-06)", async () => {
    await addStock(w, w.panadolId, "SOON", addDays(todayKey(), 30), 20);
    await w.db.batch.create({ data: { medicineId: w.panadolId, batchNo: "OLD", expiryDate: new Date(`${addDays(todayKey(), -10)}T00:00:00Z`), quantity: 40, unitCostPaisa: 100 } });
    const a = await stockAlerts(w.db);
    expect(a.lowStock.map((l) => l.brandName)).toEqual(["Panadol"]); // 20 sellable <= reorder level 50
    expect(a.nearExpiry.map((b) => b.batchNo)).toEqual(["SOON"]);
    expect(a.expired.map((b) => b.batchNo)).toEqual(["OLD"]);
    const r = await reorderSuggestions(w.db);
    expect(r[0]).toMatchObject({ medicine: "Panadol 500mg", suggestText: "1 Box" });
  });
});
