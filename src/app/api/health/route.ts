import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { prisma } from "@/server/db";
import { checkSession } from "@/server/services/auth";
import { SESSION_COOKIE } from "@/server/session";

export const dynamic = "force-dynamic";

/**
 * Heartbeat for the counters (FR-CTR-06). Every few seconds each browser calls this. If it
 * fails, the counter shows "connection lost" and will not try to save a bill. When the user was
 * active, the call also keeps their session from idling out.
 */
export async function GET(req: Request) {
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    return NextResponse.json({ ok: false, db: false }, { status: 503 });
  }
  const active = new URL(req.url).searchParams.get("active") === "1";
  let session: "ok" | "expired" | "none" = "none";
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (token && active) {
    const r = await checkSession(prisma, token);
    session = r.ok ? "ok" : "expired";
  } else if (token) {
    session = "ok";
  }
  return NextResponse.json({ ok: true, db: true, session, time: new Date().toISOString() });
}
