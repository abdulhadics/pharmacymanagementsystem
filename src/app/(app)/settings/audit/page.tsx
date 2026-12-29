import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { dayRangeToInstants, formatDateTime, todayKey, addDays } from "@/lib/domain/dates";
import SettingsNav from "../SettingsNav";

export const dynamic = "force-dynamic";

/** Audit log (FR-AUTH-06): logins, logouts, price changes, stock adjustments, returns, deactivations and more. */
export default async function AuditPage({ searchParams }: { searchParams: Promise<{ action?: string; from?: string; to?: string }> }) {
  await requirePage("audit.view");
  const sp = await searchParams;
  const to = sp.to || todayKey();
  const from = sp.from || addDays(to, -6);
  const range = dayRangeToInstants(from, to);
  const [rows, actions] = await Promise.all([
    prisma.auditLog.findMany({
      where: { createdAt: { gte: range.gte, lt: range.lt }, ...(sp.action ? { action: sp.action } : {}) },
      include: { user: true },
      orderBy: { id: "desc" },
      take: 500,
    }),
    prisma.auditLog.findMany({ distinct: ["action"], select: { action: true }, orderBy: { action: "asc" } }),
  ]);
  return (
    <div className="space-y-3">
      <h1 className="page-title">Settings</h1>
      <SettingsNav active="/settings/audit" />
      <form className="flex flex-wrap items-end gap-2">
        <div><label className="label">Action</label><select name="action" defaultValue={sp.action ?? ""} className="input"><option value="">All</option>{actions.map((a) => <option key={a.action}>{a.action}</option>)}</select></div>
        <div><label className="label">From</label><input type="date" name="from" defaultValue={from} className="input" /></div>
        <div><label className="label">To</label><input type="date" name="to" defaultValue={to} className="input" /></div>
        <button className="btn">Filter</button>
      </form>
      <div className="card p-0">
        <table className="table">
          <thead><tr><th>When</th><th>User</th><th>Action</th><th>Record</th><th>Details</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap text-xs">{formatDateTime(r.createdAt)}</td>
                <td>{r.user?.fullName ?? "-"}</td>
                <td><span className="badge badge-gray">{r.action}</span></td>
                <td className="text-xs">{r.entity} {r.entityId}</td>
                <td className="max-w-xl truncate font-mono text-[11px] text-slate-600" title={r.details ? JSON.stringify(r.details) : ""}>{r.details ? JSON.stringify(r.details) : ""}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-slate-500">No entries.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
