import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { UserError } from "../errors";
import { assertCan, audit, decimalToNumber, getSettings, type Actor, type DbOrTx } from "./common";
import { can } from "@/lib/permissions";
import { describeQuantity, sellableUnits, sortUnits, unitPrice, validateUnits, type LooseRounding } from "@/lib/domain/units";
import { dateToKey, isExpired, isNearExpiry, todayKey } from "@/lib/domain/dates";
import { fefoOrder } from "@/lib/domain/fefo";

const unitSchema = z.object({
  name: z.string().trim().min(1, "Unit name is required").max(20),
  factor: z.coerce.number().int().min(1),
  salePricePaisa: z.number().int().min(0).nullable(),
  purchasePricePaisa: z.number().int().min(0).nullable().optional(),
  barcode: z.string().trim().max(64).nullable().optional(),
});

export const medicineSchema = z.object({
  brandName: z.string().trim().min(1, "Brand name is required").max(120),
  genericName: z.string().trim().max(200).default(""),
  strength: z.string().trim().max(60).default(""),
  form: z.string().trim().max(40).default(""),
  manufacturer: z.string().trim().max(120).default(""),
  category: z.string().trim().max(60).default(""),
  barcode: z.string().trim().max(64).nullable().optional(),
  allowLooseSale: z.boolean().default(true),
  reorderLevel: z.coerce.number().int().min(0).default(0),
  units: z.array(unitSchema).min(1),
});
export type MedicineInput = z.input<typeof medicineSchema>;

function priceSignature(units: { name: string; factor: number; salePricePaisa: number | null }[]) {
  return JSON.stringify(sortUnits(units).map((u) => [u.factor, u.name, u.salePricePaisa]));
}

export async function saveMedicine(db: DbOrTx, actor: Actor, id: number | null, input: MedicineInput) {
  assertCan(actor, "medicines.edit");
  const data = medicineSchema.parse(input);
  const units = sortUnits(data.units);
  const problems = validateUnits(units);
  if (problems.length) throw new UserError(problems.join(". "));
  // Smallest unit's name becomes the medicine's base unit (what stock is counted in)
  const baseUnitName = units[0].name;
  const barcode = data.barcode || null;
  const unitBarcodes = units.map((u) => u.barcode).filter(Boolean) as string[];
  for (const code of [barcode, ...unitBarcodes].filter(Boolean) as string[]) {
    const clash = await db.medicine.findFirst({ where: { barcode: code, NOT: id ? { id } : undefined } });
    const unitClash = await db.medicineUnit.findFirst({ where: { barcode: code, NOT: id ? { medicineId: id } : undefined } });
    if (clash || unitClash) throw new UserError(`Barcode ${code} is already used by another medicine`);
  }

  const fields = {
    brandName: data.brandName,
    genericName: data.genericName,
    strength: data.strength,
    form: data.form,
    manufacturer: data.manufacturer,
    category: data.category,
    barcode,
    allowLooseSale: data.allowLooseSale,
    reorderLevel: data.reorderLevel,
    baseUnitName,
  };
  const unitRows = units.map((u) => ({
    name: u.name,
    factor: u.factor,
    salePricePaisa: u.salePricePaisa,
    purchasePricePaisa: u.purchasePricePaisa ?? null,
    barcode: u.barcode || null,
  }));

  if (id == null) {
    const med = await db.medicine.create({ data: { ...fields, units: { create: unitRows } } });
    await audit(db, actor, "MEDICINE_CREATED", "Medicine", med.id, { brandName: med.brandName });
    return med;
  }

  const before = await db.medicine.findUniqueOrThrow({ where: { id }, include: { units: true } });
  const priceChanged = priceSignature(before.units) !== priceSignature(unitRows);
  if (priceChanged && !can(actor.role, "prices.edit")) throw new UserError("Only Admin can change prices");
  const stock = await db.batch.aggregate({ where: { medicineId: id }, _sum: { quantity: true } });
  if ((stock._sum.quantity ?? 0) > 0 && before.baseUnitName !== baseUnitName) {
    // Changing the smallest unit would change the meaning of the stock numbers.
    const oldBase = sortUnits(before.units)[0];
    if (!oldBase || oldBase.factor !== 1) throw new UserError("Cannot change the smallest unit while stock exists");
  }
  const factorsBefore = new Set(before.units.map((u) => u.factor));
  if ((stock._sum.quantity ?? 0) > 0 && !factorsBefore.has(1)) throw new UserError("Cannot change pack sizes while stock exists");

  const med = await db.medicine.update({
    where: { id },
    data: { ...fields, units: { deleteMany: {}, create: unitRows } },
  });
  if (priceChanged) {
    await audit(db, actor, "PRICE_CHANGE", "Medicine", id, {
      brandName: med.brandName,
      before: sortUnits(before.units).map((u) => ({ unit: u.name, price: u.salePricePaisa })),
      after: unitRows.map((u) => ({ unit: u.name, price: u.salePricePaisa })),
    });
  }
  await audit(db, actor, "MEDICINE_UPDATED", "Medicine", id, { brandName: med.brandName });
  return med;
}

