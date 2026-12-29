"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { formatAmount, parseRupees } from "@/lib/domain/money";
import type { PosMedicine } from "@/server/services/medicines";
import { createPurchaseAction } from "./actions";

interface Line {
  key: string;
  med: { id: number; name: string; units: { name: string; factor: number; cost: number | null }[] };
  unitName: string;
  batchNo: string;
  expiry: string;
  quantity: string;
  bonus: string;
  cost: string;
}

/** Purchase entry (FR-PUR-02): supplier invoice with batch, expiry, quantity, bonus and cost for each line. Scanner friendly. */
export default function PurchaseForm({ suppliers, today, unitCosts }: { suppliers: { id: number; name: string }[]; today: string; unitCosts: Record<number, Record<string, number | null>> }) {
  const router = useRouter();
  const [supplierId, setSupplierId] = useState<string>(suppliers[0] ? String(suppliers[0].id) : "");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(today);
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<PosMedicine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const batchRefs = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    if (!q.trim()) return setResults([]);
    const t = setTimeout(async () => {
      const res = await fetch(`/api/medicines/search?q=${encodeURIComponent(q)}`);
      const b = await res.json();
      if (b.ok) setResults(b.results);
    }, 150);
    return () => clearTimeout(t);
  }, [q]);

  const add = (m: PosMedicine) => {
    const units = [...m.allUnits].sort((a, b) => b.factor - a.factor).map((u) => ({ ...u, cost: unitCosts[m.id]?.[u.name] ?? null }));
    const unit = units[0];
    const key = `${m.id}-${Date.now()}`;
    setLines((p) => [...p, { key, med: { id: m.id, name: `${m.brandName} ${m.strength}`.trim(), units }, unitName: unit.name, batchNo: "", expiry: "", quantity: "", bonus: "", cost: unit.cost != null ? formatAmount(unit.cost).replace(/,/g, "") : "" }]);
    setQ("");
    setResults([]);
    setTimeout(() => batchRefs.current[key]?.focus(), 0);
  };
  const set = (i: number, k: keyof Line, v: string) =>
    setLines((p) =>
      p.map((l, j) => {
        if (j !== i) return l;
        const next = { ...l, [k]: v };
        if (k === "unitName") {
          const u = l.med.units.find((x) => x.name === v);
          if (u?.cost != null) next.cost = formatAmount(u.cost).replace(/,/g, "");
        }
        return next;
      }),
    );

  let total = 0;
  for (const l of lines) {
    try {
      total += (Number(l.quantity) || 0) * (l.cost ? parseRupees(l.cost) : 0);
    } catch {}
  }

  const submit = async () => {
    setError(null);
    if (!supplierId) return setError("Choose a supplier");
    if (!lines.length) return setError("Add at least one item");
    let payload;
    try {
      payload = {
        supplierId: Number(supplierId),
        invoiceNo,
        invoiceDate,
        note,
        lines: lines.map((l, i) => {
          if (!l.quantity || Number(l.quantity) <= 0) throw new Error(`Line ${i + 1}: enter quantity`);
          return { medicineId: l.med.id, unitName: l.unitName, batchNo: l.batchNo, expiry: l.expiry, quantity: Number(l.quantity), bonusQuantity: Number(l.bonus || 0), unitCostPaisa: parseRupees(l.cost || "0") };
        }),
      };
    } catch (e) {
      return setError((e as Error).message);
    }
    if (!window.confirm(`Receive invoice ${invoiceNo} for Rs ${formatAmount(total)}? Stock will be added.`)) return;
    setSaving(true);
    const r = await createPurchaseAction(payload);
    setSaving(false);
    if (!r.ok) return setError(r.error);
    router.push(`/purchases/${r.data!.id}`);
  };

  return (
    <div className="space-y-3">
      <div className="card grid gap-3 md:grid-cols-4">
        <div><label className="label">Supplier</label>
          <select className="input" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select></div>
        <div><label className="label">Invoice no</label><input className="input" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} required /></div>
        <div><label className="label">Invoice date</label><input type="date" className="input" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} /></div>
        <div><label className="label">Note</label><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      </div>
      <div className="relative">
        <input className="input py-2" placeholder="Scan or search a medicine to add a line" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (results[0]) add(results[0]); } }} />
        {results.length > 0 && (
          <div className="absolute z-10 mt-1 w-full rounded border bg-white shadow">
            {results.map((m) => <button key={m.id} className="block w-full px-3 py-1.5 text-left text-sm hover:bg-slate-50" onMouseDown={(e) => { e.preventDefault(); add(m); }}>{m.brandName} {m.strength} <span className="text-slate-500">{m.genericName}</span></button>)}
          </div>
        )}
      </div>
      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead><tr><th>Medicine</th><th>Batch no</th><th>Expiry MM/YYYY</th><th>Unit</th><th className="w-20">Qty</th><th className="w-20">Bonus</th><th className="w-28">Cost / unit (Rs)</th><th className="num">Amount</th><th></th></tr></thead>
          <tbody>
            {lines.map((l, i) => {
              let amt = 0;
              try { amt = (Number(l.quantity) || 0) * (l.cost ? parseRupees(l.cost) : 0); } catch {}
              return (
                <tr key={l.key}>
                  <td className="font-medium">{l.med.name}</td>
                  <td><input ref={(el) => { batchRefs.current[l.key] = el; }} className="input py-1" value={l.batchNo} onChange={(e) => set(i, "batchNo", e.target.value)} /></td>
                  <td><input className="input py-1" value={l.expiry} onChange={(e) => set(i, "expiry", e.target.value)} placeholder="08/2027" /></td>
                  <td><select className="input py-1" value={l.unitName} onChange={(e) => set(i, "unitName", e.target.value)}>{l.med.units.map((u) => <option key={u.name}>{u.name}</option>)}</select></td>
                  <td><input type="number" min={1} className="input py-1 text-right" value={l.quantity} onChange={(e) => set(i, "quantity", e.target.value)} /></td>
                  <td><input type="number" min={0} className="input py-1 text-right" value={l.bonus} onChange={(e) => set(i, "bonus", e.target.value)} /></td>
                  <td><input className="input py-1 text-right" value={l.cost} onChange={(e) => set(i, "cost", e.target.value)} /></td>
                  <td className="num">{formatAmount(amt)}</td>
                  <td><button className="text-red-600" onClick={() => setLines((p) => p.filter((_, j) => j !== i))}>✕</button></td>
                </tr>
              );
            })}
            {lines.length === 0 && <tr><td colSpan={9} className="py-6 text-center text-slate-400">Search above to add the invoice lines.</td></tr>}
          </tbody>
          <tfoot><tr className="font-semibold"><td colSpan={7}>Invoice total (bonus is free)</td><td className="num">{formatAmount(total)}</td><td></td></tr></tfoot>
        </table>
      </div>
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-800">{error}</p>}
      <button className="btn btn-primary" onClick={submit} disabled={saving}>{saving ? "Saving…" : "Receive purchase"}</button>
    </div>
  );
}
