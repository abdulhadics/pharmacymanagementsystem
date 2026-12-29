import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { UserError } from "../errors";
import type { Tx } from "../db";
import { assertCan, audit, decimalToNumber, getSettings, type Actor, type DbOrTx } from "./common";
import { addDays, dateKeyToDate, dateToKey, isExpired, isNearExpiry, parseExpiry, todayKey } from "@/lib/domain/dates";
import { describeQuantity, sortUnits } from "@/lib/domain/units";
import type { StockMovementType } from "@/generated/prisma/enums";

/**
 * Adds stock to a batch (creating the batch if it is new) inside a transaction.
 * If the same batch arrives again at a different cost, the cost becomes the weighted average,
 * so profit stays correct.
 */
export async function addToBatch(
  tx: Tx,
  actor: Actor,
  args: { medicineId: number; batchNo: string; expiryDate: string; quantityBase: number; unitCostPaisa: number; type: StockMovementType; refId?: number; note?: string },
) {
  if (args.quantityBase <= 0) throw new UserError("Quantity must be above 0");
  const batchNo = args.batchNo.trim().toUpperCase();
  if (!batchNo) throw new UserError("Batch number is required");
  const expiry = dateKeyToDate(args.expiryDate);
  const existing = await tx.$queryRaw<{ id: number; quantity: number; unitCostPaisa: string }[]>`
    SELECT id, quantity, "unitCostPaisa"::text FROM "Batch"
    WHERE "medicineId" = ${args.medicineId} AND "batchNo" = ${batchNo} AND "expiryDate" = ${expiry}::date
    FOR UPDATE`;
  let batchId: number;
  if (existing.length) {
    const b = existing[0];
    const oldCost = Number(b.unitCostPaisa);
    const newQty = b.quantity + args.quantityBase;
    const avg = newQty > 0 ? (b.quantity * oldCost + args.quantityBase * args.unitCostPaisa) / newQty : args.unitCostPaisa;
    await tx.batch.update({ where: { id: b.id }, data: { quantity: { increment: args.quantityBase }, unitCostPaisa: new Prisma.Decimal(avg.toFixed(4)) } });
    batchId = b.id;
  } else {
    const created = await tx.batch.create({
      data: { medicineId: args.medicineId, batchNo, expiryDate: expiry, quantity: args.quantityBase, unitCostPaisa: new Prisma.Decimal(args.unitCostPaisa.toFixed(4)) },
    });
    batchId = created.id;
  }
  await tx.stockMovement.create({
    data: { batchId, type: args.type, quantityChange: args.quantityBase, refId: args.refId, note: args.note ?? "", userId: actor.userId },
  });
  return batchId;
}

/**
 * Takes stock out of one batch. The UPDATE only succeeds if enough stock is there
 * ("quantity >= n" in the WHERE), so two counters can never take the same units.
 */
export async function takeFromBatch(tx: Tx, actor: Actor, args: { batchId: number; quantityBase: number; type: StockMovementType; refId?: number; note?: string }) {
  const updated = await tx.$executeRaw`
    UPDATE "Batch" SET quantity = quantity - ${args.quantityBase}
    WHERE id = ${args.batchId} AND quantity >= ${args.quantityBase}`;
  if (updated !== 1) throw new UserError("Not enough stock in this batch");
  await tx.stockMovement.create({
    data: { batchId: args.batchId, type: args.type, quantityChange: -args.quantityBase, refId: args.refId, note: args.note ?? "", userId: actor.userId },
  });
}

const openingSchema = z.object({
  medicineId: z.number().int(),
  batchNo: z.string().trim().min(1, "Batch number is required"),
  expiry: z.string().trim().min(1, "Expiry is required"),
  quantity: z.number().int().positive("Quantity must be above 0"),
  unitFactor: z.number().int().positive(),
  costPerUnitPaisa: z.number().int().min(0), // cost of one of the chosen unit
});

