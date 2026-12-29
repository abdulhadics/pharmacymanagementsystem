"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db";
import { requireActor, safe } from "@/server/session";
import { createSalesReturn } from "@/server/services/sales";

export async function createReturnAction(input: { saleId: number; items: { allocationId: number; quantityBase: number }[]; refundMethod: "CASH" | "CARD" | "CUSTOMER_ACCOUNT"; note: string }) {
  return safe(async () => {
    const user = await requireActor("pos.return");
    const r = await createSalesReturn(prisma, user, input);
    revalidatePath(`/sales/${input.saleId}`);
    return r;
  });
}
