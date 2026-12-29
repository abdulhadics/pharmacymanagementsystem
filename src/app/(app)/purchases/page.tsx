import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { formatAmount } from "@/lib/domain/money";
import { dateToKey, formatDateKey, formatDateTime } from "@/lib/domain/dates";

export const dynamic = "force-dynamic";

export default async function PurchasesPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requirePage("purchases.manage");
  const { q } = await searchParams;
  const purchases = await prisma.purchase.findMany({
    where: q ? { OR: [{ invoiceNo: { contains: q, mode: "insensitive" } }, { supplier: { name: { contains: q, mode: "insensitive" } } }] } : {},
    include: { supplier: true, _count: { select: { lines: true } } },
    orderBy: { id: "desc" },
    take: 100,
  });
  const returns = await prisma.purchaseReturn.findMany({ orderBy: { id: "desc" }, take: 10 });
  const suppliers = await prisma.supplier.findMany({ select: { id: true, name: true } });
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h1 className="page-title">Purchases</h1>
        <div className="flex gap-2">
          <Link className="btn" href="/stock?tab=reorder">Reorder list</Link>
          <Link className="btn btn-primary" href="/purchases/new">+ Receive purchase</Link>
        </div>
      </div>
      <form className="flex gap-2"><input name="q" defaultValue={q} className="input max-w-sm" placeholder="Invoice no or supplier" /><button className="btn">Search</button></form>
      <div className="card p-0">
        <table className="table">
          <thead><tr><th>Invoice</th><th>Date</th><th>Supplier</th><th className="num">Lines</th><th className="num">Total</th></tr></thead>
          <tbody>
            {purchases.map((p) => (
              <tr key={p.id}>
                <td><Link className="link font-medium" href={`/purchases/${p.id}`}>{p.invoiceNo}</Link></td>
                <td>{formatDateKey(dateToKey(p.invoiceDate))}</td>
                <td>{p.supplier.name}</td>
                <td className="num">{p._count.lines}</td>
                <td className="num">{formatAmount(p.totalPaisa)}</td>
              </tr>
            ))}
            {purchases.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-slate-500">No purchases yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {returns.length > 0 && (
        <div className="card">
          <h2 className="mb-2 font-semibold">Recent purchase returns</h2>
          {returns.map((r) => (
            <div key={r.id} className="flex justify-between text-sm">
              <span>{r.returnNo} · {suppliers.find((s) => s.id === r.supplierId)?.name} · {formatDateTime(r.createdAt)}</span>
              <span>Rs {formatAmount(r.totalPaisa)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
