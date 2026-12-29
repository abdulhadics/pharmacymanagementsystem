import { prisma } from "@/server/db";
import { apiRoute } from "@/server/api";
import { searchMedicines } from "@/server/services/medicines";

export const dynamic = "force-dynamic";

export const GET = apiRoute("pos.sell", async (req) => {
  const q = new URL(req.url).searchParams.get("q") ?? "";
  return { ok: true, results: await searchMedicines(prisma, q) };
});
