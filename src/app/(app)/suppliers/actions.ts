"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/server/db";
import { requireActor, safe } from "@/server/session";
import { paySupplier, reverseSupplierEntry, saveSupplier } from "@/server/services/purchases";
import { parseRupees } from "@/lib/domain/money";

function supplierFields(form: FormData) {
  return {
    name: String(form.get("name") ?? ""),
    contactPerson: String(form.get("contactPerson") ?? ""),
    phone: String(form.get("phone") ?? ""),
    address: String(form.get("address") ?? ""),
    active: form.get("active") == null ? true : form.get("active") === "on",
  };
}

export async function createSupplierAction(_prev: unknown, form: FormData) {
  const r = await safe(async () => {
    const user = await requireActor("suppliers.edit");
    const opening = String(form.get("opening") ?? "").trim();
    return saveSupplier(prisma, user, null, { ...supplierFields(form), openingBalancePaisa: opening ? parseRupees(opening) : 0 });
  });
  if (r.ok) redirect(`/suppliers/${r.data!.id}`);
  return r;
}

export async function updateSupplierAction(id: number, _prev: unknown, form: FormData) {
  return safe(async () => {
    const user = await requireActor("suppliers.edit");
    await saveSupplier(prisma, user, id, { ...supplierFields(form), active: form.get("active") === "on" });
    revalidatePath(`/suppliers/${id}`);
  }, "Saved");
}

export async function paySupplierAction(id: number, _prev: unknown, form: FormData) {
  return safe(async () => {
    const user = await requireActor("suppliers.pay");
    await paySupplier(prisma, user, { supplierId: id, amountPaisa: parseRupees(String(form.get("amount") ?? "")), method: String(form.get("method")) as never, note: String(form.get("note") ?? "") });
    revalidatePath(`/suppliers/${id}`);
  }, "Payment recorded");
}

export async function reverseSupplierEntryAction(supplierId: number, entryId: number, _prev: unknown, form: FormData) {
  return safe(async () => {
    const user = await requireActor("suppliers.pay");
    await reverseSupplierEntry(prisma, user, entryId, String(form.get("reason") ?? ""));
    revalidatePath(`/suppliers/${supplierId}`);
  }, "Reversed");
}
