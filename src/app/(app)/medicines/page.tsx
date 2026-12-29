import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { listMedicines } from "@/server/services/medicines";
import { formatAmount } from "@/lib/domain/money";
import { formatExpiry } from "@/lib/domain/dates";
import { can } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function MedicinesPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; inactive?: string }> }) {
  const user = await requirePage("medicines.view");
  const sp = await searchParams;
  const page = Number(sp.page ?? 1);
  const data = await listMedicines(prisma, { q: sp.q, page, includeInactive: sp.inactive === "1" });
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const qs = (p: number) => `?${new URLSearchParams({ ...(sp.q ? { q: sp.q } : {}), ...(sp.inactive ? { inactive: sp.inactive } : {}), page: String(p) })}`;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="page-title">Medicines <span className="text-sm font-normal text-slate-500">({data.total})</span></h1>
        <div className="flex gap-2">
          {can(user.role, "import.run") && <Link href="/settings/import" className="btn">Import from Excel</Link>}
          {can(user.role, "medicines.edit") && <Link href="/medicines/new" className="btn btn-primary">+ New medicine</Link>}
        </div>
      </div>
      <form className="flex gap-2">
        <input name="q" defaultValue={sp.q} className="input max-w-md" placeholder="Search brand, generic, company or barcode" autoFocus />
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="inactive" value="1" defaultChecked={sp.inactive === "1"} /> show inactive</label>
        <button className="btn">Search</button>
      </form>
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr><th>Medicine</th><th>Generic</th><th>Category</th><th>Prices</th><th>Stock</th><th>Next expiry</th><th>Status</th></tr>
          </thead>
          <tbody>
            {data.rows.map((m) => (
              <tr key={m.id}>
                <td><Link className="link font-medium" href={`/medicines/${m.id}`}>{m.brandName} {m.strength}</Link><div className="text-xs text-slate-500">{m.form} {m.manufacturer && `· ${m.manufacturer}`}</div></td>
                <td className="text-xs">{m.genericName}</td>
                <td className="text-xs">{m.category}</td>
                <td className="text-xs">{m.units.map((u) => `${u.name} ${formatAmount(u.pricePaisa)}`).join(" · ")}</td>
                <td className="text-xs">{m.totalText || "0"}</td>
                <td className="text-xs">{m.nearestExpiry ? formatExpiry(m.nearestExpiry) : "-"}</td>
                <td className="space-x-1">
                  {!m.active && <span className="badge badge-gray">Inactive</span>}
                  {m.expiredStock && <span className="badge badge-red">Expired stock</span>}
                  {m.nearExpiry && <span className="badge badge-amber">Near expiry</span>}
                  {m.lowStock && m.reorderLevel > 0 && <span className="badge badge-amber">Low</span>}
                  {!m.allowLooseSale && <span className="badge badge-gray">No loose</span>}
                </td>
              </tr>
            ))}
            {data.rows.length === 0 && <tr><td colSpan={7} className="py-6 text-center text-slate-500">No medicines found.</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center gap-2 text-sm">
          {page > 1 && <Link className="btn btn-sm" href={qs(page - 1)}>Previous</Link>}
          <span>Page {page} of {pages}</span>
          {page < pages && <Link className="btn btn-sm" href={qs(page + 1)}>Next</Link>}
        </div>
      )}
    </div>
  );
}
