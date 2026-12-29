import { z } from "zod";
import { UserError } from "../errors";
import { assertCan, audit, getSettings, type Actor, type DbOrTx } from "./common";
import { hashPassword } from "./auth";

// ─────────────── Users (FR-AUTH-03) ───────────────

const userSchema = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,30}$/, "Username: 3-30 letters, numbers, dot, dash or underscore"),
  fullName: z.string().trim().min(2, "Full name is required"),
  role: z.enum(["ADMIN", "PHARMACIST", "CASHIER"]),
});

/** SRS 2.4: Phase 1 is sized for up to 3 user accounts. Kept as a setting-like constant, easy to raise. */
export const MAX_ACTIVE_USERS = Number(process.env.MAX_ACTIVE_USERS || 10);

export async function createUser(db: DbOrTx, actor: Actor, input: { username: string; fullName: string; role: string; password: string }) {
  assertCan(actor, "users.manage");
  const data = userSchema.parse(input);
  const active = await db.user.count({ where: { active: true } });
  if (active >= MAX_ACTIVE_USERS) throw new UserError(`At most ${MAX_ACTIVE_USERS} active users are allowed`);
  const exists = await db.user.findUnique({ where: { username: data.username } });
  if (exists) throw new UserError("That username is already taken");
  const user = await db.user.create({ data: { ...data, passwordHash: await hashPassword(input.password) } });
  await audit(db, actor, "USER_CREATED", "User", user.id, { username: user.username, role: user.role });
  return user;
}

export async function updateUser(db: DbOrTx, actor: Actor, id: number, input: { fullName: string; role: string; active: boolean }) {
  assertCan(actor, "users.manage");
  const data = userSchema.pick({ fullName: true, role: true }).parse(input);
  const before = await db.user.findUniqueOrThrow({ where: { id } });
  if (id === actor.userId && (!input.active || data.role !== "ADMIN")) {
    throw new UserError("You cannot deactivate yourself or remove your own Admin role");
  }
  if (before.role === "ADMIN" && (data.role !== "ADMIN" || !input.active)) {
    const admins = await db.user.count({ where: { role: "ADMIN", active: true, id: { not: id } } });
    if (admins === 0) throw new UserError("There must always be at least one active Admin");
  }
  const user = await db.user.update({ where: { id }, data: { ...data, active: input.active } });
  if (!input.active) await db.session.updateMany({ where: { userId: id, endedAt: null }, data: { endedAt: new Date(), endReason: "DEACTIVATED" } });
  await audit(db, actor, input.active ? "USER_UPDATED" : "USER_DEACTIVATED", "User", id, { before: { role: before.role, active: before.active }, after: { role: user.role, active: user.active } });
  return user;
}

export async function resetPassword(db: DbOrTx, actor: Actor, id: number, newPassword: string) {
  if (id !== actor.userId) assertCan(actor, "users.manage");
  await db.user.update({ where: { id }, data: { passwordHash: await hashPassword(newPassword) } });
  await db.session.updateMany({ where: { userId: id, endedAt: null }, data: { endedAt: new Date(), endReason: "PASSWORD_RESET" } });
  await audit(db, actor, "PASSWORD_RESET", "User", id);
}

// ─────────────── Settings (FR-SYS-04) ───────────────

export const settingsSchema = z.object({
  pharmacyName: z.string().trim().min(1, "Pharmacy name is required"),
  address: z.string().trim(),
  phone: z.string().trim(),
  licenceNo: z.string().trim(),
  receiptFooter: z.string().trim().max(300),
  nearExpiryDays: z.coerce.number().int().min(1).max(730),
  idleLockMinutes: z.coerce.number().int().min(1).max(240),
  maxItemDiscountPct: z.coerce.number().int().min(0).max(100),
  maxBillDiscountPct: z.coerce.number().int().min(0).max(100),
  looseRounding: z.enum(["NONE", "NEAREST_RUPEE", "UP_RUPEE", "NEAREST_HALF"]),
  creditLimitPolicy: z.enum(["WARN", "BLOCK"]),
});

export async function updateSettings(db: DbOrTx, actor: Actor, input: unknown) {
  assertCan(actor, "settings.manage");
  const data = settingsSchema.parse(input);
  const before = await getSettings(db);
  const after = await db.settings.update({ where: { id: 1 }, data });
  await audit(db, actor, "SETTINGS_CHANGED", "Settings", 1, { before, after: data });
  return after;
}

// ─────────────── Counters ───────────────

const counterSchema = z.object({
  name: z.string().trim().min(1, "Counter name is required").max(40),
  receiptWidthMm: z.coerce.number().int().refine((v) => v === 58 || v === 80, "Receipt width is 58 or 80 mm"),
  openCashDrawer: z.boolean(),
  active: z.boolean(),
});

export async function saveCounter(db: DbOrTx, actor: Actor, id: number | null, input: unknown) {
  assertCan(actor, "settings.manage");
  const data = counterSchema.parse(input);
  const counter = id ? await db.counter.update({ where: { id }, data }) : await db.counter.create({ data });
  await audit(db, actor, id ? "COUNTER_UPDATED" : "COUNTER_CREATED", "Counter", counter.id, data);
  return counter;
}
