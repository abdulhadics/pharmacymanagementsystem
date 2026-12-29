import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import type { Db, Tx } from "../db";
import { ShortStockError, UserError } from "../errors";
import { assertCan, audit, decimalToNumber, getSettings, nextDocumentNumber, type Actor, type DbOrTx } from "./common";
import { takeFromBatch } from "./stock";
import { can } from "@/lib/permissions";
import { calculateBill, refundAmount, settlePayment, BillError } from "@/lib/domain/billing";
import { allocateFefo, type Allocation } from "@/lib/domain/fefo";
import { dateKeyToDate, dateToKey, todayKey } from "@/lib/domain/dates";
import { describeQuantity, sellableUnits, sortUnits, unitPrice } from "@/lib/domain/units";
import { checkCreditLimit } from "@/lib/domain/ledger";

const discountSchema = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("AMOUNT"), value: z.number().int().min(0) }),
    z.object({ type: z.literal("PERCENT"), value: z.number().min(0).max(100) }),
  ])
  .nullable()
  .optional();

export const saleInputSchema = z.object({
  clientRequestId: z.string().min(8).max(64),
  customerId: z.number().int().nullable().optional(),
  lines: z
    .array(
      z.object({
        medicineId: z.number().int(),
        unitName: z.string().min(1),
        quantity: z.number().int().positive(),
        discount: discountSchema,
      }),
    )
    .min(1, "The bill has no items")
    .max(100),
  billDiscount: discountSchema,
  payment: z.object({
    cardPaisa: z.number().int().min(0).default(0),
    creditPaisa: z.number().int().min(0).default(0),
    tenderedPaisa: z.number().int().min(0).default(0),
  }),
  /** The total the counter showed the customer. If prices changed meanwhile, we stop and say so. */
  expectedTotalPaisa: z.number().int().optional(),
  /** The cashier saw the "over credit limit" warning and chose to go ahead (FR-CUS-02). */
  confirmOverLimit: z.boolean().optional(),
});
export type SaleInput = z.input<typeof saleInputSchema>;

export class CreditLimitWarning extends UserError {
  constructor(public readonly check: { balanceBefore: number; balanceAfter: number; limitPaisa: number | null }) {
    super("This sale takes the customer over their credit limit.", "CREDIT_LIMIT", check);
  }
}

/**
 * Saves a bill. Everything happens in ONE database transaction (NFR-05): stock is taken,
 * the bill and its lines are written, the bill number is assigned and udhaar is added, or,
 * if anything fails (including a power cut half way), none of it is saved.
 *
 * Two counters selling the last strip at the same moment (FR-CTR-03): we lock the
 * medicine's batch rows with SELECT ... FOR UPDATE before checking stock. The second counter
 * waits a few milliseconds for the first to finish, then sees the reduced stock and gets a
 * clear "not enough stock" message naming the item.
 */
