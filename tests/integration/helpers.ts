import { createPrismaClient, type Db } from "@/server/db";
import { hashPassword } from "@/server/services/auth";
import type { Actor } from "@/server/services/common";
import { saveMedicine } from "@/server/services/medicines";
import { addOpeningStock } from "@/server/services/stock";

export const hasTestDb = !!process.env.TEST_DATABASE_URL;

let client: Db | null = null;
export function testDb(): Db {
  client ??= createPrismaClient(process.env.TEST_DATABASE_URL);
  return client;
}

const TABLES = [
  "AuditLog", "BackupRecord", "HeldBill", "SalesReturnLine", "SalesReturn", "SaleLineBatch", "SaleLine", "Sale",
  "Payment", "CustomerLedgerEntry", "Customer", "SupplierLedgerEntry", "PurchaseReturnLine", "PurchaseReturn",
  "PurchaseLine", "Purchase", "Supplier", "StockAdjustment", "StockMovement", "Batch", "MedicineUnit", "Medicine",
  "Session", "Counter", "User", "Settings", "DocumentSequence",
];

/** Empties every table and puts back the starting rows, so each test starts clean. */
export async function resetDb() {
  const db = testDb();
  await db.$executeRawUnsafe(`TRUNCATE ${TABLES.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`);
  await db.$executeRawUnsafe(`INSERT INTO "DocumentSequence" ("name","nextValue") VALUES ('BILL',1),('SALES_RETURN',1),('PURCHASE_RETURN',1),('PAYMENT',1)`);
  await db.$executeRawUnsafe(`INSERT INTO "Settings" ("id","updatedAt") VALUES (1, NOW())`);
}

export interface World {
  db: Db;
  admin: Actor;
  pharmacist: Actor;
  counter1: Actor; // cashier at counter 1
  counter2: Actor; // cashier at counter 2
  panadolId: number;
}

/** Two counters, three users and one medicine (Panadol: Tablet/Strip of 10/Box of 100). */
export async function seedWorld(): Promise<World> {
  const db = testDb();
  await resetDb();
  const pw = await hashPassword("password123");
  const [a, p, c] = await Promise.all([
    db.user.create({ data: { username: "admin", fullName: "Admin", role: "ADMIN", passwordHash: pw } }),
    db.user.create({ data: { username: "pharm", fullName: "Pharmacist", role: "PHARMACIST", passwordHash: pw } }),
    db.user.create({ data: { username: "cash", fullName: "Cashier", role: "CASHIER", passwordHash: pw } }),
  ]);
  const c1 = await db.counter.create({ data: { name: "Counter 1" } });
  const c2 = await db.counter.create({ data: { name: "Counter 2" } });
  const admin: Actor = { userId: a.id, role: "ADMIN", counterId: c1.id };
  const pharmacist: Actor = { userId: p.id, role: "PHARMACIST", counterId: c1.id };
  const med = await saveMedicine(db, admin, null, {
    brandName: "Panadol",
    genericName: "Paracetamol",
    strength: "500mg",
    form: "Tablet",
    allowLooseSale: true,
    reorderLevel: 50,
    units: [
      { name: "Tablet", factor: 1, salePricePaisa: null },
      { name: "Strip", factor: 10, salePricePaisa: 3000 },
      { name: "Box", factor: 100, salePricePaisa: 30000 },
    ],
  });
  return {
    db,
    admin,
    pharmacist,
    counter1: { userId: c.id, role: "CASHIER", counterId: c1.id },
    counter2: { userId: c.id, role: "CASHIER", counterId: c2.id },
    panadolId: med.id,
  };
}

export async function addStock(w: World, medicineId: number, batchNo: string, expiry: string, tablets: number, costPerTabletPaisa = 200) {
  return addOpeningStock(w.db, w.admin, { medicineId, batchNo, expiry, quantity: tablets, unitFactor: 1, costPerUnitPaisa: costPerTabletPaisa });
}

export async function stockOf(w: World, medicineId: number) {
  const rows = await w.db.batch.findMany({ where: { medicineId }, orderBy: { id: "asc" } });
  return Object.fromEntries(rows.map((b) => [b.batchNo, b.quantity]));
}

let n = 0;
export const rid = () => `test-${Date.now()}-${++n}-${Math.random().toString(36).slice(2)}`;
