"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { prisma } from "@/server/db";
import { login, logout } from "@/server/services/auth";
import { COUNTER_COOKIE, SESSION_COOKIE } from "@/server/session";
import { messageOf } from "@/server/errors";
import { can } from "@/lib/permissions";

export async function loginAction(_prev: { error?: string } | undefined, form: FormData): Promise<{ error?: string }> {
  const username = String(form.get("username") ?? "");
  const password = String(form.get("password") ?? "");
  const counterRaw = String(form.get("counterId") ?? "");
  const counterId = counterRaw ? Number(counterRaw) : null;
  let role: string;
  try {
    const r = await login(prisma, username, password, counterId);
    role = r.user.role;
    const jar = await cookies();
    // httpOnly: page scripts cannot read the token; sameSite strict: other sites cannot use it.
    jar.set(SESSION_COOKIE, r.token, { httpOnly: true, sameSite: "strict", path: "/", secure: false });
    if (counterId) jar.set(COUNTER_COOKIE, String(counterId), { httpOnly: false, sameSite: "strict", path: "/", maxAge: 60 * 60 * 24 * 365 * 5 });
    else jar.delete(COUNTER_COOKIE);
  } catch (e) {
    return { error: messageOf(e) };
  }
  redirect(counterId && can(role as never, "pos.sell") && role === "CASHIER" ? "/pos" : "/dashboard");
}

export async function logoutAction(reason?: string) {
  const jar = await cookies();
  await logout(prisma, jar.get(SESSION_COOKIE)?.value, reason === "idle" ? "IDLE_LOCK" : "LOGOUT");
  jar.delete(SESSION_COOKIE);
  redirect(reason === "idle" ? "/login?reason=idle" : "/login");
}
