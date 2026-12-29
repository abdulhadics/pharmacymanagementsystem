import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { supplierBalances } from "@/server/services/purchases";
import { formatAmount } from "@/lib/domain/money";
import { can } from "@/lib/permissions";
import ActionForm from "@/components/ActionForm";
import { createSupplierAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function SuppliersPage() {
  const user = await requirePage("suppliers.view");
  const list = await supplierBalances(prisma);
  const total = list.reduce((s, x) => s + x.balancePaisa, 0);
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <div className="space-y-3">
        <h1 className="page-title">Suppliers</h1>
        <div className="card p-0">
          <table className="table">
            <thead><tr><th>Supplier</th><th>Contact</th><th>Phone</th><th className="num">We owe</th></tr></thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id} className={s.active ? "" : "opacity-60"}>
                  <td><Link className="link font-medium" href={`/suppliers/${s.id}`}>{s.name}</Link>{!s.active && <span className="badge badge-gray ml-1">Inactive</span>}</td>
                  <td>{s.contactPerson}</td>
                  <td>{s.phone}</td>
                  <td className="num">{formatAmount(s.balancePaisa)}</td>
                </tr>
              ))}
              {list.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-slate-500">No suppliers yet.</td></tr>}
            </tbody>
            <tfoot><tr className="font-semibold"><td colSpan={3}>Total payable</td><td className="num">{formatAmount(total)}</td></tr></tfoot>
          </table>
        </div>
      </div>
      {can(user.role, "suppliers.edit") && (
        <div className="card h-fit">
          <h2 className="mb-2 font-semibold">New supplier</h2>
          <ActionForm action={createSupplierAction} submitLabel="Add supplier" className="space-y-2">
            <div><label className="label">Name *</label><input name="name" className="input" required /></div>
            <div><label className="label">Contact person</label><input name="contactPerson" className="input" /></div>
            <div><label className="label">Phone</label><input name="phone" className="input" /></div>
            <div><label className="label">Address</label><input name="address" className="input" /></div>
            <div><label className="label">Opening balance we owe (Rs)</label><input name="opening" className="input" placeholder="0" /></div>
          </ActionForm>
        </div>
      )}
    </div>
  );
}
