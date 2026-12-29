import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { supplierStatement } from "@/server/services/purchases";
import { formatAmount } from "@/lib/domain/money";
import { dateToKey, formatDateKey } from "@/lib/domain/dates";
import { decimalToNumber } from "@/server/services/common";
import { can } from "@/lib/permissions";
import ActionForm from "@/components/ActionForm";
import Statement from "@/components/Statement";
import PurchaseReturnForm from "../../purchases/PurchaseReturnForm";
import { paySupplierAction, reverseSupplierEntryAction, updateSupplierAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function SupplierDetail({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePage("suppliers.view");
  const id = Number((await params).id);
  const st = await supplierStatement(prisma, id);
  if (!st) notFound();
  const s = st.supplier;
  const purchases = await prisma.purchase.findMany({ where: { supplierId: id }, orderBy: { id: "desc" }, take: 20 });
  // Batches bought from this supplier that are still in stock: candidates for a return (e.g. expired stock)
  const lines = await prisma.purchaseLine.findMany({ where: { purchase: { supplierId: id } }, select: { batchId: true }, distinct: ["batchId"] });
  const batches = await prisma.batch.findMany({ where: { id: { in: lines.map((l) => l.batchId) }, quantity: { gt: 0 } }, include: { medicine: true }, orderBy: { expiryDate: "asc" } });
  const canPay = can(user.role, "suppliers.pay");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="page-title">{s.name}</h1>
          <p className="text-sm text-slate-500">{[s.contactPerson, s.phone, s.address].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="text-right"><div className="label">We owe</div><div className="text-2xl font-bold">Rs {formatAmount(st.balancePaisa)}</div></div>
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        <div className="card p-0 lg:col-span-2">
          <h2 className="px-4 pt-3 font-semibold">Account statement</h2>
          <Statement rows={st.rows} debitLabel="Bought" creditLabel="Paid / returned"
            action={canPay ? (r) => (r.entry.type === "PAYMENT" || r.entry.type === "OPENING_BALANCE") && !r.reversed ? (
              <ActionForm action={reverseSupplierEntryAction.bind(null, id, r.entry.id)} submitLabel="Reverse" inline danger confirm="Reverse this entry? A reversing entry will be added.">
                <input name="reason" className="input w-28 py-0.5 text-xs" placeholder="reason" required />
              </ActionForm>
            ) : null : undefined} />
        </div>
        <div className="space-y-3">
          {canPay && (
            <div className="card">
              <h2 className="mb-2 font-semibold">Record payment to supplier</h2>
              <ActionForm action={paySupplierAction.bind(null, id)} submitLabel="Save payment" resetOnSuccess confirm="Record this payment?" className="space-y-2">
                <div><label className="label">Amount (Rs)</label><input name="amount" className="input" required /></div>
                <div><label className="label">Method</label><select name="method" className="input"><option value="CASH">Cash</option><option value="BANK">Bank transfer / cheque</option><option value="CARD">Card</option></select></div>
                <div><label className="label">Note</label><input name="note" className="input" placeholder="Cheque no, etc." /></div>
              </ActionForm>
            </div>
          )}
          {can(user.role, "suppliers.edit") && (
            <details className="card">
              <summary className="cursor-pointer font-semibold">Edit supplier</summary>
              <ActionForm action={updateSupplierAction.bind(null, id)} className="mt-2 space-y-2">
                <div><label className="label">Name</label><input name="name" defaultValue={s.name} className="input" required /></div>
                <div><label className="label">Contact person</label><input name="contactPerson" defaultValue={s.contactPerson} className="input" /></div>
                <div><label className="label">Phone</label><input name="phone" defaultValue={s.phone} className="input" /></div>
                <div><label className="label">Address</label><input name="address" defaultValue={s.address} className="input" /></div>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={s.active} /> Active</label>
              </ActionForm>
            </details>
          )}
          <div className="card">
            <h2 className="mb-2 font-semibold">Recent invoices</h2>
            {purchases.map((p) => <div key={p.id} className="flex justify-between text-sm"><Link className="link" href={`/purchases/${p.id}`}>{p.invoiceNo}</Link><span>{formatDateKey(dateToKey(p.invoiceDate))} · {formatAmount(p.totalPaisa)}</span></div>)}
            {purchases.length === 0 && <p className="text-sm text-slate-500">None yet.</p>}
          </div>
        </div>
      </div>
      {can(user.role, "purchases.manage") && (
        <details className="card">
          <summary className="cursor-pointer font-semibold">Return stock to this supplier (expired, damaged, wrong items)</summary>
          <div className="mt-2">
            <PurchaseReturnForm supplierId={id} purchaseId={null} candidates={batches.map((b) => ({
              batchId: b.id, medicine: `${b.medicine.brandName} ${b.medicine.strength}`.trim(), batchNo: b.batchNo, expiryDate: dateToKey(b.expiryDate),
              inStock: b.quantity, baseUnitName: b.medicine.baseUnitName, unitCostBasePaisa: decimalToNumber(b.unitCostPaisa),
            }))} />
          </div>
        </details>
      )}
    </div>
  );
}
