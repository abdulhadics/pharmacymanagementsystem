import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { prisma } from "@/server/db";
import { logout } from "@/server/services/auth";
import { SESSION_COOKIE } from "@/server/session";

export const dynamic = "force-dynamic";

/** Reached when the screen was idle too long (FR-AUTH-05). Ends the session and shows the login screen. */
export async function GET(req: Request) {
  const jar = await cookies();
  await logout(prisma, jar.get(SESSION_COOKIE)?.value, "IDLE_LOCK");
  jar.delete(SESSION_COOKIE);
  return NextResponse.redirect(new URL("/login?reason=idle", req.url));
}
