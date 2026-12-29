import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { addStock, hasTestDb, rid, seedWorld, stockOf, type World } from "./helpers";
import { createBackup, decryptFile, restoreBackup, backupFilePath } from "@/server/services/backup";
import { checkSession, login } from "@/server/services/auth";
import { createUser, updateUser } from "@/server/services/admin";
import { previewImport, runImport } from "@/server/services/import";
import { createSale } from "@/server/services/sales";
import { addDays, todayKey } from "@/lib/domain/dates";

const run = hasTestDb ? describe : describe.skip;

run("backup and restore (FR-SYS-01..03, NFR-06, NFR-08)", () => {
  let w: World;
  const saved = { url: process.env.DATABASE_URL, dir: process.env.BACKUP_DIR };
  let dir: string;
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "pms-bk-"));
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
    process.env.BACKUP_DIR = dir;
  });
  afterAll(async () => {
    process.env.DATABASE_URL = saved.url;
    process.env.BACKUP_DIR = saved.dir;
    await fs.rm(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    w = await seedWorld();
  });

  it("restoring brings the data back exactly as it was, after making a safety backup", async () => {
    await addStock(w, w.panadolId, "B1", addDays(todayKey(), 200), 100);
    const backup = await createBackup(w.db, "MANUAL", w.admin);
    const raw = await fs.readFile(path.join(dir, backup.fileName));
    expect(raw.subarray(0, 6).toString()).toBe("PMSBK1");
    expect(raw.includes(Buffer.from("Panadol"))).toBe(false); // encrypted: names are not readable

    await createSale(w.db, w.counter1, { clientRequestId: rid(), lines: [{ medicineId: w.panadolId, unitName: "Box", quantity: 1 }], payment: { cardPaisa: 0, creditPaisa: 0, tenderedPaisa: 0 } });
    expect(await stockOf(w, w.panadolId)).toEqual({ B1: 0 });

    await restoreBackup(w.db, w.admin, { id: backup.id });
    expect(await stockOf(w, w.panadolId)).toEqual({ B1: 100 });
    expect(await w.db.sale.count()).toBe(0);
    const kinds = (await w.db.backupRecord.findMany()).map((b) => b.kind).sort();
    expect(kinds).toContain("PRE_RESTORE"); // the pre-restore safety copy is still listed after the restore
  }, 60_000);

  it("refuses a damaged backup file instead of restoring garbage", async () => {
    const backup = await createBackup(w.db, "MANUAL", w.admin);
    const { file } = await backupFilePath(w.db, backup.id);
    const buf = await fs.readFile(file);
    buf[buf.length - 40] ^= 0xff;
    const bad = path.join(dir, "damaged.pmsbak");
    await fs.writeFile(bad, buf);
    await expect(decryptFile(bad, path.join(dir, "out.dump"))).rejects.toThrow(/damaged/);
    await expect(restoreBackup(w.db, w.admin, { uploadedFile: bad, name: "damaged" })).rejects.toThrow(/damaged/);
  }, 60_000);

  it("only Admin can back up", async () => {
    await expect(createBackup(w.db, "MANUAL", w.pharmacist)).rejects.toThrow(/permission/);
  });
});

