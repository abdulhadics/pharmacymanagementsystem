import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { getReceipt } from "@/server/services/sales";
import { formatAmount } from "@/lib/domain/money";
import { formatDateTime, formatExpiry } from "@/lib/domain/dates";
import { ReceiptHeader, ReceiptShell } from "@/components/Receipt";
import PrintButton from "@/components/PrintButton";

export const dynamic = "force-dynamic";

/** Sale receipt (FR-POS-05, FR-LSE-06, FR-CUS-08). Any past bill can be reprinted (FR-POS-09). */
export default async function ReceiptPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ print?: string; frame?: string; copy?: string }> }) {
  await requirePage("pos.reprint");
  const { id } = await params;
  const sp = await searchParams;
  const r = await getReceipt(prisma, Number(id));
  if (!r) notFound();
  const { sale, settings } = r;
  return (
    <ReceiptShell widthMm={sale.receiptWidthMm}>
      {!sp.frame && (
        <div className="no-print mb-3 flex gap-2">
          <PrintButton auto={sp.print === "1"} />
          <Link href="/sales" className="btn">Back</Link>
        </div>
      )}
      <ReceiptHeader s={settings} />
      <hr />
      <table>
        <tbody>
          <tr><td>Bill: <b>{sale.billNo}</b></td><td className="r">{sale.counter}</td></tr>
          <tr><td colSpan={2}>{formatDateTime(sale.createdAt)}</td></tr>
          <tr><td colSpan={2}>Cashier: {sale.cashier}</td></tr>
          {sale.customer && <tr><td colSpan={2}>Customer: {sale.customer.name} {sale.customer.phone}</td></tr>}
          {sp.copy && <tr><td colSpan={2} className="c"><b>** DUPLICATE COPY **</b></td></tr>}
        </tbody>
      </table>
      <hr />
      <table>
        <tbody>
          {sale.lines.map((l) => (
            <tr key={l.id}>
              <td colSpan={2}>
                <div><b>{l.medicine}</b></div>
                <table>
                  <tbody>
                    <tr>
                      <td>{l.quantity} {l.unitName} x {formatAmount(l.unitPricePaisa)}</td>
                      <td className="r">{formatAmount(l.quantity * l.unitPricePaisa)}</td>
                    </tr>
                    {l.discountPaisa > 0 && (
                      <tr><td>  Discount</td><td className="r">-{formatAmount(l.discountPaisa)}</td></tr>
                    )}
                    {l.batches.map((b) => (
                      <tr key={b.allocationId}><td colSpan={2} style={{ fontSize: "0.85em" }}>  Batch {b.batchNo} Exp {formatExpiry(b.expiryDate)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <hr />
      <table>
        <tbody>
          <tr><td>Subtotal</td><td className="r">{formatAmount(sale.subtotalPaisa)}</td></tr>
          {sale.itemDiscountPaisa + sale.billDiscountPaisa > 0 && (
            <tr><td>Discount</td><td className="r">-{formatAmount(sale.itemDiscountPaisa + sale.billDiscountPaisa)}</td></tr>
          )}
          <tr className="big"><td>TOTAL Rs</td><td className="r">{formatAmount(sale.totalPaisa)}</td></tr>
          {sale.cardPaisa > 0 && <tr><td>Card</td><td className="r">{formatAmount(sale.cardPaisa)}</td></tr>}
          {sale.cashPaisa > 0 && <tr><td>Cash received</td><td className="r">{formatAmount(sale.tenderedPaisa)}</td></tr>}
          {sale.changePaisa > 0 && <tr><td>Change</td><td className="r">{formatAmount(sale.changePaisa)}</td></tr>}
          {sale.creditPaisa > 0 && <tr><td>On udhaar</td><td className="r">{formatAmount(sale.creditPaisa)}</td></tr>}
          {sale.customerBalanceAfterPaisa != null && (
            <tr><td><b>Your balance</b></td><td className="r"><b>{formatAmount(sale.customerBalanceAfterPaisa)}</b></td></tr>
          )}
          {sale.returnedPaisa > 0 && <tr><td>Returned later</td><td className="r">-{formatAmount(sale.returnedPaisa)}</td></tr>}
        </tbody>
      </table>
      <hr />
      <div className="c" style={{ whiteSpace: "pre-wrap" }}>{settings.receiptFooter}</div>
    </ReceiptShell>
  );
}
