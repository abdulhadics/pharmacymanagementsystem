import { z } from "zod";
import type { Db } from "../db";
import { UserError } from "../errors";
import { assertCan, audit, getSettings, nextDocumentNumber, type Actor, type DbOrTx } from "./common";
import { buildStatement, reversalFor } from "@/lib/domain/ledger";

const customerSchema = z.object({
  name: z.string().trim().min(1, "Customer name is required").max(120),
  phone: z.string().trim().max(40).default(""),
  address: z.string().trim().max(300).default(""),
  creditLimitPaisa: z.number().int().min(0).nullable().default(null),
  active: z.boolean().default(true),
});

/** Customer record; an opening balance is stored as the first ledger entry (FR-CUS-05). */
export async function saveCustomer(db: Db, actor: Actor, id: number | null, input: z.input<typeof customerSchema> & { openingBalancePaisa?: number }) {
  assertCan(actor, "customers.edit");
  const data = customerSchema.parse(input);
  if (data.phone) {
    const clash = await db.customer.findFirst({ where: { phone: data.phone, NOT: id ? { id } : undefined } });
    if (clash) throw new UserError(`Phone ${data.phone} already belongs to ${clash.name}`);
  }
  return db.$transaction(async (tx) => {
    const before = id ? await tx.customer.findUnique({ where: { id } }) : null;
    const customer = id ? await tx.customer.update({ where: { id }, data }) : await tx.customer.create({ data });
    if (!id && input.openingBalancePaisa) {
      await tx.customerLedgerEntry.create({
        data: { customerId: customer.id, type: "OPENING_BALANCE", amountPaisa: input.openingBalancePaisa, note: "Opening balance", userId: actor.userId },
      });
    }
    await audit(tx, actor, id ? "CUSTOMER_UPDATED" : "CUSTOMER_CREATED", "Customer", customer.id, { before, after: data });
    return customer;
  });
}

export async function customerBalance(db: DbOrTx, customerId: number) {
  const agg = await db.customerLedgerEntry.aggregate({ where: { customerId }, _sum: { amountPaisa: true } });
  return agg._sum.amountPaisa ?? 0;
}

/** Customers for the POS picker, with their current balance and limit (FR-CUS-08). */
export async function searchCustomers(db: DbOrTx, q: string, take = 10) {
  const query = q.trim();
  const customers = await db.customer.findMany({
    where: {
      active: true,
      ...(query ? { OR: [{ name: { contains: query, mode: "insensitive" } }, { phone: { contains: query } }] } : {}),
    },
    orderBy: { name: "asc" },
    take,
  });
  const sums = await db.customerLedgerEntry.groupBy({ by: ["customerId"], where: { customerId: { in: customers.map((c) => c.id) } }, _sum: { amountPaisa: true } });
  return customers.map((c) => ({
    id: c.id,
    name: c.name,
    phone: c.phone,
    creditLimitPaisa: c.creditLimitPaisa,
    balancePaisa: sums.find((s) => s.customerId === c.id)?._sum.amountPaisa ?? 0,
  }));
}

/** Everyone who owes money, with the date of their last payment (FR-CUS-09). */
export async function outstandingCustomers(db: DbOrTx) {
  const rows = await db.$queryRaw<{ id: number; name: string; phone: string; creditLimitPaisa: number | null; balance: number; lastPaymentAt: Date | null; lastCreditAt: Date | null }[]>`
    SELECT c.id, c.name, c.phone, c."creditLimitPaisa",
           SUM(e."amountPaisa")::int AS balance,
           MAX(e."createdAt") FILTER (WHERE e.type = 'PAYMENT') AS "lastPaymentAt",
           MAX(e."createdAt") FILTER (WHERE e.type = 'CREDIT_SALE') AS "lastCreditAt"
    FROM "Customer" c JOIN "CustomerLedgerEntry" e ON e."customerId" = c.id
    GROUP BY c.id
    HAVING SUM(e."amountPaisa") <> 0
    ORDER BY balance DESC`;
  return rows;
}

export async function listCustomers(db: DbOrTx, q?: string) {
  const customers = await db.customer.findMany({
    where: q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { phone: { contains: q } }] } : {},
    orderBy: { name: "asc" },
    take: 500,
  });
  const sums = await db.customerLedgerEntry.groupBy({ by: ["customerId"], _sum: { amountPaisa: true } });
  return customers.map((c) => ({ ...c, balancePaisa: sums.find((s) => s.customerId === c.id)?._sum.amountPaisa ?? 0 }));
}