export async function createSale(db: Db, actor: Actor, raw: SaleInput) {
  assertCan(actor, "pos.sell");
  const input = saleInputSchema.parse(raw);
  if (actor.counterId == null) throw new UserError("This computer is not set up as a counter. Ask Admin to choose its counter.");
  const counterId = actor.counterId;

  // Same request sent twice (network dropped after saving): hand back the saved bill.
  const already = await db.sale.findUnique({ where: { clientRequestId: input.clientRequestId } });
  if (already) return { saleId: already.id, billNo: already.billNo, duplicate: true };

  try {
    return await db.$transaction(
      async (tx) => {
        const settings = await getSettings(tx);
        const today = todayKey();
        const medicineIds = [...new Set(input.lines.map((l) => l.medicineId))];
        const medicines = await tx.medicine.findMany({ where: { id: { in: medicineIds } }, include: { units: true } });
        const byId = new Map(medicines.map((m) => [m.id, m]));

        // 1. Price each line on the server (the browser's prices are never trusted).
        const priced = input.lines.map((l, i) => {
          const m = byId.get(l.medicineId);
          if (!m || !m.active) throw new UserError(`Line ${i + 1}: medicine not found or inactive`);
          const defs = sortUnits(m.units).map((u) => ({ name: u.name, factor: u.factor, salePricePaisa: u.salePricePaisa }));
          const unit = sellableUnits(defs, m.allowLooseSale).find((u) => u.name === l.unitName);
          if (!unit) {
            throw new UserError(
              defs.some((u) => u.name === l.unitName)
                ? `${m.brandName} is not sold as loose ${l.unitName} (FR-LSE-05)`
                : `${m.brandName}: unknown unit ${l.unitName}`,
            );
          }
          return { input: l, medicine: m, unit, price: unitPrice(defs, unit, settings.looseRounding), quantityBase: l.quantity * unit.factor };
        });

        // 2. Lock this bill's batches, always in the same order so two counters cannot deadlock.
        const batches = await tx.$queryRaw<{ id: number; medicineId: number; batchNo: string; expiryDate: Date; quantity: number; unitCostPaisa: string }[]>`
          SELECT id, "medicineId", "batchNo", "expiryDate", quantity, "unitCostPaisa"::text
          FROM "Batch"
          WHERE "medicineId" = ANY(${medicineIds}::int[]) AND quantity > 0 AND "expiryDate" >= ${dateKeyToDate(today)}::date
          ORDER BY "medicineId", "expiryDate", id
          FOR UPDATE`;

        // 3. FEFO: pick batches line by line from the locked stock.
        const remaining = new Map(batches.map((b) => [b.id, b.quantity]));
        const short: { medicine: string; requested: string; available: string }[] = [];
        const allocationsPerLine: Allocation[][] = [];
        const needPerMedicine = new Map<number, number>();
        for (const p of priced) needPerMedicine.set(p.medicine.id, (needPerMedicine.get(p.medicine.id) ?? 0) + p.quantityBase);
        for (const [medicineId, need] of needPerMedicine) {
          const have = batches.filter((b) => b.medicineId === medicineId).reduce((s, b) => s + b.quantity, 0);
          if (have < need) {
            const m = byId.get(medicineId)!;
            short.push({ medicine: `${m.brandName} ${m.strength}`.trim(), requested: describeQuantity(need, m.units), available: describeQuantity(have, m.units) || "0" });
          }
        }
        if (short.length) throw new ShortStockError(short);
        for (const p of priced) {
          const own = batches
            .filter((b) => b.medicineId === p.medicine.id)
            .map((b) => ({ id: b.id, batchNo: b.batchNo, expiryDate: dateToKey(b.expiryDate), quantity: remaining.get(b.id)! }));
          const r = allocateFefo(own, p.quantityBase, today);
          if (!r.ok) throw new Error("FEFO allocation failed after stock check"); // cannot happen
          for (const a of r.allocations) remaining.set(a.batchId, remaining.get(a.batchId)! - a.quantityBase);
          allocationsPerLine.push(r.allocations);
        }

        // 4. Totals, discounts and payment split.
        const bill = calculateBill(
          priced.map((p) => ({ unitPricePaisa: p.price, quantity: p.input.quantity, discount: p.input.discount ?? null })),
          input.billDiscount ?? null,
          { maxItemDiscountPct: settings.maxItemDiscountPct, maxBillDiscountPct: settings.maxBillDiscountPct, bypass: can(actor.role, "discount.bypassLimits") },
        );
        if (input.expectedTotalPaisa != null && input.expectedTotalPaisa !== bill.totalPaisa) {
          throw new UserError("A price changed while this bill was open. Please check the bill and save again.", "PRICE_CHANGED", { totalPaisa: bill.totalPaisa });
        }
        const pay = settlePayment(bill.totalPaisa, input.payment);

        // 5. Udhaar: registered customers only (SRS 9.1 point 4), with a credit-limit check.
        let balanceAfter: number | null = null;
        const customerId = input.customerId ?? null;
        if (customerId != null) {
          await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${customerId} FOR UPDATE`;
          const customer = await tx.customer.findUnique({ where: { id: customerId } });
          if (!customer || !customer.active) throw new UserError("Customer not found or inactive");
          const agg = await tx.customerLedgerEntry.aggregate({ where: { customerId }, _sum: { amountPaisa: true } });
          const check = checkCreditLimit(agg._sum.amountPaisa ?? 0, pay.creditPaisa, customer.creditLimitPaisa);
          if (check.overLimit) {
            if (settings.creditLimitPolicy === "BLOCK" && !can(actor.role, "discount.bypassLimits")) {
              throw new UserError("This sale takes the customer over their credit limit, and the pharmacy does not allow that.", "CREDIT_LIMIT_BLOCKED", check);
            }
            if (!input.confirmOverLimit) throw new CreditLimitWarning(check);
          }
          balanceAfter = check.balanceAfter;
        } else if (pay.creditPaisa > 0) {
          throw new UserError("Choose a registered customer to put part of the bill on udhaar");
        }

        // 6. Write the bill.
        const billNo = await nextDocumentNumber(tx, "BILL");
        const sale = await tx.sale.create({
          data: {
            billNo,
            clientRequestId: input.clientRequestId,
            counterId,
            userId: actor.userId,
            customerId,
            subtotalPaisa: bill.subtotalPaisa,
            itemDiscountPaisa: bill.itemDiscountPaisa,
            billDiscountPaisa: bill.billDiscountPaisa,
            totalPaisa: bill.totalPaisa,
            cashPaisa: pay.cashPaisa,
            cardPaisa: pay.cardPaisa,
            creditPaisa: pay.creditPaisa,
            tenderedPaisa: pay.tenderedPaisa,
            changePaisa: pay.changePaisa,
            customerBalanceAfterPaisa: balanceAfter,
            lines: {
              create: priced.map((p, i) => ({
                medicineId: p.medicine.id,
                unitName: p.unit.name,
                unitFactor: p.unit.factor,
                quantity: p.input.quantity,
                quantityBase: p.quantityBase,
                unitPricePaisa: p.price,
                discountPaisa: bill.lines[i].discountPaisa,
                totalPaisa: bill.lines[i].totalPaisa,
                netPaisa: bill.lines[i].netPaisa,
                allocations: {
                  create: allocationsPerLine[i].map((a) => ({
                    batchId: a.batchId,
                    quantityBase: a.quantityBase,
                    unitCostPaisa: new Prisma.Decimal(batches.find((b) => b.id === a.batchId)!.unitCostPaisa),
                  })),
                },
              })),
            },
          },
        });

        // 7. Take the stock. The guarded UPDATE is a second safety net behind the row locks.
        for (const allocs of allocationsPerLine) {
          for (const a of allocs) {
            await takeFromBatch(tx, actor, { batchId: a.batchId, quantityBase: a.quantityBase, type: "SALE", refId: sale.id, note: billNo });
          }
        }

        if (customerId != null && pay.creditPaisa > 0) {
          await tx.customerLedgerEntry.create({
            data: { customerId, type: "CREDIT_SALE", amountPaisa: pay.creditPaisa, refId: sale.id, note: `Bill ${billNo}`, counterId, userId: actor.userId },
          });
        }
        return { saleId: sale.id, billNo, duplicate: false };
      },
      { timeout: 15_000, maxWait: 10_000 },
    );
  } catch (err) {
    if (err instanceof BillError) throw new UserError(err.message);
    // Two retries of the same bill raced each other: return the one that won.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const existing = await db.sale.findUnique({ where: { clientRequestId: input.clientRequestId } });
      if (existing) return { saleId: existing.id, billNo: existing.billNo, duplicate: true };
    }
    throw err;
  }
}

/** Everything a receipt needs (FR-POS-05, FR-LSE-06, FR-CUS-08). */
export async function getReceipt(db: DbOrTx, saleId: number) {
  const sale = await db.sale.findUnique({
    where: { id: saleId },
    include: {
      counter: true,
      user: true,
      customer: true,
      lines: { include: { medicine: true, allocations: { include: { batch: true } } }, orderBy: { id: "asc" } },
      returns: { include: { lines: true } },
    },
  });
  if (!sale) return null;
  const settings = await getSettings(db);
  return {
    settings,
    sale: {
      id: sale.id,
      billNo: sale.billNo,
      createdAt: sale.createdAt,
      counter: sale.counter.name,
      receiptWidthMm: sale.counter.receiptWidthMm,
      openCashDrawer: sale.counter.openCashDrawer,
      cashier: sale.user.fullName,
      customer: sale.customer ? { id: sale.customer.id, name: sale.customer.name, phone: sale.customer.phone } : null,
      subtotalPaisa: sale.subtotalPaisa,
      itemDiscountPaisa: sale.itemDiscountPaisa,
      billDiscountPaisa: sale.billDiscountPaisa,
      totalPaisa: sale.totalPaisa,
      cashPaisa: sale.cashPaisa,
      cardPaisa: sale.cardPaisa,
      creditPaisa: sale.creditPaisa,
      tenderedPaisa: sale.tenderedPaisa,
      changePaisa: sale.changePaisa,
      customerBalanceAfterPaisa: sale.customerBalanceAfterPaisa,
      returnedPaisa: sale.returns.reduce((s, r) => s + r.totalPaisa, 0),
      lines: sale.lines.map((l) => ({
        id: l.id,
        medicine: `${l.medicine.brandName} ${l.medicine.strength}`.trim(),
        unitName: l.unitName,
        quantity: l.quantity,
        quantityBase: l.quantityBase,
        unitPricePaisa: l.unitPricePaisa,
        discountPaisa: l.discountPaisa,
        totalPaisa: l.totalPaisa,
        netPaisa: l.netPaisa,
        batches: l.allocations.map((a) => ({
          allocationId: a.id,
          batchNo: a.batch.batchNo,
          expiryDate: dateToKey(a.batch.expiryDate),
          quantityBase: a.quantityBase,
          returnedBase: a.returnedBase,
        })),
        baseUnitName: l.medicine.baseUnitName,
      })),
    },
  };
}

export async function findSales(db: DbOrTx, opts: { q?: string; from?: Date; to?: Date; counterId?: number; take?: number }) {
  const q = opts.q?.trim();
  return db.sale.findMany({
    where: {
      ...(q ? { OR: [{ billNo: { contains: q, mode: "insensitive" } }, { customer: { name: { contains: q, mode: "insensitive" } } }] } : {}),
      ...(opts.from || opts.to ? { createdAt: { gte: opts.from, lt: opts.to } } : {}),
      ...(opts.counterId ? { counterId: opts.counterId } : {}),
    },
    include: { counter: true, user: true, customer: true, _count: { select: { lines: true, returns: true } } },
    orderBy: { id: "desc" },
    take: opts.take ?? 50,
  });
}

// ─────────────── Returns (FR-POS-08, FR-LSE-07) ───────────────

export const returnInputSchema = z.object({
  saleId: z.number().int(),
  items: z.array(z.object({ allocationId: z.number().int(), quantityBase: z.number().int().positive() })).min(1, "Choose at least one item to return"),
  refundMethod: z.enum(["CASH", "CARD", "CUSTOMER_ACCOUNT"]),
  note: z.string().trim().max(300).default(""),
});

/**
 * Return against the original bill. Each unit goes back to the exact batch it was sold from,
 * loose tablets included, and the refund is what the customer actually paid for those units.
 */
export async function createSalesReturn(db: Db, actor: Actor, raw: z.input<typeof returnInputSchema>) {
  assertCan(actor, "pos.return");
  const input = returnInputSchema.parse(raw);
  if (actor.counterId == null) throw new UserError("This computer is not set up as a counter");
  const counterId = actor.counterId;

  return db.$transaction(async (tx: Tx) => {
    const sale = await tx.sale.findUnique({ where: { id: input.saleId }, include: { lines: { include: { allocations: true, medicine: true } } } });
    if (!sale) throw new UserError("Bill not found");
    if (input.refundMethod === "CUSTOMER_ACCOUNT" && !sale.customerId) throw new UserError("This bill has no customer, so it cannot be credited to an account");

    const ids = input.items.map((i) => i.allocationId);
    // Lock the sold-batch rows so two returns of the same bill cannot both succeed.
    await tx.$queryRaw`SELECT id FROM "SaleLineBatch" WHERE id = ANY(${ids}::int[]) ORDER BY id FOR UPDATE`;
    const allocations = await tx.saleLineBatch.findMany({ where: { id: { in: ids } } });

    const returnNo = await nextDocumentNumber(tx, "SALES_RETURN");
    let total = 0;
    const lines: { saleLineBatchId: number; quantityBase: number; amountPaisa: number }[] = [];
    const returnedPerLine = new Map<number, number>();
    for (const l of sale.lines) returnedPerLine.set(l.id, l.allocations.reduce((s, a) => s + a.returnedBase, 0));

    for (const item of input.items) {
      const a = allocations.find((x) => x.id === item.allocationId);
      const line = sale.lines.find((l) => l.id === a?.saleLineId);
      if (!a || !line) throw new UserError("Item does not belong to this bill");
      if (a.returnedBase + item.quantityBase > a.quantityBase) {
        throw new UserError(`${line.medicine.brandName}: only ${a.quantityBase - a.returnedBase} ${line.medicine.baseUnitName} can still be returned from this batch`);
      }
      const already = returnedPerLine.get(line.id)!;
      const amount = refundAmount(line.netPaisa, line.quantityBase, already, item.quantityBase);
      returnedPerLine.set(line.id, already + item.quantityBase);
      total += amount;
      lines.push({ saleLineBatchId: a.id, quantityBase: item.quantityBase, amountPaisa: amount });
      await tx.saleLineBatch.update({ where: { id: a.id }, data: { returnedBase: { increment: item.quantityBase } } });
      await tx.batch.update({ where: { id: a.batchId }, data: { quantity: { increment: item.quantityBase } } });
      await tx.stockMovement.create({
        data: { batchId: a.batchId, type: "SALE_RETURN", quantityChange: item.quantityBase, note: `${returnNo} for ${sale.billNo}`, userId: actor.userId },
      });
    }

    const ret = await tx.salesReturn.create({
      data: { returnNo, saleId: sale.id, counterId, userId: actor.userId, totalPaisa: total, refundMethod: input.refundMethod, note: input.note, lines: { create: lines } },
    });
    await tx.stockMovement.updateMany({ where: { note: `${returnNo} for ${sale.billNo}` }, data: { refId: ret.id } });
    if (input.refundMethod === "CUSTOMER_ACCOUNT") {
      await tx.customerLedgerEntry.create({
        data: { customerId: sale.customerId!, type: "SALE_RETURN", amountPaisa: -total, refId: ret.id, note: `Return ${returnNo} on bill ${sale.billNo}`, counterId, userId: actor.userId },
      });
    }
    await audit(tx, actor, "SALE_RETURN", "Sale", sale.id, { returnNo, billNo: sale.billNo, totalPaisa: total, refundMethod: input.refundMethod, items: lines });
    return { returnId: ret.id, returnNo, totalPaisa: total };
  });
}

export async function getSalesReturn(db: DbOrTx, id: number) {
  const r = await db.salesReturn.findUnique({
    where: { id },
    include: { sale: { include: { customer: true } }, lines: true },
  });
  if (!r) return null;
  const allocs = await db.saleLineBatch.findMany({
    where: { id: { in: r.lines.map((l) => l.saleLineBatchId) } },
    include: { batch: true, saleLine: { include: { medicine: true } } },
  });
  const [counter, user, settings] = await Promise.all([
    db.counter.findUnique({ where: { id: r.counterId } }),
    db.user.findUnique({ where: { id: r.userId } }),
    getSettings(db),
  ]);
  return {
    settings,
    ret: r,
    counter: counter?.name ?? "",
    receiptWidthMm: counter?.receiptWidthMm ?? 80,
    user: user?.fullName ?? "",
    lines: r.lines.map((l) => {
      const a = allocs.find((x) => x.id === l.saleLineBatchId)!;
      return {
        medicine: `${a.saleLine.medicine.brandName} ${a.saleLine.medicine.strength}`.trim(),
        batchNo: a.batch.batchNo,
        quantityText: `${l.quantityBase} ${a.saleLine.medicine.baseUnitName}`,
        amountPaisa: l.amountPaisa,
      };
    }),
  };
}

// ─────────────── Held bills (FR-POS-07) ───────────────

export async function holdBill(db: DbOrTx, actor: Actor, label: string, cart: unknown) {
  assertCan(actor, "pos.sell");
  if (actor.counterId == null) throw new UserError("This computer is not set up as a counter");
  return db.heldBill.create({ data: { counterId: actor.counterId, userId: actor.userId, label: label.trim() || "Held bill", cart: cart as object } });
}

export async function listHeldBills(db: DbOrTx, actor: Actor) {
  if (actor.counterId == null) return [];
  return db.heldBill.findMany({ where: { counterId: actor.counterId }, orderBy: { id: "desc" } });
}

/** Resuming removes the held bill and gives its cart back to the counter. */
export async function takeHeldBill(db: DbOrTx, actor: Actor, id: number) {
  assertCan(actor, "pos.sell");
  const held = await db.heldBill.findUnique({ where: { id } });
  if (!held || held.counterId !== actor.counterId) throw new UserError("Held bill not found on this counter");
  await db.heldBill.delete({ where: { id } });
  return held.cart;
}

export function costOfAllocation(a: { quantityBase: number; unitCostPaisa: unknown }) {
  return a.quantityBase * decimalToNumber(a.unitCostPaisa as never);
}
