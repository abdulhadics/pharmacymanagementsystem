import { prisma } from "@/server/db";
import { apiRoute } from "@/server/api";
import { takeHeldBill } from "@/server/services/sales";

export const dynamic = "force-dynamic";

/** Resume a held bill: it is removed from the list and its cart comes back. */
export const POST = apiRoute<{ params: Promise<{ id: string }> }>("pos.sell", async (_req, user, ctx) => {
  const { id } = await ctx.params;
  return { ok: true, cart: await takeHeldBill(prisma, user, Number(id)) };
});