export async function customerStatement(db: DbOrTx, customerId: number) {
  const customer = await db.customer.findUnique({ where: { id: customerId } });
  if (!customer) return null;
  const entries = await db.customerLedgerEntry.findMany({ where: { customerId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  const rows = buildStatement(entries);
  return { customer, rows, balancePaisa: rows.at(-1)?.balancePaisa ?? 0 };
}

/** Records a payment against udhaar and gives a receipt number (FR-CUS-03). */
export async function receiveCustomerPayment(db: Db, actor: Actor, input: { customerId: number; amountPaisa: number; method: "CASH" | "CARD" | "BANK"; note?: string }) {
  assertCan(actor, "customers.payment");
  if (!Number.isInteger(input.amountPaisa) || input.amountPaisa <= 0) throw new UserError("Amount must be above 0");
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${input.customerId} FOR UPDATE`;
    const receiptNo = await nextDocumentNumber(tx, "PAYMENT");
    const payment = await tx.payment.create({
      data: { receiptNo, partyType: "CUSTOMER", customerId: input.customerId, amountPaisa: input.amountPaisa, method: input.method, note: input.note ?? "", counterId: actor.counterId, userId: actor.userId },
    });
    await tx.customerLedgerEntry.create({
      data: { customerId: input.customerId, type: "PAYMENT", amountPaisa: -input.amountPaisa, refId: payment.id, note: `Payment ${receiptNo}`, counterId: actor.counterId, userId: actor.userId },
    });
    await audit(tx, actor, "CUSTOMER_PAYMENT", "Customer", input.customerId, { receiptNo, amountPaisa: input.amountPaisa, method: input.method });
    return payment;
  });
}

export async function getPaymentReceipt(db: DbOrTx, paymentId: number) {
  const p = await db.payment.findUnique({ where: { id: paymentId } });
  if (!p || p.partyType !== "CUSTOMER" || !p.customerId) return null;
  const [customer, user, counter, settings] = await Promise.all([
    db.customer.findUniqueOrThrow({ where: { id: p.customerId } }),
    db.user.findUnique({ where: { id: p.userId } }),
    p.counterId ? db.counter.findUnique({ where: { id: p.counterId } }) : null,
    getSettings(db),
  ]);
  // Balance straight after this payment (entries up to and including it).
  const entry = await db.customerLedgerEntry.findFirst({ where: { customerId: p.customerId, type: "PAYMENT", refId: p.id } });
  const agg = await db.customerLedgerEntry.aggregate({ where: { customerId: p.customerId, id: { lte: entry?.id ?? 0 } }, _sum: { amountPaisa: true } });
  return { payment: p, customer, user: user?.fullName ?? "", counter: counter?.name ?? "", receiptWidthMm: counter?.receiptWidthMm ?? 80, settings, balanceAfterPaisa: agg._sum.amountPaisa ?? 0 };
}

/**
 * Corrects a wrong entry by adding the opposite amount (FR-CUS-07). Credit sales and returns are
 * tied to bills, so those are corrected with a sales return instead.
 */
export async function reverseCustomerEntry(db: Db, actor: Actor, entryId: number, reason: string) {
  assertCan(actor, "customers.reverse");
  if (!reason.trim()) throw new UserError("Write why this entry is being reversed");
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CustomerLedgerEntry" WHERE id = ${entryId} FOR UPDATE`;
    const entry = await tx.customerLedgerEntry.findUniqueOrThrow({ where: { id: entryId }, include: { reversedBy: true } });
    if (entry.type === "CREDIT_SALE" || entry.type === "SALE_RETURN") {
      throw new UserError("This entry belongs to a bill. Correct it with a sales return on that bill.");
    }
    const amount = reversalFor(entry, !!entry.reversedBy);
    const rev = await tx.customerLedgerEntry.create({
      data: { customerId: entry.customerId, type: "REVERSAL", amountPaisa: amount, reversesId: entry.id, note: `Reversal: ${reason.trim()}`, counterId: actor.counterId, userId: actor.userId },
    });
    await audit(tx, actor, "CUSTOMER_ENTRY_REVERSED", "CustomerLedgerEntry", entry.id, { reason, amount, customerId: entry.customerId });
    return rev;
  });
}
