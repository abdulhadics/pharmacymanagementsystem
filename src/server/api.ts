import "server-only";
import { NextResponse } from "next/server";
import { messageOf, UserError } from "./errors";
import { requireActor, type CurrentUser } from "./session";
import type { Permission } from "@/lib/permissions";

/** Wraps an API route: checks the session and permission, and returns errors as JSON. */
export function apiRoute<C = unknown>(permission: Permission, handler: (req: Request, user: CurrentUser, ctx: C) => Promise<unknown>) {
  return async (req: Request, ctx: C) => {
    try {
      const user = await requireActor(permission);
      const body = await handler(req, user, ctx);
      return body instanceof Response ? body : NextResponse.json(body ?? { ok: true });
    } catch (err) {
      const e = err as UserError;
      const status = e instanceof UserError ? (e.code === "SESSION" ? 401 : e.code === "NOT_ALLOWED" ? 403 : 422) : 500;
      if (err && typeof err === "object" && "issues" in err) {
        return NextResponse.json({ ok: false, error: "Invalid input", code: "INVALID" }, { status: 400 });
      }
      return NextResponse.json({ ok: false, error: messageOf(err), code: e?.code, details: e?.details }, { status });
    }
  };
}
