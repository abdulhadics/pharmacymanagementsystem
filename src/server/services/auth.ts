import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { UserError } from "../errors";
import { audit, getSettings, type Actor, type DbOrTx } from "./common";
import type { Role } from "@/lib/permissions";

/** Passwords are hashed with bcrypt (cost 12); the plain password is never stored (FR-AUTH-04). */
export async function hashPassword(password: string) {
  validatePassword(password);
  return bcrypt.hash(password, 12);
}

export function validatePassword(password: string) {
  if (password.length < 8) throw new UserError("Password must be at least 8 characters");
}

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

// Slow down password guessing: after 5 wrong tries a username is locked for 2 minutes.
const failures = new Map<string, { count: number; until: number }>();
const MAX_FAILS = 5;
const LOCK_MS = 2 * 60_000;

export interface LoginResult {
  token: string;
  user: { id: number; username: string; fullName: string; role: Role };
}

export async function login(db: DbOrTx, username: string, password: string, counterId: number | null): Promise<LoginResult> {
  const key = username.trim().toLowerCase();
  const f = failures.get(key);
  if (f && f.until > Date.now()) throw new UserError("Too many wrong passwords. Wait 2 minutes and try again.");

  const user = await db.user.findFirst({ where: { username: { equals: key, mode: "insensitive" } } });
  const ok = user && user.active && (await bcrypt.compare(password, user.passwordHash));
  if (!ok || !user) {
    const count = (f?.count ?? 0) + 1;
    failures.set(key, { count, until: count >= MAX_FAILS ? Date.now() + LOCK_MS : 0 });
    await audit(db, null, "LOGIN_FAILED", "User", user?.id ?? "", { username: key });
    throw new UserError("Wrong username or password");
  }
  failures.delete(key);

  if (counterId != null) {
    const counter = await db.counter.findFirst({ where: { id: counterId, active: true } });
    if (!counter) counterId = null;
  }
  const token = randomBytes(32).toString("base64url");
  await db.session.create({ data: { tokenHash: hashToken(token), userId: user.id, counterId } });
  await audit(db, { userId: user.id, role: user.role, counterId }, "LOGIN", "User", user.id, { counterId });
  return { token, user: { id: user.id, username: user.username, fullName: user.fullName, role: user.role } };
}

export type SessionCheck =
  | { ok: true; actor: Actor & { name: string; username: string }; sessionId: number }
  | { ok: false; reason: "NO_SESSION" | "IDLE" | "INACTIVE" };

/**
 * Looks up the session for a cookie token. A session left idle longer than the configured
 * time is ended, which locks the screen (FR-AUTH-05).
 */
export async function checkSession(db: DbOrTx, token: string | undefined, now = new Date()): Promise<SessionCheck> {
  if (!token) return { ok: false, reason: "NO_SESSION" };
  const session = await db.session.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  if (!session || session.endedAt) return { ok: false, reason: "NO_SESSION" };
  if (!session.user.active) return { ok: false, reason: "INACTIVE" };

  const settings = await getSettings(db);
  const idleMs = settings.idleLockMinutes * 60_000;
  if (now.getTime() - session.lastSeenAt.getTime() > idleMs) {
    await db.session.update({ where: { id: session.id }, data: { endedAt: now, endReason: "IDLE_LOCK" } });
    await audit(db, { userId: session.userId, role: session.user.role, counterId: session.counterId }, "SESSION_LOCKED", "User", session.userId);
    return { ok: false, reason: "IDLE" };
  }
  // Refresh "last seen" at most every 30 seconds to save database writes.
  if (now.getTime() - session.lastSeenAt.getTime() > 30_000) {
    await db.session.update({ where: { id: session.id }, data: { lastSeenAt: now } });
  }
  return {
    ok: true,
    sessionId: session.id,
    actor: {
      userId: session.userId,
      role: session.user.role,
      counterId: session.counterId,
      name: session.user.fullName,
      username: session.user.username,
    },
  };
}

export async function logout(db: DbOrTx, token: string | undefined, reason = "LOGOUT") {
  if (!token) return;
  const session = await db.session.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  if (!session || session.endedAt) return;
  await db.session.update({ where: { id: session.id }, data: { endedAt: new Date(), endReason: reason } });
  await audit(db, { userId: session.userId, role: session.user.role, counterId: session.counterId }, reason === "IDLE_LOCK" ? "SESSION_LOCKED" : "LOGOUT", "User", session.userId);
}