/** Opening stock for a medicine, for go-live or stock found later (FR-INV-09 also uses this). */
export async function addOpeningStock(db: import("../db").Db, actor: Actor, input: z.input<typeof openingSchema>, tx?: Tx) {
  assertCan(actor, "stock.adjust");
  const data = openingSchema.parse(input);
  const expiry = parseExpiry(data.expiry);
  const run = async (t: Tx) => {
    const batchId = await addToBatch(t, actor, {
      medicineId: data.medicineId,
      batchNo: data.batchNo,
      expiryDate: expiry,
      quantityBase: data.quantity * data.unitFactor,
      unitCostPaisa: data.costPerUnitPaisa / data.unitFactor,
      type: "OPENING",
      note: "Opening stock",
    });
    await audit(t, actor, "OPENING_STOCK", "Batch", batchId, { ...data, expiry });
    return batchId;
  };
  if (tx) return run(tx);
  return db.$transaction(run);
}

const adjustmentSchema = z.object({
  batchId: z.number().int(),
  quantityChange: z.number().int().refine((v) => v !== 0, "Quantity cannot be 0"),
  reason: z.enum(["DAMAGED", "EXPIRED", "LOST", "COUNT_CORRECTION", "OTHER"]),
  note: z.string().trim().max(300).default(""),
});

/**
 * Stock adjustment for damaged, expired or lost items, with a reason (FR-INV-08).
 * Only "count correction" may add stock; the others only remove it.
 */
export async function adjustStock(db: import("../db").Db, actor: Actor, input: z.input<typeof adjustmentSchema>) {
  assertCan(actor, "stock.adjust");
  const data = adjustmentSchema.parse(input);
  if (data.quantityChange > 0 && data.reason !== "COUNT_CORRECTION") throw new UserError("Only a count correction can add stock");
  if (data.reason === "OTHER" && !data.note) throw new UserError("Please write the reason in the note");
  return db.$transaction(async (tx) => {
    const batch = await tx.batch.findUniqueOrThrow({ where: { id: data.batchId }, include: { medicine: { include: { units: true } } } });
    if (data.quantityChange < 0) {
      await takeFromBatch(tx, actor, { batchId: batch.id, quantityBase: -data.quantityChange, type: "ADJUSTMENT", note: `${data.reason}: ${data.note}` });
    } else {
      await tx.batch.update({ where: { id: batch.id }, data: { quantity: { increment: data.quantityChange } } });
      await tx.stockMovement.create({
        data: { batchId: batch.id, type: "ADJUSTMENT", quantityChange: data.quantityChange, note: `${data.reason}: ${data.note}`, userId: actor.userId },
      });
    }
    const adj = await tx.stockAdjustment.create({ data: { ...data, userId: actor.userId } });
    await audit(tx, actor, "STOCK_ADJUSTMENT", "Batch", batch.id, {
      medicine: batch.medicine.brandName,
      batchNo: batch.batchNo,
      change: data.quantityChange,
      changeText: describeQuantity(data.quantityChange, batch.medicine.units),
      reason: data.reason,
      note: data.note,
    });
    return adj;
  });
}

// ─────────────── Alerts and stock reports (FR-INV-05, FR-INV-06, FR-REP-04) ───────────────

export async function stockAlerts(db: DbOrTx) {
  const settings = await getSettings(db);
  const today = todayKey();
  const nearLimit = dateKeyToDate(addDays(today, settings.nearExpiryDays));
  const todayDate = dateKeyToDate(today);

  const lowStock = await db.$queryRaw<{ id: number; brandName: string; strength: string; reorderLevel: number; sellable: number }[]>`
    SELECT m.id, m."brandName", m.strength, m."reorderLevel",
           COALESCE(SUM(b.quantity) FILTER (WHERE b."expiryDate" >= ${todayDate}::date), 0)::int AS sellable
    FROM "Medicine" m LEFT JOIN "Batch" b ON b."medicineId" = m.id
    WHERE m.active = true AND m."reorderLevel" > 0
    GROUP BY m.id
    HAVING COALESCE(SUM(b.quantity) FILTER (WHERE b."expiryDate" >= ${todayDate}::date), 0) <= m."reorderLevel"
    ORDER BY m."brandName"`;

  const batchInclude = { medicine: { include: { units: true } } } as const;
  const nearExpiry = await db.batch.findMany({
    where: { quantity: { gt: 0 }, expiryDate: { gte: todayDate, lte: nearLimit } },
    include: batchInclude,
    orderBy: { expiryDate: "asc" },
  });
  const expired = await db.batch.findMany({
    where: { quantity: { gt: 0 }, expiryDate: { lt: todayDate } },
    include: batchInclude,
    orderBy: { expiryDate: "asc" },
  });
  const mapBatch = (b: (typeof nearExpiry)[number]) => ({
    batchId: b.id,
    medicineId: b.medicineId,
    medicine: `${b.medicine.brandName} ${b.medicine.strength}`.trim(),
    batchNo: b.batchNo,
    expiryDate: dateToKey(b.expiryDate),
    quantity: b.quantity,
    quantityText: describeQuantity(b.quantity, b.medicine.units),
    valuePaisa: Math.round(b.quantity * decimalToNumber(b.unitCostPaisa)),
  });
  return {
    nearExpiryDays: settings.nearExpiryDays,
    lowStock,
    nearExpiry: nearExpiry.map(mapBatch),
    expired: expired.map(mapBatch),
  };
}

