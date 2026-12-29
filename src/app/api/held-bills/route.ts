import { prisma } from "@/server/db";
import { apiRoute } from "@/server/api";
import { holdBill, listHeldBills } from "@/server/services/sales";

export const dynamic = "force-dynamic";

export const GET = apiRoute("pos.sell", async (_req, user) => {
  const bills = await listHeldBills(prisma, user);
  return { ok: true, bills: bills.map((b) => ({ id: b.id, label: b.label, createdAt: b.createdAt, cart: b.cart })) };
});

export const POST = apiRoute("pos.sell", async (req, user) => {
  const { label, cart } = await req.json();
  const held = await holdBill(prisma, user, String(label ?? ""), cart);
  return { ok: true, id: held.id };
});
