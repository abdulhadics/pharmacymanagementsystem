import Link from "next/link";
import { requirePage } from "@/server/session";
import { REPORTS } from "@/server/services/reports";
import { can } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function ReportsIndex() {
  const user = await requirePage("reports.sales");
  const groups = ["Sales", "Profit", "Stock", "Suppliers", "Customers"] as const;
  return (
    <div className="space-y-3">
      <h1 className="page-title">Reports</h1>
      <p className="text-sm text-slate-500">Every report can be printed and exported to PDF, Excel and CSV.</p>
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {groups.map((g) => {
          const items = REPORTS.filter((r) => r.group === g && can(user.role, r.permission));
          if (!items.length) return null;
          return (
            <div key={g} className="card">
              <h2 className="mb-2 font-semibold">{g}</h2>
              <ul className="space-y-1 text-sm">
                {items.map((r) => <li key={r.key}><Link className="link" href={`/reports/${r.key}`}>{r.title}</Link></li>)}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}