export async function setMedicineActive(db: DbOrTx, actor: Actor, id: number, active: boolean) {
  assertCan(actor, "medicines.edit");
  await db.medicine.update({ where: { id }, data: { active } });
  await audit(db, actor, active ? "MEDICINE_REACTIVATED" : "MEDICINE_DEACTIVATED", "Medicine", id);
}

// ─────────────── Search and POS lookup ───────────────

export interface PosUnit {
  name: string;
  factor: number;
  pricePaisa: number;
}

export interface PosMedicine {
  id: number;
  brandName: string;
  genericName: string;
  strength: string;
  form: string;
  manufacturer: string;
  baseUnitName: string;
  allowLooseSale: boolean;
  units: PosUnit[]; // sellable units, smallest first, with prices
  allUnits: { name: string; factor: number }[];
  sellableBase: number; // non-expired stock in smallest units
  stockText: string;
  nearestExpiry: string | null;
  matchedUnit: string | null; // set when a unit-level barcode was scanned
}

type MedicineWithRelations = Prisma.MedicineGetPayload<{ include: { units: true; batches: true } }>;

export function toPosMedicine(m: MedicineWithRelations, rounding: LooseRounding, today: string, matchedUnit: string | null = null): PosMedicine {
  const units = sortUnits(m.units);
  const defs = units.map((u) => ({ name: u.name, factor: u.factor, salePricePaisa: u.salePricePaisa }));
  const sellable = sellableUnits(defs, m.allowLooseSale)
    .map((u) => {
      try {
        return { name: u.name, factor: u.factor, pricePaisa: unitPrice(defs, u, rounding) };
      } catch {
        return null;
      }
    })
    .filter((u): u is PosUnit => u !== null);
  const usable = fefoOrder(m.batches.map((b) => ({ ...b, expiryDate: dateToKey(b.expiryDate) }))).filter(
    (b) => b.quantity > 0 && !isExpired(b.expiryDate, today),
  );
  const sellableBase = usable.reduce((s, b) => s + b.quantity, 0);
  return {
    id: m.id,
    brandName: m.brandName,
    genericName: m.genericName,
    strength: m.strength,
    form: m.form,
    manufacturer: m.manufacturer,
    baseUnitName: m.baseUnitName,
    allowLooseSale: m.allowLooseSale,
    units: sellable,
    allUnits: units.map((u) => ({ name: u.name, factor: u.factor })),
    sellableBase,
    stockText: describeQuantity(sellableBase, units),
    nearestExpiry: usable[0]?.expiryDate ?? null,
    matchedUnit,
  };
}

/**
 * Search as you type by brand name, generic name or barcode (FR-INV-02, FR-POS-01).
 * An exact barcode match (medicine or pack barcode) comes back alone, so a scan adds the item at once.
 */
