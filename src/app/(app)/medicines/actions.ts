"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/server/db";
import { requireActor, safe } from "@/server/session";
import { saveMedicine, setMedicineActive, type MedicineInput } from "@/server/services/medicines";
import { addOpeningStock, adjustStock } from "@/server/services/stock";
import { parseRupees } from "@/lib/domain/money";

export async function saveMedicineAction(id: number | null, input: MedicineInput) {
  return safe(async () => {
    const user = await requireActor("medicines.edit");
    const med = await saveMedicine(prisma, user, id, input);
    revalidatePath("/medicines");
    return { id: med.id };
  }, "Saved");
}

export async function toggleMedicineAction(id: number, active: boolean) {
  return safe(async () => {
    const user = await requireActor("medicines.edit");
    await setMedicineActive(prisma, user, id, active);
    revalidatePath(`/medicines/${id}`);
  }, active ? "Medicine is active again" : "Medicine deactivated");
}

export async function openingStockAction(medicineId: number, _prev: unknown, form: FormData) {
  return safe(async () => {
    const user = await requireActor("stock.adjust");
    const factor = Number(form.get("unitFactor"));
    await addOpeningStock(prisma, user, {
      medicineId,
      batchNo: String(form.get("batchNo") ?? ""),
      expiry: String(form.get("expiry") ?? ""),
      quantity: Number(form.get("quantity")),
      unitFactor: factor,
      costPerUnitPaisa: parseRupees(String(form.get("cost") ?? "0")),
    });
    revalidatePath(`/medicines/${medicineId}`);
  }, "Stock added");
}

export async function adjustStockAction(medicineId: number, _prev: unknown, form: FormData) {
  return safe(async () => {
    const user = await requireActor("stock.adjust");
    const direction = String(form.get("direction")) === "add" ? 1 : -1;
    const qty = Number(form.get("quantity")) * Number(form.get("unitFactor") || 1);
    await adjustStock(prisma, user, {
      batchId: Number(form.get("batchId")),
      quantityChange: direction * qty,
      reason: String(form.get("reason")) as never,
      note: String(form.get("note") ?? ""),
    });
    revalidatePath(`/medicines/${medicineId}`);
    revalidatePath("/stock");
  }, "Adjustment saved");
}
