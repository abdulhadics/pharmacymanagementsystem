"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatAmount } from "@/lib/domain/money";
import { formatExpiry } from "@/lib/domain/dates";
import { createReturnAction } from "../actions";

interface Item {
  allocationId: number;
  medicine: string;
  batchNo: string;
  expiryDate: string;
  baseUnitName: string;
  remaining: number;
  netPerBasePaisa: number;
}

/** Return against the original bill (FR-POS-08). Quantities are in the smallest unit, so loose tablets can come back (FR-LSE-07). */
export default function ReturnForm({ saleId, items, hasCustomer, hadCredit }: { saleId: number; items: Item[]; hasCustomer: boolean; hadCredit: boolean }) {
  const router = useRouter();
  const [qty, setQty] = useState<Record<number, string>>({});
  const [method, setMethod] = useState<"CASH" | "CARD" | "CUSTOMER_ACCOUNT">(hadCredit && hasCustomer ? "CUSTOMER_ACCOUNT" : "CASH");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const chosen = items.map((i) => ({ ...i, q: Math.max(0, Math.min(i.remaining, Math.floor(Number(qty[i.allocationId] || 0)))) })).filter((i) => i.q > 0);
  const estimate = chosen.reduce((s, i) => s + Math.round(i.q * i.netPerBasePaisa), 0);

  const submit = async () => {
    setError(null);
    if (!chosen.length) return setError("Enter how many to return for at least one item");
    if (!window.confirm(`Return ${chosen.length} item(s) for about Rs ${formatAmount(estimate)}?`)) return;
    setBusy(true);
    const r = await createReturnAction({ saleId, items: chosen.map((c) => ({ allocationId: c.allocationId, quantityBase: c.q })), refundMethod: method, note });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    window.open(`/receipt/return/${r.data!.returnId}?print=1`, "_blank");
    setQty({});
    router.refresh();
  };

  if (items.every((i) => i.remaining === 0)) return <p className="text-sm text-slate-500">Everything on this bill has been returned.</p>;
  return (
    <div className="space-y-2">
      <table className="table">
        <thead><tr><th>Medicine</th><th>Batch</th><th className="num">Can return</th><th className="w-32">Return qty</th></tr></thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.allocationId}>
              <td>{i.medicine}</td>
              <td className="text-xs">{i.batchNo} · {formatExpiry(i.expiryDate)}</td>
              <td className="num">{i.remaining} {i.baseUnitName}</td>
              <td><input type="number" min={0} max={i.remaining} className="input py-1 text-right" disabled={i.remaining === 0} value={qty[i.allocationId] ?? ""} onChange={(e) => setQty({ ...qty, [i.allocationId]: e.target.value })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap items-end gap-2">
        <div><label className="label">Refund as</label>
          <select className="input" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
            <option value="CASH">Cash</option>
            <option value="CARD">Card</option>
            {hasCustomer && <option value="CUSTOMER_ACCOUNT">Credit to customer account (udhaar)</option>}
          </select></div>
        <div className="flex-1"><label className="label">Reason / note</label><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></div>
        <button className="btn btn-danger" onClick={submit} disabled={busy}>{busy ? "Saving…" : `Process return${estimate ? ` (≈ Rs ${formatAmount(estimate)})` : ""}`}</button>
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
