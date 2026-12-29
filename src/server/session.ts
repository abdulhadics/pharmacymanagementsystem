import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { prisma } from "./db";
import { checkSession } from "./services/auth";
import { can, type Permission } from "@/lib/permissions";
import { NotAllowedError, UserError, messageOf } from "./errors";
import type { Actor } from "./services/common";

export const SESSION_COOKIE = "pms_session";
export const COUNTER_COOKIE = "pms_counter";

export type CurrentUser = Actor & { name: string; username: string };

export async function currentUser(): Promise<CurrentUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const r = await checkSession(prisma, token);
  return r.ok ? r.actor : null;
}

/** For pages: sends the user to the login screen, or to "not allowed", as needed. */
export async function requirePage(permission?: Permission): Promise<CurrentUser> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const r = await checkSession(prisma, token);
  if (!r.ok) redirect(`/login?reason=${r.reason === "IDLE" ? "idle" : r.reason === "INACTIVE" ? "inactive" : "signin"}`);
  if (permission && !can(r.actor.role, permission)) redirect("/not-allowed");
  return r.actor;
}

/** For server actions and API routes: throws instead of redirecting. */
export async function requireActor(permission?: Permission): Promise<CurrentUser> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const r = await checkSession(prisma, token);
  if (!r.ok) throw new UserError(r.reason === "IDLE" ? "Your session was locked after being idle. Please sign in again." : "Please sign in again.", "SESSION");
  if (permission && !can(r.actor.role, permission)) throw new NotAllowedError();
  return r.actor;
}

export type ActionResult<T = undefined> = { ok: true; data?: T; message?: string } | { ok: false; error: string; code?: string; details?: unknown };

/** Runs a server action and turns any error into a message the screen can show. */
export async function safe<T>(fn: () => Promise<T>, message?: string): Promise<ActionResult<T>> {
  try {
    const data = await fn();
    return { ok: true, data, message };
  } catch (err) {
    if (isRedirect(err)) throw err;
    const e = err as UserError;
    if (err && typeof err === "object" && "issues" in err) {
      const issues = (err as { issues: { message: string; path: (string | number)[] }[] }).issues;
      return { ok: false, error: issues.map((i) => i.message).join(". ") };
    }
    return { ok: false, error: messageOf(err), code: e?.code, details: e?.details };
  }
}

function isRedirect(err: unknown) {
  return typeof err === "object" && err !== null && "digest" in err && String((err as { digest: unknown }).digest).startsWith("NEXT_REDIRECT");
}
