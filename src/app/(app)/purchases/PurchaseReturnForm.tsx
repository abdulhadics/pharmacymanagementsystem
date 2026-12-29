"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatAmount, parseRupees } from "@/lib/domain/money";
import { formatExpiry } from "@/lib/domain/dates";
import { purchaseReturnAction } from "./actions";

export interface ReturnCandidate {
  batchId: number;
  medicine: string;
  batchNo: string;
  expiryDate: string;
  inStock: number;
  baseUnitName: string;
  unitCostBasePaisa: number;
}

/** Return stock to the supplier (FR-PUR-04): reduces stock and what we owe the supplier. */
export default function PurchaseReturnForm({ supplierId, purchaseId, candidates }: { supplierId: number; purchaseId: number | null; candidates: ReturnCandidate[] }) {
  const router = useRouter();
  const [qty, setQty] = useState<Record<number, string>>({});
  const [amount, setAmount] = useState<Record<number, string>>({});
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const lines = candidates
    .map((c) => {
      const q = Math.floor(Number(qty[c.batchId] || 0));
      if (q <= 0) return null;
      let amt = Math.round(q * c.unitCostBasePaisa);
      try {
        if (amount[c.batchId]) amt = parseRupees(amount[c.batchId]);
      } catch {}
      return { batchId: c.batchId, quantityBase: q, amountPaisa: amt };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  const total = lines.reduce((s, l) => s + l.amountPaisa, 0);

  const submit = async () => {
    if (!lines.length) return setMsg({ ok: false, text: "Enter a quantity to return" });
    if (!window.confirm(`Return stock to the supplier for Rs ${formatAmount(total)}?`)) return;
    setBusy(true);
    const r = await purchaseReturnAction({ supplierId, purchaseId, note, lines });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    setMsg({ ok: true, text: `Saved return ${r.data!.returnNo}` });
    setQty({});
    setAmount({});
    router.refresh();
  };

  if (!candidates.length) return <p className="text-sm text-slate-500">No stock to return.</p>;
  return (
    <div className="space-y-2">
      <table className="table">
        <thead><tr><th>Medicine</th><th>Batch</th><th className="num">In stock</th><th className="w-28">Return qty</th><th className="w-32">Credit amount (Rs)</th></tr></thead>
        <tbody>
          {candidates.map((c) => (
            <tr key={c.batchId}>
              <td>{c.medicine}</td>
              <td className="text-xs">{c.batchNo} · {formatExpiry(c.expiryDate)}</td>
              <td className="num">{c.inStock} {c.baseUnitName}</td>
              <td><input type="number" min={0} max={c.inStock} className="input py-1 text-right" value={qty[c.batchId] ?? ""} onChange={(e) => setQty({ ...qty, [c.batchId]: e.target.value })} /></td>
              <td><input className="input py-1 text-right" placeholder={qty[c.batchId] ? formatAmount(Math.round(Number(qty[c.batchId]) * c.unitCostBasePaisa)).replace(/,/g, "") : "auto"} value={amount[c.batchId] ?? ""} onChange={(e) => setAmount({ ...amount, [c.batchId]: e.target.value })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-end gap-2">
        <div className="flex-1"><label className="label">Note</label><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Expired / damaged / wrong item" /></div>
        <button className="btn btn-danger" disabled={busy} onClick={submit}>{busy ? "Saving…" : `Return (Rs ${formatAmount(total)})`}</button>
      </div>
      {msg && <p className={`text-sm ${msg.ok ? "text-green-700" : "text-red-700"}`}>{msg.text}</p>}
    </div>
  );
}
