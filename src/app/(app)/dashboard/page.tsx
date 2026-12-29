import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { dashboardStats } from "@/server/services/reports";
import { formatAmount, formatPKR } from "@/lib/domain/money";
import { formatDateKey, formatDateTime, formatExpiry } from "@/lib/domain/dates";
import { can } from "@/lib/permissions";

export const dynamic = "force-dynamic";

/** Dashboard (FR-REP-01): today's sales, bills, low stock, near expiry and outstanding credit. */
export default async function Dashboard() {
  const user = await requirePage("dashboard.view");
  const s = await dashboardStats(prisma);
  const seeStock = can(user.role, "stock.view");
  const max = Math.max(1, ...s.last7.map((d) => d.net));
  const backupStale = !s.lastBackupAt || Date.now() - s.lastBackupAt.getTime() > 36 * 3600_000;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="page-title">Dashboard</h1>
        <span className="text-sm text-slate-500">{formatDateKey(s.today)}</span>
      </div>

      {user.role === "ADMIN" && backupStale && (
        <div className="rounded bg-amber-50 p-3 text-sm text-amber-900">
          No backup in the last 36 hours. <Link className="link" href="/settings/backup">Open backups</Link>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Today's sales" value={formatPKR(s.salesPaisa - s.returnsPaisa)} sub={s.returnsPaisa ? `after ${formatAmount(s.returnsPaisa)} returns` : undefined} />
        <Stat label="Bills today" value={String(s.bills)} sub={s.byCounter.map((c) => `${c.counter}: ${c.bills}`).join(" · ")} />
        <Stat label="Low stock" value={String(s.lowStockCount)} tone={s.lowStockCount ? "amber" : undefined} href={seeStock ? "/stock?tab=low" : undefined} />
        <Stat label="Near expiry" value={String(s.nearExpiryCount)} sub={s.expiredCount ? `${s.expiredCount} batches expired` : undefined} tone={s.expiredCount ? "red" : s.nearExpiryCount ? "amber" : undefined} href={seeStock ? "/stock?tab=expiry" : undefined} />
        <Stat label="Outstanding udhaar" value={formatPKR(s.outstandingCreditPaisa)} href="/customers?owing=1" />
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <div className="card lg:col-span-2">
          <h2 className="mb-2 font-semibold">Last 7 days (net sales)</h2>
          <div className="flex h-40 items-end gap-2">
            {s.last7.length === 0 && <p className="text-sm text-slate-500">No sales yet.</p>}
            {s.last7.map((d) => (
              <div key={d.day} className="flex flex-1 flex-col items-center gap-1">
                <span className="text-[10px] text-slate-500">{formatAmount(d.net).split(".")[0]}</span>
                <div className="w-full rounded-t bg-brand-600" style={{ height: `${Math.max(2, (d.net / max) * 120)}px` }} />
                <span className="text-[10px] text-slate-500">{d.day.slice(5)}</span>
              </div>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
            <div>Cash today: <b>{formatAmount(s.cashPaisa)}</b></div>
            <div>Card today: <b>{formatAmount(s.cardPaisa)}</b></div>
            <div>Udhaar today: <b>{formatAmount(s.creditPaisa)}</b></div>
          </div>
        </div>
        <div className="card">
          <h2 className="mb-2 font-semibold">Recent bills</h2>
          <table className="table">
            <tbody>
              {s.recent.map((b) => (
                <tr key={b.id}>
                  <td><Link className="link" href={`/sales/${b.id}`}>{b.billNo}</Link><div className="text-xs text-slate-500">{formatDateTime(b.createdAt)} · {b.counter.name}</div></td>
                  <td className="num">{formatAmount(b.totalPaisa)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {seeStock && (
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="card">
            <h2 className="mb-2 font-semibold">Expiring soon</h2>
            <table className="table">
              <tbody>
                {[...s.alerts.expired, ...s.alerts.nearExpiry].slice(0, 8).map((b) => (
                  <tr key={b.batchId}>
                    <td>{b.medicine}<div className="text-xs text-slate-500">Batch {b.batchNo} · {b.quantityText}</div></td>
                    <td className="num"><span className={`badge ${b.expiryDate < s.today ? "badge-red" : "badge-amber"}`}>{b.expiryDate < s.today ? "Expired " : ""}{formatExpiry(b.expiryDate)}</span></td>
                  </tr>
                ))}
                {s.alerts.expired.length + s.alerts.nearExpiry.length === 0 && <tr><td className="text-slate-500">Nothing expiring within {s.alerts.nearExpiryDays} days.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="card">
            <h2 className="mb-2 font-semibold">Low stock</h2>
            <table className="table">
              <tbody>
                {s.alerts.lowStock.slice(0, 8).map((m) => (
                  <tr key={m.id}><td><Link className="link" href={`/medicines/${m.id}`}>{m.brandName} {m.strength}</Link></td><td className="num"><span className="badge badge-amber">{m.sellable} left</span></td></tr>
                ))}
                {s.alerts.lowStock.length === 0 && <tr><td className="text-slate-500">All medicines above reorder level.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, sub, tone, href }: { label: string; value: string; sub?: string; tone?: "red" | "amber"; href?: string }) {
  const body = (
    <div className={`card h-full ${tone === "red" ? "border-red-300 bg-red-50" : tone === "amber" ? "border-amber-300 bg-amber-50" : ""}`}>
      <div className="text-xs font-semibold uppercase text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums">{value}</div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}
