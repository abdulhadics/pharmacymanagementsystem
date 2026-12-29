"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/server/db";
import { requireActor, safe } from "@/server/session";
import { receiveCustomerPayment, reverseCustomerEntry, saveCustomer } from "@/server/services/customers";
import { parseRupees } from "@/lib/domain/money";

function fields(form: FormData) {
  const limit = String(form.get("creditLimit") ?? "").trim();
  return {
    name: String(form.get("name") ?? ""),
    phone: String(form.get("phone") ?? ""),
    address: String(form.get("address") ?? ""),
    creditLimitPaisa: limit ? parseRupees(limit) : null,
  };
}

export async function createCustomerAction(_prev: unknown, form: FormData) {
  const r = await safe(async () => {
    const user = await requireActor("customers.edit");
    const opening = String(form.get("opening") ?? "").trim();
    return saveCustomer(prisma, user, null, { ...fields(form), openingBalancePaisa: opening ? parseRupees(opening) : 0 });
  });
  if (r.ok) redirect(`/customers/${r.data!.id}`);
  return r;
}

export async function updateCustomerAction(id: number, _prev: unknown, form: FormData) {
  return safe(async () => {
    const user = await requireActor("customers.edit");
    await saveCustomer(prisma, user, id, { ...fields(form), active: form.get("active") === "on" });
    revalidatePath(`/customers/${id}`);
  }, "Saved");
}

export async function receivePaymentAction(id: number, _prev: unknown, form: FormData) {
  const r = await safe(async () => {
    const user = await requireActor("customers.payment");
    return receiveCustomerPayment(prisma, user, { customerId: id, amountPaisa: parseRupees(String(form.get("amount") ?? "")), method: String(form.get("method")) as never, note: String(form.get("note") ?? "") });
  });
  if (r.ok) redirect(`/receipt/payment/${r.data!.id}?print=1`);
  return r;
}

export async function reverseCustomerEntryAction(customerId: number, entryId: number, _prev: unknown, form: FormData) {
  return safe(async () => {
    const user = await requireActor("customers.reverse");
    await reverseCustomerEntry(prisma, user, entryId, String(form.get("reason") ?? ""));
    revalidatePath(`/customers/${customerId}`);
  }, "Reversed");
}
