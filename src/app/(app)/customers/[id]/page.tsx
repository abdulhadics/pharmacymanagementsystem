import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { customerStatement } from "@/server/services/customers";
import { formatAmount } from "@/lib/domain/money";
import { can } from "@/lib/permissions";
import ActionForm from "@/components/ActionForm";
import Statement from "@/components/Statement";
import PrintButton from "@/components/PrintButton";
import { receivePaymentAction, reverseCustomerEntryAction, updateCustomerAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function CustomerDetail({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePage("customers.view");
  const id = Number((await params).id);
  const st = await customerStatement(prisma, id);
  if (!st) notFound();
  const c = st.customer;
  const payments = await prisma.payment.findMany({ where: { customerId: id }, orderBy: { id: "desc" }, take: 10 });
  const over = c.creditLimitPaisa != null && st.balancePaisa > c.creditLimitPaisa;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="page-title">{c.name} {!c.active && <span className="badge badge-gray">Inactive</span>}</h1>
          <p className="text-sm text-slate-500">{[c.phone, c.address].filter(Boolean).join(" · ")} · Credit limit {c.creditLimitPaisa != null ? `Rs ${formatAmount(c.creditLimitPaisa)}` : "none"}</p>
        </div>
        <div className="text-right">
          <div className="label">Balance (owes)</div>
          <div className={`text-2xl font-bold ${over ? "text-red-700" : ""}`}>Rs {formatAmount(st.balancePaisa)}</div>
          {over && <div className="text-xs text-red-700">Over credit limit</div>}
        </div>
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        <div className="card p-0 lg:col-span-2">
          <div className="flex items-center justify-between px-4 pt-3">
            <h2 className="font-semibold">Statement</h2>
            <PrintButton label="Print statement" />
          </div>
          <Statement rows={st.rows} debitLabel="Udhaar" creditLabel="Paid / returned"
            action={can(user.role, "customers.reverse") ? (r) => (r.entry.type === "PAYMENT" || r.entry.type === "OPENING_BALANCE") && !r.reversed ? (
              <ActionForm action={reverseCustomerEntryAction.bind(null, id, r.entry.id)} submitLabel="Reverse" inline danger confirm="Reverse this entry? A reversing entry will be added; nothing is deleted.">
                <input name="reason" className="input w-28 py-0.5 text-xs" placeholder="reason" required />
              </ActionForm>
            ) : null : undefined} />
        </div>
        <div className="no-print space-y-3">
          {can(user.role, "customers.payment") && (
            <div className="card">
              <h2 className="mb-2 font-semibold">Receive payment</h2>
              <ActionForm action={receivePaymentAction.bind(null, id)} submitLabel="Save & print receipt" confirm="Record this payment?" className="space-y-2">
                <div><label className="label">Amount (Rs)</label><input name="amount" className="input" required /></div>
                <div><label className="label">Method</label><select name="method" className="input"><option value="CASH">Cash</option><option value="CARD">Card</option><option value="BANK">Bank transfer</option></select></div>
                <div><label className="label">Note</label><input name="note" className="input" /></div>
              </ActionForm>
            </div>
          )}
          <div className="card text-sm">
            <h2 className="mb-1 font-semibold">Payment receipts</h2>
            {payments.map((p) => <div key={p.id} className="flex justify-between"><Link className="link" href={`/receipt/payment/${p.id}`}>{p.receiptNo}</Link><span>{formatAmount(p.amountPaisa)}</span></div>)}
            {payments.length === 0 && <p className="text-slate-500">None yet.</p>}
          </div>
          {can(user.role, "customers.edit") && (
            <details className="card">
              <summary className="cursor-pointer font-semibold">Edit customer</summary>
              <ActionForm action={updateCustomerAction.bind(null, id)} className="mt-2 space-y-2">
                <div><label className="label">Name</label><input name="name" defaultValue={c.name} className="input" required /></div>
                <div><label className="label">Phone</label><input name="phone" defaultValue={c.phone} className="input" /></div>
                <div><label className="label">Address</label><input name="address" defaultValue={c.address} className="input" /></div>
                <div><label className="label">Credit limit (Rs)</label><input name="creditLimit" defaultValue={c.creditLimitPaisa != null ? formatAmount(c.creditLimitPaisa).replace(/,/g, "") : ""} className="input" /></div>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={c.active} /> Active</label>
              </ActionForm>
            </details>
          )}
        </div>
      </div>
    </div>
  );
}
