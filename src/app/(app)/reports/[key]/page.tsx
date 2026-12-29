import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { REPORTS } from "@/server/services/reports";
import { readReportParams } from "@/server/report-params";
import { getSettings } from "@/server/services/common";
import { can } from "@/lib/permissions";
import ReportTable from "@/components/ReportTable";
import PrintButton from "@/components/PrintButton";

export const dynamic = "force-dynamic";

export default async function ReportPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { key } = await params;
  const def = REPORTS.find((r) => r.key === key);
  if (!def) notFound();
  const user = await requirePage();
  if (!can(user.role, def.permission)) redirect("/not-allowed");
  const sp = await searchParams;
  const p = readReportParams((k) => sp[k]);
  const [result, settings, counters, users] = await Promise.all([
    def.run(prisma, p),
    getSettings(prisma),
    prisma.counter.findMany({ orderBy: { name: "asc" } }),
    prisma.user.findMany({ orderBy: { fullName: "asc" }, select: { id: true, fullName: true } }),
  ]);
  const query = new URLSearchParams({ from: p.from, to: p.to, ...(p.counterId ? { counterId: String(p.counterId) } : {}), ...(p.userId ? { userId: String(p.userId) } : {}) }).toString();
  return (
    <div className="space-y-3">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Link href="/reports" className="text-sm text-slate-500">Reports /</Link>
          <h1 className="page-title">{def.title}</h1>
        </div>
        <div className="flex gap-2">
          <PrintButton />
          <a className="btn" href={`/api/reports/${def.key}?${query}&format=pdf`}>PDF</a>
          <a className="btn" href={`/api/reports/${def.key}?${query}&format=xlsx`}>Excel</a>
          <a className="btn" href={`/api/reports/${def.key}?${query}&format=csv`}>CSV</a>
        </div>
      </div>
      {def.usesDates && (
        <form className="no-print card flex flex-wrap items-end gap-2 py-3">
          <div><label className="label">From</label><input type="date" name="from" defaultValue={p.from} className="input" /></div>
          <div><label className="label">To</label><input type="date" name="to" defaultValue={p.to} className="input" /></div>
          {def.usesCounterUser && (
            <>
              <div><label className="label">Counter</label><select name="counterId" defaultValue={p.counterId ?? ""} className="input"><option value="">All</option>{counters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
              <div><label className="label">User</label><select name="userId" defaultValue={p.userId ?? ""} className="input"><option value="">All</option>{users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}</select></div>
            </>
          )}
          <button className="btn btn-primary">Show</button>
          <div className="ml-auto flex gap-1 text-xs">
            <Link className="btn btn-sm" href="?preset=today">Today</Link>
            <Link className="btn btn-sm" href="?preset=7d">Last 7 days</Link>
            <Link className="btn btn-sm" href="?preset=30d">Last 30 days</Link>
            <Link className="btn btn-sm" href="?preset=month">This month</Link>
          </div>
        </form>
      )}
      <div className="card">
        <div className="mb-2 hidden print:block">
          <div className="text-lg font-bold">{settings.pharmacyName}</div>
          <div className="font-semibold">{result.title}</div>
        </div>
        <p className="mb-2 text-sm text-slate-500">{result.subtitle}</p>
        <ReportTable columns={result.columns} rows={result.rows} totals={result.totals} />
      </div>
    </div>
  );
}
