import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { getReceipt } from "@/server/services/sales";
import { formatAmount } from "@/lib/domain/money";
import { formatDateTime, formatExpiry } from "@/lib/domain/dates";
import { can } from "@/lib/permissions";
import ReturnForm from "./ReturnForm";

export const dynamic = "force-dynamic";

export default async function SaleDetail({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePage("pos.reprint");
  const id = Number((await params).id);
  const r = await getReceipt(prisma, id);
  if (!r) notFound();
  const s = r.sale;
  const returns = await prisma.salesReturn.findMany({ where: { saleId: id }, orderBy: { id: "asc" } });
  const items = s.lines.flatMap((l) =>
    l.batches.map((b) => ({
      allocationId: b.allocationId,
      medicine: l.medicine,
      batchNo: b.batchNo,
      expiryDate: b.expiryDate,
      baseUnitName: l.baseUnitName,
      remaining: b.quantityBase - b.returnedBase,
      netPerBasePaisa: l.netPaisa / l.quantityBase,
    })),
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="page-title">Bill {s.billNo}</h1>
          <p className="text-sm text-slate-500">{formatDateTime(s.createdAt)} · {s.counter} · {s.cashier}{s.customer && <> · <Link className="link" href={`/customers/${s.customer.id}`}>{s.customer.name}</Link></>}</p>
        </div>
        <Link className="btn btn-primary" href={`/receipt/${s.id}?print=1&copy=1`} target="_blank">Reprint receipt</Link>
      </div>
      <div className="card p-0">
        <table className="table">
          <thead><tr><th>Medicine</th><th>Qty</th><th className="num">Price</th><th className="num">Discount</th><th className="num">Amount</th><th>Batches</th></tr></thead>
          <tbody>
            {s.lines.map((l) => (
              <tr key={l.id}>
                <td>{l.medicine}</td>
                <td>{l.quantity} {l.unitName}</td>
                <td className="num">{formatAmount(l.unitPricePaisa)}</td>
                <td className="num">{formatAmount(l.discountPaisa)}</td>
                <td className="num">{formatAmount(l.totalPaisa)}</td>
                <td className="text-xs">{l.batches.map((b) => `${b.batchNo} (${formatExpiry(b.expiryDate)}) ×${b.quantityBase}${b.returnedBase ? `, ${b.returnedBase} returned` : ""}`).join("; ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="grid gap-1 p-4 text-sm md:grid-cols-4">
          <div>Subtotal: <b>{formatAmount(s.subtotalPaisa)}</b></div>
          <div>Discount: <b>{formatAmount(s.itemDiscountPaisa + s.billDiscountPaisa)}</b></div>
          <div>Total: <b>{formatAmount(s.totalPaisa)}</b></div>
          <div>Cash {formatAmount(s.cashPaisa)} · Card {formatAmount(s.cardPaisa)} · Udhaar {formatAmount(s.creditPaisa)}</div>
        </div>
      </div>
      {returns.length > 0 && (
        <div className="card">
          <h2 className="mb-2 font-semibold">Returns on this bill</h2>
          {returns.map((rt) => (
            <div key={rt.id} className="flex justify-between text-sm">
              <span>{rt.returnNo} · {formatDateTime(rt.createdAt)} · {rt.refundMethod.replace("_", " ").toLowerCase()}</span>
              <span>Rs {formatAmount(rt.totalPaisa)} <Link className="link ml-2" href={`/receipt/return/${rt.id}`} target="_blank">Receipt</Link></span>
            </div>
          ))}
        </div>
      )}
      {can(user.role, "pos.return") && (
        <div className="card">
          <h2 className="mb-2 font-semibold">Return items</h2>
          {user.counterId ? (
            <ReturnForm saleId={s.id} items={items} hasCustomer={!!s.customer} hadCredit={s.creditPaisa > 0} />
          ) : (
            <p className="text-sm text-slate-500">Sign in at a counter to process returns (each return records its counter).</p>
          )}
        </div>
      )}
    </div>
  );
}
