import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { findSales } from "@/server/services/sales";
import { formatAmount } from "@/lib/domain/money";
import { dayRangeToInstants, formatDateTime, todayKey } from "@/lib/domain/dates";

export const dynamic = "force-dynamic";

/** Find any past bill to reprint it (FR-POS-09) or return items (FR-POS-08). */
export default async function SalesPage({ searchParams }: { searchParams: Promise<{ q?: string; from?: string; to?: string }> }) {
  await requirePage("pos.reprint");
  const sp = await searchParams;
  const from = sp.from || (sp.q ? "" : todayKey());
  const to = sp.to || from;
  const range = from ? dayRangeToInstants(from, to || from) : null;
  const sales = await findSales(prisma, { q: sp.q, from: range?.gte, to: range?.lt, take: 200 });
  return (
    <div className="space-y-3">
      <h1 className="page-title">Bills and returns</h1>
      <form className="flex flex-wrap items-end gap-2">
        <div><label className="label">Bill no or customer</label><input name="q" defaultValue={sp.q} className="input" placeholder="B-000123" autoFocus /></div>
        <div><label className="label">From</label><input type="date" name="from" defaultValue={from} className="input" /></div>
        <div><label className="label">To</label><input type="date" name="to" defaultValue={to} className="input" /></div>
        <button className="btn">Find</button>
      </form>
      <div className="card p-0">
        <table className="table">
          <thead><tr><th>Bill</th><th>Date and time</th><th>Counter</th><th>Cashier</th><th>Customer</th><th className="num">Items</th><th className="num">Total</th><th></th></tr></thead>
          <tbody>
            {sales.map((s) => (
              <tr key={s.id}>
                <td><Link className="link font-medium" href={`/sales/${s.id}`}>{s.billNo}</Link></td>
                <td className="text-xs">{formatDateTime(s.createdAt)}</td>
                <td>{s.counter.name}</td>
                <td>{s.user.fullName}</td>
                <td>{s.customer?.name}</td>
                <td className="num">{s._count.lines}</td>
                <td className="num">{formatAmount(s.totalPaisa)}</td>
                <td className="space-x-1 text-right">
                  {s._count.returns > 0 && <span className="badge badge-amber">Returned</span>}
                  {s.creditPaisa > 0 && <span className="badge badge-gray">Udhaar</span>}
                  <Link className="btn btn-sm" href={`/receipt/${s.id}?print=1&copy=1`} target="_blank">Reprint</Link>
                </td>
              </tr>
            ))}
            {sales.length === 0 && <tr><td colSpan={8} className="py-6 text-center text-slate-500">No bills found.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