run("sign-in and users (FR-AUTH-01..05)", () => {
  let w: World;
  beforeEach(async () => {
    w = await seedWorld();
  });

  it("signs in with the right password only, and stores only a hash", async () => {
    await expect(login(w.db, "admin", "wrong-password", null)).rejects.toThrow(/Wrong username or password/);
    const r = await login(w.db, "ADMIN", "password123", 1);
    expect(r.user.role).toBe("ADMIN");
    const u = await w.db.user.findUniqueOrThrow({ where: { username: "admin" } });
    expect(u.passwordHash).not.toContain("password123");
    expect(u.passwordHash.startsWith("$2")).toBe(true);
    const s = await checkSession(w.db, r.token);
    expect(s.ok && s.actor.counterId).toBe(1);
    expect(await w.db.auditLog.count({ where: { action: "LOGIN" } })).toBe(1);
  });

  it("locks a session that was idle longer than the setting", async () => {
    const r = await login(w.db, "cash", "password123", 1);
    const later = new Date(Date.now() + 16 * 60_000);
    expect(await checkSession(w.db, r.token, later)).toEqual({ ok: false, reason: "IDLE" });
    expect(await checkSession(w.db, r.token)).toEqual({ ok: false, reason: "NO_SESSION" });
  });

  it("locks out a username after 5 wrong passwords", async () => {
    for (let i = 0; i < 5; i++) await expect(login(w.db, "pharm", "nope-nope", null)).rejects.toThrow();
    await expect(login(w.db, "pharm", "password123", null)).rejects.toThrow(/Too many/);
  });

  it("deactivating a user ends their sessions, and the last Admin cannot be removed", async () => {
    const u = await createUser(w.db, w.admin, { username: "temp", fullName: "Temp", role: "CASHIER", password: "password123" });
    const r = await login(w.db, "temp", "password123", 1);
    await updateUser(w.db, w.admin, u.id, { fullName: "Temp", role: "CASHIER", active: false });
    expect((await checkSession(w.db, r.token)).ok).toBe(false);
    await expect(updateUser(w.db, w.admin, w.admin.userId, { fullName: "Admin", role: "CASHIER", active: true })).rejects.toThrow();
    await expect(createUser(w.db, w.pharmacist, { username: "x1x", fullName: "X", role: "ADMIN", password: "password123" })).rejects.toThrow(/permission/);
  });
});

run("Excel and CSV import (FR-INV-09)", () => {
  let w: World;
  beforeEach(async () => {
    w = await seedWorld();
  });

  it("reports bad rows by number and imports the good ones, adding batches to existing medicines", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("x");
    ws.addRow(["Our medicine list"]);
    ws.addRow(["Brand Name", "Strength", "Smallest Unit", "Units per Strip", "Strip Price", "Batch No", "Expiry", "Opening Qty", "Cost per Unit"]);
    ws.addRow(["Flagyl", "400mg", "Tablet", "10", "45", "FL1", "06/2028", "100", "3.1"]);
    ws.addRow(["Flagyl", "400mg", "Tablet", "10", "45", "FL2", "09/2028", "50", "3.2"]);
    ws.addRow(["", "500mg", "Tablet", "10", "45", "", "", "", ""]); // no brand
    ws.addRow(["Old stuff", "", "Tablet", "10", "20", "OS1", "01/2020", "10", "1"]); // expired
    ws.addRow(["Panadol", "500mg", "Tablet", "10", "30", "PN9", "12/2028", "40", "2"]); // existing medicine -> new batch only
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    const preview = await previewImport(buf, "list.xlsx");
    expect(preview.total).toBe(5);
    expect(preview.valid).toBe(3);
    expect(preview.parsed.find((p) => p.row === 5)!.errors.join()).toMatch(/Brand Name is required/);
    expect(preview.parsed.find((p) => p.row === 6)!.errors.join()).toMatch(/already expired/);

    const res = await runImport(w.db, w.admin, buf, "list.xlsx");
    expect(res).toMatchObject({ created: 1, batches: 3 });
    const flagyl = await w.db.medicine.findFirstOrThrow({ where: { brandName: "Flagyl" } });
    expect(await stockOf(w, flagyl.id)).toEqual({ FL1: 100, FL2: 50 });
    expect(await stockOf(w, w.panadolId)).toEqual({ PN9: 40 });
    expect(await w.db.medicine.count({ where: { brandName: "Panadol" } })).toBe(1);
  });

  it("reads CSV files too", async () => {
    const csv = "Brand Name,Smallest Unit,Loose Unit Price\nORS Sachet,Sachet,25\n\"Syrup, Cough\",Bottle,180\n";
    const p = await previewImport(Buffer.from(csv), "list.csv");
    expect(p.valid).toBe(2);
    expect(p.parsed[1].medicine?.brandName).toBe("Syrup, Cough");
  });
});