/** Current stock and its value at cost, per medicine (FR-REP-04). */
export async function stockValuation(db: DbOrTx, q?: string) {
  const today = todayKey();
  const meds = await db.medicine.findMany({
    where: { active: true, ...(q ? { OR: [{ brandName: { contains: q, mode: "insensitive" } }, { genericName: { contains: q, mode: "insensitive" } }] } : {}) },
    include: { units: true, batches: { where: { quantity: { gt: 0 } } } },
    orderBy: { brandName: "asc" },
  });
  const settings = await getSettings(db);
  return meds.map((m) => {
    const qty = m.batches.reduce((s, b) => s + b.quantity, 0);
    const value = m.batches.reduce((s, b) => s + b.quantity * decimalToNumber(b.unitCostPaisa), 0);
    const expiredQty = m.batches.filter((b) => isExpired(dateToKey(b.expiryDate), today)).reduce((s, b) => s + b.quantity, 0);
    return {
      id: m.id,
      medicine: `${m.brandName} ${m.strength}`.trim(),
      genericName: m.genericName,
      category: m.category,
      quantity: qty,
      quantityText: describeQuantity(qty, m.units),
      expiredQuantity: expiredQty,
      valuePaisa: Math.round(value),
      reorderLevel: m.reorderLevel,
      low: qty - expiredQty <= m.reorderLevel && m.reorderLevel > 0,
      nearExpiry: m.batches.some((b) => isNearExpiry(dateToKey(b.expiryDate), today, settings.nearExpiryDays)),
    };
  });
}

/**
 * Reorder list from low-stock medicines (FR-PUR-06). Suggests enough to reach twice the
 * reorder level, in the biggest pack, and shows the supplier it was last bought from.
 */
export async function reorderSuggestions(db: DbOrTx) {
  const alerts = await stockAlerts(db);
  const ids = alerts.lowStock.map((l) => l.id);
  if (!ids.length) return [];
  const meds = await db.medicine.findMany({ where: { id: { in: ids } }, include: { units: true } });
  const lastPurchases = await db.purchaseLine.findMany({
    where: { medicineId: { in: ids } },
    orderBy: { id: "desc" },
    include: { purchase: { include: { supplier: true } } },
    distinct: ["medicineId"],
  });
  return alerts.lowStock.map((l) => {
    const m = meds.find((x) => x.id === l.id)!;
    const units = sortUnits(m.units);
    const pack = units[units.length - 1];
    const need = Math.max(l.reorderLevel * 2 - l.sellable, l.reorderLevel);
    const packs = Math.max(1, Math.ceil(need / pack.factor));
    const last = lastPurchases.find((p) => p.medicineId === l.id);
    return {
      medicineId: l.id,
      medicine: `${l.brandName} ${l.strength}`.trim(),
      inStockText: describeQuantity(l.sellable, units),
      reorderLevelText: describeQuantity(l.reorderLevel, units),
      suggestText: `${packs} ${pack.name}`,
      lastSupplier: last?.purchase.supplier.name ?? "",
      lastCostPaisa: last?.unitCostPaisa ?? pack.purchasePricePaisa ?? null,
      lastCostUnit: last?.unitName ?? pack.name,
    };
  });
}
