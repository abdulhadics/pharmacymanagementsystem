import { prisma } from "@/server/db";
import { apiRoute } from "@/server/api";
import { searchCustomers } from "@/server/services/customers";

export const dynamic = "force-dynamic";

export const GET = apiRoute("customers.view", async (req) => {
  const q = new URL(req.url).searchParams.get("q") ?? "";
  return { ok: true, results: await searchCustomers(prisma, q) };
});
