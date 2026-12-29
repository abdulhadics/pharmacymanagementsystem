import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { getSalesReturn } from "@/server/services/sales";
import { formatAmount } from "@/lib/domain/money";
import { formatDateTime } from "@/lib/domain/dates";
import { ReceiptHeader, ReceiptShell } from "@/components/Receipt";
import PrintButton from "@/components/PrintButton";

export const dynamic = "force-dynamic";

const METHOD = { CASH: "Cash refund", CARD: "Card refund", CUSTOMER_ACCOUNT: "Credited to account" } as const;

export default async function ReturnReceipt({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ print?: string }> }) {
  await requirePage("pos.reprint");
  const r = await getSalesReturn(prisma, Number((await params).id));
  if (!r) notFound();
  const sp = await searchParams;
  return (
    <ReceiptShell widthMm={r.receiptWidthMm}>
      <div className="no-print mb-3 flex gap-2">
        <PrintButton auto={sp.print === "1"} />
        <Link href={`/sales/${r.ret.saleId}`} className="btn">Back</Link>
      </div>
      <ReceiptHeader s={r.settings} />
      <hr />
      <div className="c big">SALES RETURN</div>
      <div>Return: <b>{r.ret.returnNo}</b> · Bill {r.ret.sale.billNo}</div>
      <div>{formatDateTime(r.ret.createdAt)} · {r.counter}</div>
      <div>By: {r.user}</div>
      {r.ret.sale.customer && <div>Customer: {r.ret.sale.customer.name}</div>}
      <hr />
      <table>
        <tbody>
          {r.lines.map((l, i) => (
            <tr key={i}><td>{l.medicine}<br />  {l.quantityText} · Batch {l.batchNo}</td><td className="r">{formatAmount(l.amountPaisa)}</td></tr>
          ))}
        </tbody>
      </table>
      <hr />
      <table><tbody><tr className="big"><td>{METHOD[r.ret.refundMethod]}</td><td className="r">{formatAmount(r.ret.totalPaisa)}</td></tr></tbody></table>
      {r.ret.note && <div>Note: {r.ret.note}</div>}
    </ReceiptShell>
  );
}
