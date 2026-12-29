import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { listCustomers, outstandingCustomers } from "@/server/services/customers";
import { formatAmount } from "@/lib/domain/money";
import { formatDateTime } from "@/lib/domain/dates";
import { can } from "@/lib/permissions";
import ActionForm from "@/components/ActionForm";
import { createCustomerAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string; owing?: string }> }) {
  const user = await requirePage("customers.view");
  const { q, owing } = await searchParams;
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h1 className="page-title">Customers</h1>
          <div className="flex gap-1 text-sm">
            <Link className={`btn btn-sm ${!owing ? "btn-primary" : ""}`} href="/customers">All</Link>
            <Link className={`btn btn-sm ${owing ? "btn-primary" : ""}`} href="/customers?owing=1">Owing money</Link>
          </div>
        </div>
        {owing ? <Owing /> : <All q={q} />}
      </div>
      {can(user.role, "customers.edit") && (
        <div className="card h-fit">
          <h2 className="mb-2 font-semibold">New customer</h2>
          <ActionForm action={createCustomerAction} submitLabel="Add customer" className="space-y-2">
            <div><label className="label">Name *</label><input name="name" className="input" required /></div>
            <div><label className="label">Phone</label><input name="phone" className="input" placeholder="03xx-xxxxxxx" /></div>
            <div><label className="label">Address</label><input name="address" className="input" /></div>
            <div><label className="label">Credit limit (Rs, empty = no limit)</label><input name="creditLimit" className="input" /></div>
            <div><label className="label">Opening udhaar balance (Rs)</label><input name="opening" className="input" placeholder="0" /></div>
          </ActionForm>
        </div>
      )}
    </div>
  );
}

async function All({ q }: { q?: string }) {
  const list = await listCustomers(prisma, q);
  return (
    <>
      <form className="flex gap-2"><input name="q" defaultValue={q} className="input max-w-sm" placeholder="Name or phone" /><button className="btn">Search</button></form>
      <div className="card p-0">
        <table className="table">
          <thead><tr><th>Name</th><th>Phone</th><th className="num">Credit limit</th><th className="num">Balance</th></tr></thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.id} className={c.active ? "" : "opacity-60"}>
                <td><Link className="link font-medium" href={`/customers/${c.id}`}>{c.name}</Link></td>
                <td>{c.phone}</td>
                <td className="num">{c.creditLimitPaisa != null ? formatAmount(c.creditLimitPaisa) : "-"}</td>
                <td className={`num ${c.creditLimitPaisa != null && c.balancePaisa > c.creditLimitPaisa ? "font-semibold text-red-700" : ""}`}>{formatAmount(c.balancePaisa)}</td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-slate-500">No customers found.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Everyone with an outstanding balance and the date of their last payment (FR-CUS-09). */
async function Owing() {
  const list = await outstandingCustomers(prisma);
  const total = list.reduce((s, c) => s + c.balance, 0);
  return (
    <div className="card p-0">
      <table className="table">
        <thead><tr><th>Name</th><th>Phone</th><th className="num">Owes</th><th>Last payment</th></tr></thead>
        <tbody>
          {list.map((c) => (
            <tr key={c.id}>
              <td><Link className="link font-medium" href={`/customers/${c.id}`}>{c.name}</Link></td>
              <td>{c.phone}</td>
              <td className="num">{formatAmount(c.balance)}</td>
              <td className="text-xs">{c.lastPaymentAt ? formatDateTime(c.lastPaymentAt) : <span className="badge badge-amber">Never paid</span>}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr className="font-semibold"><td colSpan={2}>Total outstanding</td><td className="num">{formatAmount(total)}</td><td></td></tr></tfoot>
      </table>
    </div>
  );
}
