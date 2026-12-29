import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { getPurchase } from "@/server/services/purchases";
import { formatAmount } from "@/lib/domain/money";
import { dateToKey, formatDateKey, formatDateTime, formatExpiry } from "@/lib/domain/dates";
import PurchaseReturnForm from "../PurchaseReturnForm";

export const dynamic = "force-dynamic";

export default async function PurchaseDetail({ params }: { params: Promise<{ id: string }> }) {
  await requirePage("purchases.manage");
  const d = await getPurchase(prisma, Number((await params).id));
  if (!d) notFound();
  const p = d.purchase;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="page-title">Invoice {p.invoiceNo}</h1>
        <p className="text-sm text-slate-500"><Link className="link" href={`/suppliers/${p.supplierId}`}>{p.supplier.name}</Link> · {formatDateKey(dateToKey(p.invoiceDate))} · entered {formatDateTime(p.createdAt)}{p.note && ` · ${p.note}`}</p>
      </div>
      <div className="card p-0">
        <table className="table">
          <thead><tr><th>Medicine</th><th>Batch</th><th>Expiry</th><th className="num">Qty</th><th className="num">Bonus</th><th className="num">Cost</th><th className="num">Amount</th><th>Batch stock now</th></tr></thead>
          <tbody>
            {d.lines.map((l) => (
              <tr key={l.id}>
                <td>{l.medicineName}</td>
                <td>{l.batchNo}</td>
                <td>{formatExpiry(l.expiryDate)}</td>
                <td className="num">{l.quantity} {l.unitName}</td>
                <td className="num">{l.bonusQuantity || ""}</td>
                <td className="num">{formatAmount(l.unitCostPaisa)}</td>
                <td className="num">{formatAmount(l.lineTotalPaisa)}</td>
                <td className="text-xs">{l.batchQuantityText || "0"}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr className="font-semibold"><td colSpan={6}>Total</td><td className="num">{formatAmount(p.totalPaisa)}</td><td></td></tr></tfoot>
        </table>
      </div>
      {p.returns.length > 0 && (
        <div className="card text-sm">
          <h2 className="mb-1 font-semibold">Returns against this invoice</h2>
          {p.returns.map((r) => <div key={r.id}>{r.returnNo} · {formatDateTime(r.createdAt)} · Rs {formatAmount(r.totalPaisa)} {r.note && `· ${r.note}`}</div>)}
        </div>
      )}
      <div className="card">
        <h2 className="mb-2 font-semibold">Return to supplier</h2>
        <PurchaseReturnForm
          supplierId={p.supplierId}
          purchaseId={p.id}
          candidates={d.lines.filter((l) => l.batchQuantity > 0).map((l) => ({
            batchId: l.batchId, medicine: l.medicineName, batchNo: l.batchNo, expiryDate: l.expiryDate, inStock: l.batchQuantity, baseUnitName: l.baseUnitName, unitCostBasePaisa: l.unitCostBasePaisa,
          }))}
        />
      </div>
    </div>
  );
}
