import type { Role } from "@/lib/permissions";
import { can, type Permission } from "@/lib/permissions";
import { NotAllowedError } from "../errors";
import type { Db, Tx } from "../db";

/** Who is doing something. Every service function takes an Actor, so the rules don't depend on cookies. */
export interface Actor {
  userId: number;
  role: Role;
  counterId: number | null;
  name?: string;
}

export function assertCan(actor: Actor, permission: Permission) {
  if (!can(actor.role, permission)) throw new NotAllowedError();
}

export type DbOrTx = Db | Tx;

export async function audit(db: DbOrTx, actor: Actor | null, action: string, entity = "", entityId: string | number = "", details?: unknown) {
  await db.auditLog.create({
    data: {
      userId: actor?.userId ?? null,
      action,
      entity,
      entityId: String(entityId),
      details: details === undefined ? undefined : (JSON.parse(JSON.stringify(details)) as object),
    },
  });
}

/**
 * Next number for a document (bill, return, receipt). The UPDATE locks the sequence row until
 * the surrounding transaction ends, so numbers are unique across both counters and have no gaps:
 * if the sale fails and rolls back, the number is given back too.
 */
export async function nextDocumentNumber(tx: Tx, name: "BILL" | "SALES_RETURN" | "PURCHASE_RETURN" | "PAYMENT"): Promise<string> {
  const rows = await tx.$queryRaw<{ value: number }[]>`
    UPDATE "DocumentSequence" SET "nextValue" = "nextValue" + 1 WHERE "name" = ${name} RETURNING "nextValue" - 1 AS value`;
  if (rows.length === 0) throw new Error(`Document sequence ${name} is missing`);
  const prefix = { BILL: "B", SALES_RETURN: "SR", PURCHASE_RETURN: "PR", PAYMENT: "RC" }[name];
  return `${prefix}-${String(rows[0].value).padStart(6, "0")}`;
}

export async function getSettings(db: DbOrTx) {
  const s = await db.settings.findUnique({ where: { id: 1 } });
  if (s) return s;
  return db.settings.create({ data: { id: 1 } });
}

export function decimalToNumber(d: { toString(): string } | number | null | undefined): number {
  if (d == null) return 0;
  return typeof d === "number" ? d : Number(d.toString());
}
