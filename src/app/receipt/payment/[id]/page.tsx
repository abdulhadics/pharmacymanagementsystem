import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { getPaymentReceipt } from "@/server/services/customers";
import { formatAmount } from "@/lib/domain/money";
import { formatDateTime } from "@/lib/domain/dates";
import { ReceiptHeader, ReceiptShell } from "@/components/Receipt";
import PrintButton from "@/components/PrintButton";

export const dynamic = "force-dynamic";

/** Payment receipt for udhaar payments (FR-CUS-03). */
export default async function PaymentReceipt({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ print?: string }> }) {
  await requirePage("customers.view");
  const r = await getPaymentReceipt(prisma, Number((await params).id));
  if (!r) notFound();
  const sp = await searchParams;
  return (
    <ReceiptShell widthMm={r.receiptWidthMm}>
      <div className="no-print mb-3 flex gap-2">
        <PrintButton auto={sp.print === "1"} />
        <Link href={`/customers/${r.customer.id}`} className="btn">Back</Link>
      </div>
      <ReceiptHeader s={r.settings} />
      <hr />
      <div className="c big">PAYMENT RECEIPT</div>
      <div>Receipt: <b>{r.payment.receiptNo}</b></div>
      <div>{formatDateTime(r.payment.createdAt)}{r.counter && ` · ${r.counter}`}</div>
      <div>Received by: {r.user}</div>
      <hr />
      <div>Customer: <b>{r.customer.name}</b> {r.customer.phone}</div>
      <table>
        <tbody>
          <tr className="big"><td>Amount ({r.payment.method.toLowerCase()})</td><td className="r">{formatAmount(r.payment.amountPaisa)}</td></tr>
          <tr><td><b>Balance now</b></td><td className="r"><b>{formatAmount(r.balanceAfterPaisa)}</b></td></tr>
        </tbody>
      </table>
      <hr />
      <div className="c">Thank you</div>
    </ReceiptShell>
  );
}
