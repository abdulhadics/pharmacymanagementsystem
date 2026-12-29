"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db";
import { requireActor, safe } from "@/server/session";
import { createPurchase, createPurchaseReturn, type PurchaseInput } from "@/server/services/purchases";

export async function createPurchaseAction(input: PurchaseInput) {
  return safe(async () => {
    const user = await requireActor("purchases.manage");
    const p = await createPurchase(prisma, user, input);
    revalidatePath("/purchases");
    return { id: p.id };
  });
}

export async function purchaseReturnAction(input: { supplierId: number; purchaseId: number | null; note: string; lines: { batchId: number; quantityBase: number; amountPaisa: number }[] }) {
  return safe(async () => {
    const user = await requireActor("purchases.manage");
    const r = await createPurchaseReturn(prisma, user, input);
    revalidatePath("/purchases");
    return { id: r.id, returnNo: r.returnNo };
  });
}
