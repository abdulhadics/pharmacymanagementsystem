/**
 * First-time setup: creates the Admin account and the two counters.
 *   npm run db:seed            -> Admin + Counter 1 + Counter 2
 *   npm run db:seed -- --demo  -> also sample users, medicines, stock, a supplier and a customer
 *
 * The Admin password comes from SEED_ADMIN_PASSWORD, or defaults to "ChangeMe@123".
 * Change it on first sign-in (Password link at the bottom of the menu).
 */
import "dotenv/config";
import { createPrismaClient } from "../src/server/db";
import { hashPassword } from "../src/server/services/auth";
import { saveMedicine } from "../src/server/services/medicines";
import { addOpeningStock } from "../src/server/services/stock";
import { saveCustomer } from "../src/server/services/customers";
import { saveSupplier } from "../src/server/services/purchases";
import type { Actor } from "../src/server/services/common";
import { addDays, todayKey } from "../src/lib/domain/dates";

const db = createPrismaClient();

async function main() {
  const demo = process.argv.includes("--demo");
  await db.settings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
  for (const name of ["BILL", "SALES_RETURN", "PURCHASE_RETURN", "PAYMENT"]) {
    await db.documentSequence.upsert({ where: { name }, update: {}, create: { name } });
  }
  for (const name of ["Counter 1", "Counter 2"]) {
    await db.counter.upsert({ where: { name }, update: {}, create: { name } });
  }
  let admin = await db.user.findFirst({ where: { role: "ADMIN" } });
  if (!admin) {
    const password = process.env.SEED_ADMIN_PASSWORD || "ChangeMe@123";
    admin = await db.user.create({ data: { username: "admin", fullName: "Administrator", role: "ADMIN", passwordHash: await hashPassword(password) } });
    console.log(`Created user "admin" with password "${password}". Change it after signing in.`);
  } else {
    console.log("An Admin account already exists; left unchanged.");
  }
  if (!demo) return;

  const actor: Actor = { userId: admin.id, role: "ADMIN", counterId: null };
  for (const [username, fullName, role] of [
    ["pharmacist", "Demo Pharmacist", "PHARMACIST"],
    ["cashier", "Demo Cashier", "CASHIER"],
  ] as const) {
    if (!(await db.user.findUnique({ where: { username } }))) {
      await db.user.create({ data: { username, fullName, role, passwordHash: await hashPassword("Demo@1234") } });
    }
  }
  await db.settings.update({ where: { id: 1 }, data: { pharmacyName: "Demo Pharmacy", address: "Main Bazaar, Wah Cantt", phone: "051-0000000", licenceNo: "DL-0000" } });

  const today = todayKey();
  const meds = [
    { brandName: "Panadol", genericName: "Paracetamol", strength: "500mg", form: "Tablet", manufacturer: "GSK", category: "Analgesic", barcode: "8961101000011", reorderLevel: 100, strip: 10, box: 200, stripPrice: 3500, boxPrice: 70000, cost: 280 },
    { brandName: "Brufen", genericName: "Ibuprofen", strength: "400mg", form: "Tablet", manufacturer: "Abbott", category: "Analgesic", barcode: "8961101000028", reorderLevel: 60, strip: 10, box: 300, stripPrice: 6800, boxPrice: 204000, cost: 520 },
    { brandName: "Augmentin", genericName: "Amoxicillin + Clavulanic acid", strength: "625mg", form: "Tablet", manufacturer: "GSK", category: "Antibiotic", barcode: "8961101000035", reorderLevel: 12, strip: 6, box: 12, stripPrice: 62000, boxPrice: 124000, cost: 8500, noLoose: true },
    { brandName: "Risek", genericName: "Omeprazole", strength: "20mg", form: "Capsule", manufacturer: "Getz", category: "Antacid", barcode: "8961101000042", reorderLevel: 28, strip: 14, box: 28, stripPrice: 39000, boxPrice: 78000, cost: 2200, base: "Capsule" },
    { brandName: "Calpol Syrup", genericName: "Paracetamol", strength: "120mg/5ml", form: "Syrup", manufacturer: "GSK", category: "Analgesic", barcode: "8961101000059", reorderLevel: 10, base: "Bottle", basePrice: 16500, cost: 13000 },
  ];
  for (const m of meds) {
    if (await db.medicine.findFirst({ where: { brandName: m.brandName, strength: m.strength } })) continue;
    const units = m.strip
      ? [
          { name: m.base ?? "Tablet", factor: 1, salePricePaisa: null },
          { name: "Strip", factor: m.strip, salePricePaisa: m.stripPrice! },
          { name: "Box", factor: m.box!, salePricePaisa: m.boxPrice! },
        ]
      : [{ name: m.base!, factor: 1, salePricePaisa: m.basePrice! }];
    const med = await saveMedicine(db, actor, null, {
      brandName: m.brandName, genericName: m.genericName, strength: m.strength, form: m.form, manufacturer: m.manufacturer,
      category: m.category, barcode: m.barcode, reorderLevel: m.reorderLevel, allowLooseSale: !m.noLoose, units,
    });
    await addOpeningStock(db, actor, { medicineId: med.id, batchNo: `${m.brandName.slice(0, 2).toUpperCase()}-A1`, expiry: addDays(today, 45), quantity: (m.strip ?? 1) * 3, unitFactor: 1, costPerUnitPaisa: m.cost });
    await addOpeningStock(db, actor, { medicineId: med.id, batchNo: `${m.brandName.slice(0, 2).toUpperCase()}-B2`, expiry: addDays(today, 540), quantity: (m.box ?? 20) * 2, unitFactor: 1, costPerUnitPaisa: m.cost });
  }
  if (!(await db.supplier.findFirst())) await saveSupplier(db, actor, null, { name: "Muller & Phipps", contactPerson: "Imran", phone: "0300-0000000", openingBalancePaisa: 2500000 });
  if (!(await db.customer.findFirst())) await saveCustomer(db, actor, null, { name: "Ahmed Khan", phone: "0301-1111111", creditLimitPaisa: 1000000, openingBalancePaisa: 150000 });
  console.log("Demo data added. Users: admin / pharmacist / cashier (demo password Demo@1234 for the last two).");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
