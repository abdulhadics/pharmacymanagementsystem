import { prisma } from "@/server/db";
import { apiRoute } from "@/server/api";
import { createSale } from "@/server/services/sales";

export const dynamic = "force-dynamic";

export const POST = apiRoute("pos.sell", async (req, user) => {
  const body = await req.json();
  const r = await createSale(prisma, user, body);
  return { ok: true, ...r };
});
