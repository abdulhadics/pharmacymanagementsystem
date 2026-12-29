import { z } from "zod";
import type { Db } from "../db";
import { UserError } from "../errors";
import { assertCan, audit, decimalToNumber, nextDocumentNumber, type Actor, type DbOrTx } from "./common";
import { addToBatch, takeFromBatch } from "./stock";
import { dateKeyToDate, dateToKey, parseExpiry, todayKey } from "@/lib/domain/dates";
import { buildStatement, reversalFor } from "@/lib/domain/ledger";
import { describeQuantity, sortUnits } from "@/lib/domain/units";

// ─────────────── Suppliers (FR-PUR-01, FR-PUR-05) ───────────────

const supplierSchema = z.object({
  name: z.string().trim().min(1, "Supplier name is required").max(120),
  contactPerson: z.string().trim().max(120).default(""),
  phone: z.string().trim().max(40).default(""),
  address: z.string().trim().max(300).default(""),
  active: z.boolean().default(true),
});

export async function saveSupplier(db: Db, actor: Actor, id: number | null, input: z.input<typeof supplierSchema> & { openingBalancePaisa?: number }) {
  assertCan(actor, "suppliers.edit");
  const data = supplierSchema.parse(input);
  const clash = await db.supplier.findFirst({ where: { name: { equals: data.name, mode: "insensitive" }, NOT: id ? { id } : undefined } });
  if (clash) throw new UserError("A supplier with this name already exists");
  return db.$transaction(async (tx) => {
    const supplier = id ? await tx.supplier.update({ where: { id }, data }) : await tx.supplier.create({ data });
    if (!id && input.openingBalancePaisa) {
      await tx.supplierLedgerEntry.create({
        data: { supplierId: supplier.id, type: "OPENING_BALANCE", amountPaisa: input.openingBalancePaisa, note: "Opening balance", userId: actor.userId },
      });
    }
    await audit(tx, actor, id ? "SUPPLIER_UPDATED" : "SUPPLIER_CREATED", "Supplier", supplier.id, data);
    return supplier;
  });
}

export async function supplierBalances(db: DbOrTx) {
  const suppliers = await db.supplier.findMany({ orderBy: { name: "asc" } });
  const sums = await db.supplierLedgerEntry.groupBy({ by: ["supplierId"], _sum: { amountPaisa: true } });
  return suppliers.map((s) => ({ ...s, balancePaisa: sums.find((x) => x.supplierId === s.id)?._sum.amountPaisa ?? 0 }));
}

