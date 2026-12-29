import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { reorderSuggestions, stockAlerts, stockValuation } from "@/server/services/stock";
import { formatAmount } from "@/lib/domain/money";
import { formatDateTime, formatExpiry } from "@/lib/domain/dates";

export const dynamic = "force-dynamic";

const TABS = [
  { key: "all", label: "All stock" },
  { key: "low", label: "Low stock" },
  { key: "expiry", label: "Near expiry" },
  { key: "expired", label: "Expired" },
  { key: "reorder", label: "Reorder list" },
  { key: "adjustments", label: "Adjustments" },
];

/** Stock overview with colour-coded alerts (FR-INV-05/06, FR-PUR-06, SRS 4.1: red expired, amber near-expiry/low). */
export default async function StockPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  await requirePage("stock.view");
  const { tab = "all", q } = await searchParams;
  const alerts = await stockAlerts(prisma);
  const counts: Record<string, number> = { low: alerts.lowStock.length, expiry: alerts.nearExpiry.length, expired: alerts.expired.length };
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h1 className="page-title">Stock</h1>
        <Link href="/reports/stock" className="btn">Stock report / export</Link>
      </div>
      <div className="flex flex-wrap gap-1 border-b border-slate-200">
        {TABS.map((t) => (
          <Link key={t.key} href={`/stock?tab=${t.key}`} className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${tab === t.key ? "border-brand-700 font-semibold text-brand-800" : "border-transparent text-slate-600"}`}>
            {t.label}
            {counts[t.key] ? <span className={`badge ml-1 ${t.key === "expired" ? "badge-red" : "badge-amber"}`}>{counts[t.key]}</span> : null}
          </Link>
        ))}
      </div>
      {tab === "all" && <AllStock q={q} />}
      {tab === "low" && (
        <table className="table card p-0">
          <thead><tr><th>Medicine</th><th className="num">Sellable</th><th className="num">Reorder level</th></tr></thead>
          <tbody>
            {alerts.lowStock.map((m) => <tr key={m.id}><td><Link className="link" href={`/medicines/${m.id}`}>{m.brandName} {m.strength}</Link></td><td className="num text-amber-700">{m.sellable}</td><td className="num">{m.reorderLevel}</td></tr>)}
            {alerts.lowStock.length === 0 && <tr><td colSpan={3} className="py-4 text-center text-slate-500">Nothing is low.</td></tr>}
          </tbody>
        </table>
      )}
      {(tab === "expiry" || tab === "expired") && (
        <div className="card p-0">
          {tab === "expired" && <p className="p-3 text-sm text-red-800">These batches can no longer be sold. Return them to the supplier (Purchases → Return) or remove them with a stock adjustment.</p>}
          <table className="table">
            <thead><tr><th>Medicine</th><th>Batch</th><th>Expiry</th><th>Stock</th><th className="num">Value at cost</th></tr></thead>
            <tbody>
              {(tab === "expiry" ? alerts.nearExpiry : alerts.expired).map((b) => (
                <tr key={b.batchId} className={tab === "expired" ? "bg-red-50" : "bg-amber-50/50"}>
                  <td><Link className="link" href={`/medicines/${b.medicineId}`}>{b.medicine}</Link></td>
                  <td>{b.batchNo}</td>
                  <td><span className={`badge ${tab === "expired" ? "badge-red" : "badge-amber"}`}>{formatExpiry(b.expiryDate)}</span></td>
                  <td>{b.quantityText}</td>
                  <td className="num">{formatAmount(b.valuePaisa)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {tab === "expiry" && <p className="p-3 text-xs text-slate-500">Window: {alerts.nearExpiryDays} days (change in Settings).</p>}
        </div>
      )}
      {tab === "reorder" && <Reorder />}
      {tab === "adjustments" && <Adjustments />}
    </div>
  );
}

async function AllStock({ q }: { q?: string }) {
  const rows = await stockValuation(prisma, q);
  const total = rows.reduce((s, r) => s + r.valuePaisa, 0);
  return (
    <div className="space-y-2">
      <form className="flex gap-2"><input name="q" defaultValue={q} className="input max-w-sm" placeholder="Filter by name" /><input type="hidden" name="tab" value="all" /><button className="btn">Filter</button></form>
      <div className="card p-0">
        <table className="table">
          <thead><tr><th>Medicine</th><th>Stock</th><th className="num">Value at cost</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><Link className="link" href={`/medicines/${r.id}`}>{r.medicine}</Link><div className="text-xs text-slate-500">{r.genericName}</div></td>
                <td>{r.quantityText || "0"}</td>
                <td className="num">{formatAmount(r.valuePaisa)}</td>
                <td className="space-x-1">
                  {r.expiredQuantity > 0 && <span className="badge badge-red">Expired stock</span>}
                  {r.nearExpiry && <span className="badge badge-amber">Near expiry</span>}
                  {r.low && <span className="badge badge-amber">Low</span>}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr className="font-semibold"><td>Total</td><td></td><td className="num">{formatAmount(total)}</td><td></td></tr></tfoot>
        </table>
      </div>
    </div>
  );
}

async function Reorder() {
  const rows = await reorderSuggestions(prisma);
  return (
    <div className="card p-0">
      <p className="p-3 text-sm text-slate-600">Suggested order to bring each low item up to twice its reorder level (FR-PUR-06).</p>
      <table className="table">
        <thead><tr><th>Medicine</th><th>In stock</th><th>Reorder level</th><th>Suggest</th><th>Last supplier</th><th className="num">Last cost</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.medicineId}>
              <td><Link className="link" href={`/medicines/${r.medicineId}`}>{r.medicine}</Link></td>
              <td>{r.inStockText || "0"}</td>
              <td>{r.reorderLevelText}</td>
              <td className="font-semibold">{r.suggestText}</td>
              <td>{r.lastSupplier}</td>
              <td className="num">{r.lastCostPaisa != null ? `${formatAmount(r.lastCostPaisa)} / ${r.lastCostUnit}` : ""}</td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={6} className="py-4 text-center text-slate-500">Nothing to reorder.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

async function Adjustments() {
  const rows = await prisma.stockAdjustment.findMany({ orderBy: { id: "desc" }, take: 100 });
  const batches = await prisma.batch.findMany({ where: { id: { in: rows.map((r) => r.batchId) } }, include: { medicine: true } });
  const users = await prisma.user.findMany({ select: { id: true, fullName: true } });
  return (
    <div className="card p-0">
      <table className="table">
        <thead><tr><th>When</th><th>Medicine</th><th>Batch</th><th className="num">Change</th><th>Reason</th><th>Note</th><th>By</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const b = batches.find((x) => x.id === r.batchId);
            return (
              <tr key={r.id}>
                <td className="text-xs">{formatDateTime(r.createdAt)}</td>
                <td>{b?.medicine.brandName} {b?.medicine.strength}</td>
                <td>{b?.batchNo}</td>
                <td className={`num ${r.quantityChange < 0 ? "text-red-700" : "text-green-700"}`}>{r.quantityChange} {b?.medicine.baseUnitName}</td>
                <td>{r.reason.replace("_", " ").toLowerCase()}</td>
                <td className="text-xs">{r.note}</td>
                <td className="text-xs">{users.find((u) => u.id === r.userId)?.fullName}</td>
              </tr>
            );
          })}
          {rows.length === 0 && <tr><td colSpan={7} className="py-4 text-center text-slate-500">No adjustments yet. Make one from a medicine&apos;s page.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