export async function searchMedicines(db: DbOrTx, query: string, limit = 15): Promise<PosMedicine[]> {
  const q = query.trim();
  if (!q) return [];
  const settings = await getSettings(db);
  const today = todayKey();
  const include = { units: true, batches: { where: { quantity: { gt: 0 } } } } as const;

  const byBarcode = await db.medicine.findFirst({ where: { barcode: q, active: true }, include });
  if (byBarcode) return [toPosMedicine(byBarcode, settings.looseRounding, today)];
  const unitByBarcode = await db.medicineUnit.findFirst({ where: { barcode: q }, include: { medicine: { include } } });
  if (unitByBarcode && unitByBarcode.medicine.active) {
    return [toPosMedicine(unitByBarcode.medicine, settings.looseRounding, today, unitByBarcode.name)];
  }

  // Names starting with the text come first, then names containing it anywhere.
  const ids = await db.$queryRaw<{ id: number }[]>`
    SELECT id FROM "Medicine"
    WHERE active = true AND ("brandName" ILIKE ${"%" + q + "%"} OR "genericName" ILIKE ${"%" + q + "%"})
    ORDER BY ("brandName" ILIKE ${q + "%"}) DESC, ("genericName" ILIKE ${q + "%"}) DESC, "brandName" ASC
    LIMIT ${limit}`;
  if (ids.length === 0) return [];
  const meds = await db.medicine.findMany({ where: { id: { in: ids.map((r) => r.id) } }, include });
  const order = new Map(ids.map((r, i) => [r.id, i]));
  return meds.sort((a, b) => order.get(a.id)! - order.get(b.id)!).map((m) => toPosMedicine(m, settings.looseRounding, today));
}

export async function listMedicines(db: DbOrTx, opts: { q?: string; page?: number; pageSize?: number; includeInactive?: boolean }) {
  const pageSize = opts.pageSize ?? 50;
  const page = Math.max(1, opts.page ?? 1);
  const q = opts.q?.trim();
  const where: Prisma.MedicineWhereInput = {
    ...(opts.includeInactive ? {} : { active: true }),
    ...(q
      ? {
          OR: [
            { brandName: { contains: q, mode: "insensitive" } },
            { genericName: { contains: q, mode: "insensitive" } },
            { manufacturer: { contains: q, mode: "insensitive" } },
            { barcode: q },
          ],
        }
      : {}),
  };
  const [total, rows] = await Promise.all([
    db.medicine.count({ where }),
    db.medicine.findMany({
      where,
      include: { units: true, batches: { where: { quantity: { gt: 0 } } } },
      orderBy: { brandName: "asc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);
  const settings = await getSettings(db);
  const today = todayKey();
  return {
    total,
    page,
    pageSize,
    rows: rows.map((m) => {
      const totalBase = m.batches.reduce((s, b) => s + b.quantity, 0);
      const pos = toPosMedicine(m, settings.looseRounding, today);
      return {
        ...pos,
        category: m.category,
        active: m.active,
        reorderLevel: m.reorderLevel,
        totalBase,
        totalText: describeQuantity(totalBase, m.units),
        lowStock: pos.sellableBase <= m.reorderLevel,
        nearExpiry: m.batches.some((b) => isNearExpiry(dateToKey(b.expiryDate), today, settings.nearExpiryDays)),
        expiredStock: m.batches.some((b) => isExpired(dateToKey(b.expiryDate), today)),
      };
    }),
  };
}

export async function getMedicineDetail(db: DbOrTx, id: number) {
  const m = await db.medicine.findUnique({
    where: { id },
    include: { units: true, batches: { orderBy: [{ expiryDate: "asc" }, { id: "asc" }] } },
  });
  if (!m) return null;
  const settings = await getSettings(db);
  const today = todayKey();
  return {
    medicine: m,
    units: sortUnits(m.units),
    batches: m.batches.map((b) => {
      const expiry = dateToKey(b.expiryDate);
      return {
        id: b.id,
        batchNo: b.batchNo,
        expiryDate: expiry,
        quantity: b.quantity,
        quantityText: describeQuantity(b.quantity, m.units),
        unitCostPaisa: decimalToNumber(b.unitCostPaisa),
        expired: isExpired(expiry, today),
        nearExpiry: isNearExpiry(expiry, today, settings.nearExpiryDays),
      };
    }),
    pos: toPosMedicine(m, settings.looseRounding, today),
  };
}