export async function supplierStatement(db: DbOrTx, supplierId: number) {
  const supplier = await db.supplier.findUnique({ where: { id: supplierId } });
  if (!supplier) return null;
  const entries = await db.supplierLedgerEntry.findMany({ where: { supplierId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const rows = buildStatement(entries);
  return { supplier, rows, balancePaisa: rows.at(-1)?.balancePaisa ?? 0 };
}

export async function paySupplier(db: Db, actor: Actor, input: { supplierId: number; amountPaisa: number; method: "CASH" | "CARD" | "BANK"; note?: string }) {
  assertCan(actor, "suppliers.pay");
  if (!Number.isInteger(input.amountPaisa) || input.amountPaisa <= 0) throw new UserError("Amount must be above 0");
  return db.$transaction(async (tx) => {
    const receiptNo = await nextDocumentNumber(tx, "PAYMENT");
    const payment = await tx.payment.create({
      data: { receiptNo, partyType: "SUPPLIER", supplierId: input.supplierId, amountPaisa: input.amountPaisa, method: input.method, note: input.note ?? "", counterId: actor.counterId, userId: actor.userId },
    });
    await tx.supplierLedgerEntry.create({
      data: { supplierId: input.supplierId, type: "PAYMENT", amountPaisa: -input.amountPaisa, refId: payment.id, note: `Payment ${receiptNo}${input.note ? ` – ${input.note}` : ""}`, userId: actor.userId },
    });
    await audit(tx, actor, "SUPPLIER_PAYMENT", "Supplier", input.supplierId, { receiptNo, amountPaisa: input.amountPaisa });
    return payment;
  });
}

export async function reverseSupplierEntry(db: Db, actor: Actor, entryId: number, reason: string) {
  assertCan(actor, "suppliers.pay");
  if (!reason.trim()) throw new UserError("Write why this entry is being reversed");
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "SupplierLedgerEntry" WHERE id = ${entryId} FOR UPDATE`;
    const entry = await tx.supplierLedgerEntry.findUniqueOrThrow({ where: { id: entryId }, include: { reversedBy: true } });
    if (entry.type === "PURCHASE" || entry.type === "PURCHASE_RETURN") {
      throw new UserError("Purchases and purchase returns change stock, so correct them with a purchase return instead");
    }
    const amount = reversalFor(entry, !!entry.reversedBy);
    const rev = await tx.supplierLedgerEntry.create({
      data: { supplierId: entry.supplierId, type: "REVERSAL", amountPaisa: amount, reversesId: entry.id, note: `Reversal: ${reason.trim()}`, userId: actor.userId },
    });
    await audit(tx, actor, "SUPPLIER_ENTRY_REVERSED", "SupplierLedgerEntry", entry.id, { reason, amount });
    return rev;
  });
}

// ─────────────── Purchases (FR-PUR-02, FR-PUR-03) ───────────────

export const purchaseSchema = z.object({
  supplierId: z.number().int(),
  invoiceNo: z.string().trim().min(1, "Invoice number is required").max(60),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().trim().max(300).default(""),
  lines: z
    .array(
      z.object({
        medicineId: z.number().int(),
        unitName: z.string().min(1),
        batchNo: z.string().trim().min(1, "Batch number is required"),
        expiry: z.string().trim().min(1, "Expiry is required"),
        quantity: z.number().int().positive("Quantity must be above 0"),
        bonusQuantity: z.number().int().min(0).default(0),
        unitCostPaisa: z.number().int().min(0), // cost of one pack of unitName
      }),
    )
    .min(1, "Add at least one item"),
});
export type PurchaseInput = z.input<typeof purchaseSchema>;

/**
 * Receiving a purchase adds stock to the matching batches and adds the invoice to the
 * supplier's balance, all in one transaction. Bonus (free) packs add stock at zero cost, so
 * the cost per tablet comes out lower, which keeps the profit report honest.
 */
export async function createPurchase(db: Db, actor: Actor, raw: PurchaseInput) {
  assertCan(actor, "purchases.manage");
  const input = purchaseSchema.parse(raw);
  const dup = await db.purchase.findUnique({ where: { supplierId_invoiceNo: { supplierId: input.supplierId, invoiceNo: input.invoiceNo } } });
  if (dup) throw new UserError(`Invoice ${input.invoiceNo} from this supplier was already entered`);
  const today = todayKey();

  return db.$transaction(
    async (tx) => {
      const meds = await tx.medicine.findMany({ where: { id: { in: input.lines.map((l) => l.medicineId) } }, include: { units: true } });
      const prepared = input.lines.map((l, i) => {
        const m = meds.find((x) => x.id === l.medicineId);
        if (!m) throw new UserError(`Line ${i + 1}: medicine not found`);
        const unit = m.units.find((u) => u.name === l.unitName);
        if (!unit) throw new UserError(`Line ${i + 1}: ${m.brandName} has no unit ${l.unitName}`);
        let expiry: string;
        try {
          expiry = parseExpiry(l.expiry);
        } catch (e) {
          throw new UserError(`Line ${i + 1}: ${(e as Error).message}`);
        }
        if (expiry < today) throw new UserError(`Line ${i + 1}: ${m.brandName} batch ${l.batchNo} is already expired`);
        const totalBase = (l.quantity + l.bonusQuantity) * unit.factor;
        const lineTotal = l.quantity * l.unitCostPaisa;
        return { l, m, unit, expiry, totalBase, lineTotal, unitCostBase: totalBase > 0 ? lineTotal / totalBase : 0 };
      });
      const total = prepared.reduce((s, p) => s + p.lineTotal, 0);
      const purchase = await tx.purchase.create({
        data: { supplierId: input.supplierId, invoiceNo: input.invoiceNo, invoiceDate: dateKeyToDate(input.invoiceDate), totalPaisa: total, note: input.note, userId: actor.userId },
      });
      for (const p of prepared) {
        const batchId = await addToBatch(tx, actor, {
          medicineId: p.m.id,
          batchNo: p.l.batchNo,
          expiryDate: p.expiry,
          quantityBase: p.totalBase,
          unitCostPaisa: p.unitCostBase,
          type: "PURCHASE",
          refId: purchase.id,
          note: `Invoice ${input.invoiceNo}`,
        });
        await tx.purchaseLine.create({
          data: {
            purchaseId: purchase.id,
            medicineId: p.m.id,
            batchId,
            unitName: p.unit.name,
            unitFactor: p.unit.factor,
            quantity: p.l.quantity,
            bonusQuantity: p.l.bonusQuantity,
            unitCostPaisa: p.l.unitCostPaisa,
            lineTotalPaisa: p.lineTotal,
          },
        });
        // Remember the latest cost to pre-fill the next purchase of this pack.
        await tx.medicineUnit.update({ where: { id: p.unit.id }, data: { purchasePricePaisa: p.l.unitCostPaisa } });
      }
      await tx.supplierLedgerEntry.create({
        data: { supplierId: input.supplierId, type: "PURCHASE", amountPaisa: total, refId: purchase.id, note: `Invoice ${input.invoiceNo}`, userId: actor.userId },
      });
      await audit(tx, actor, "PURCHASE_RECEIVED", "Purchase", purchase.id, { invoiceNo: input.invoiceNo, totalPaisa: total, lines: input.lines.length });
      return purchase;
    },
    { timeout: 30_000 },
  );
}

export async function getPurchase(db: DbOrTx, id: number) {
  const p = await db.purchase.findUnique({
    where: { id },
    include: {
      supplier: true,
      lines: { include: { medicine: { include: { units: true } } }, orderBy: { id: "asc" } },
      returns: { include: { lines: true } },
    },
  });
  if (!p) return null;
  const batches = await db.batch.findMany({ where: { id: { in: p.lines.map((l) => l.batchId) } } });
  return {
    purchase: p,
    lines: p.lines.map((l) => {
      const b = batches.find((x) => x.id === l.batchId)!;
      return {
        ...l,
        medicineName: `${l.medicine.brandName} ${l.medicine.strength}`.trim(),
        batchNo: b.batchNo,
        expiryDate: dateToKey(b.expiryDate),
        batchQuantity: b.quantity,
        batchQuantityText: describeQuantity(b.quantity, l.medicine.units),
        baseUnitName: l.medicine.baseUnitName,
        units: sortUnits(l.medicine.units).map((u) => ({ name: u.name, factor: u.factor })),
        unitCostBasePaisa: decimalToNumber(b.unitCostPaisa),
      };
    }),
  };
}

// ─────────────── Purchase returns (FR-PUR-04) ───────────────

export const purchaseReturnSchema = z.object({
  supplierId: z.number().int(),
  purchaseId: z.number().int().nullable().optional(),
  note: z.string().trim().max(300).default(""),
  lines: z
    .array(z.object({ batchId: z.number().int(), quantityBase: z.number().int().positive(), amountPaisa: z.number().int().min(0) }))
    .min(1, "Choose at least one item"),
});

/** Sends stock back to a supplier: reduces the batches and the supplier balance. */
export async function createPurchaseReturn(db: Db, actor: Actor, raw: z.input<typeof purchaseReturnSchema>) {
  assertCan(actor, "purchases.manage");
  const input = purchaseReturnSchema.parse(raw);
  return db.$transaction(async (tx) => {
    const returnNo = await nextDocumentNumber(tx, "PURCHASE_RETURN");
    const total = input.lines.reduce((s, l) => s + l.amountPaisa, 0);
    const pr = await tx.purchaseReturn.create({
      data: { returnNo, supplierId: input.supplierId, purchaseId: input.purchaseId ?? null, totalPaisa: total, note: input.note, userId: actor.userId, lines: { create: input.lines } },
    });
    for (const l of input.lines) {
      try {
        await takeFromBatch(tx, actor, { batchId: l.batchId, quantityBase: l.quantityBase, type: "PURCHASE_RETURN", refId: pr.id, note: returnNo });
      } catch {
        const b = await tx.batch.findUnique({ where: { id: l.batchId }, include: { medicine: true } });
        throw new UserError(`${b?.medicine.brandName ?? "Item"} batch ${b?.batchNo ?? ""}: only ${b?.quantity ?? 0} ${b?.medicine.baseUnitName ?? "units"} in stock`);
      }
    }
    await tx.supplierLedgerEntry.create({
      data: { supplierId: input.supplierId, type: "PURCHASE_RETURN", amountPaisa: -total, refId: pr.id, note: `Return ${returnNo}`, userId: actor.userId },
    });
    await audit(tx, actor, "PURCHASE_RETURN", "PurchaseReturn", pr.id, { returnNo, totalPaisa: total, lines: input.lines });
    return pr;
  });
}
