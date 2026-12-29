"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatAmount, parseRupees } from "@/lib/domain/money";
import { unitPrice, type LooseRounding } from "@/lib/domain/units";
import { saveMedicineAction } from "./actions";

interface UnitRow {
  name: string;
  factor: string;
  price: string;
  cost: string;
  barcode: string;
}

export interface MedicineFormValue {
  brandName: string;
  genericName: string;
  strength: string;
  form: string;
  manufacturer: string;
  category: string;
  barcode: string;
  allowLooseSale: boolean;
  reorderLevel: number;
  units: { name: string; factor: number; salePricePaisa: number | null; purchasePricePaisa: number | null; barcode: string | null }[];
}

const toRow = (u: MedicineFormValue["units"][number]): UnitRow => ({
  name: u.name,
  factor: String(u.factor),
  price: u.salePricePaisa == null ? "" : formatAmount(u.salePricePaisa).replace(/,/g, ""),
  cost: u.purchasePricePaisa == null ? "" : formatAmount(u.purchasePricePaisa).replace(/,/g, ""),
  barcode: u.barcode ?? "",
});

/**
 * Medicine form with pack levels (FR-INV-01, FR-INV-03, FR-LSE-04/05).
 * The loose (smallest unit) price may be left empty: it is then worked out from the pack price.
 */
export default function MedicineForm({ id, initial, rounding, canEditPrices }: { id: number | null; initial: MedicineFormValue; rounding: LooseRounding; canEditPrices: boolean }) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [units, setUnits] = useState<UnitRow[]>(initial.units.map(toRow));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const priceLocked = id != null && !canEditPrices;

  const set = <K extends keyof MedicineFormValue>(k: K, val: MedicineFormValue[K]) => setV((p) => ({ ...p, [k]: val }));
  const setUnit = (i: number, k: keyof UnitRow, val: string) => setUnits((p) => p.map((u, j) => (j === i ? { ...u, [k]: val } : u)));

  let preview = "";
  try {
    const defs = units.map((u) => ({ name: u.name, factor: Number(u.factor), salePricePaisa: u.price ? parseRupees(u.price) : null }));
    const base = defs.find((d) => d.factor === 1);
    if (base && defs.length > 1) preview = `Loose ${base.name} sells at Rs ${formatAmount(unitPrice(defs, base, rounding))}`;
  } catch {
    preview = "";
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    let payload;
    try {
      payload = {
        ...v,
        barcode: v.barcode || null,
        units: units.map((u) => ({
          name: u.name.trim(),
          factor: Number(u.factor),
          salePricePaisa: u.price.trim() ? parseRupees(u.price) : null,
          purchasePricePaisa: u.cost.trim() ? parseRupees(u.cost) : null,
          barcode: u.barcode.trim() || null,
        })),
      };
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    setSaving(true);
    const r = await saveMedicineAction(id, payload);
    setSaving(false);
    if (!r.ok) return setError(r.error);
    router.push(`/medicines/${r.data!.id}`);
    router.refresh();
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="card grid gap-3 md:grid-cols-3">
        <Field label="Brand name *"><input className="input" value={v.brandName} onChange={(e) => set("brandName", e.target.value)} required autoFocus /></Field>
        <Field label="Generic name"><input className="input" value={v.genericName} onChange={(e) => set("genericName", e.target.value)} /></Field>
        <Field label="Strength"><input className="input" value={v.strength} onChange={(e) => set("strength", e.target.value)} placeholder="500mg" /></Field>
        <Field label="Form"><input className="input" list="forms" value={v.form} onChange={(e) => set("form", e.target.value)} placeholder="Tablet" /></Field>
        <Field label="Manufacturer"><input className="input" value={v.manufacturer} onChange={(e) => set("manufacturer", e.target.value)} /></Field>
        <Field label="Category"><input className="input" value={v.category} onChange={(e) => set("category", e.target.value)} placeholder="Antibiotic" /></Field>
        <Field label="Barcode (scan into this box)"><input className="input" value={v.barcode} onChange={(e) => set("barcode", e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} /></Field>
        <Field label={`Reorder level (in ${units.find((u) => u.factor === "1")?.name || "smallest unit"})`}>
          <input type="number" min={0} className="input" value={v.reorderLevel} onChange={(e) => set("reorderLevel", Number(e.target.value))} />
        </Field>
        <label className="mt-5 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={v.allowLooseSale} onChange={(e) => set("allowLooseSale", e.target.checked)} />
          Allow loose sale of single {units.find((u) => u.factor === "1")?.name.toLowerCase() || "units"}
        </label>
        <datalist id="forms">{["Tablet", "Capsule", "Syrup", "Suspension", "Injection", "Drops", "Cream", "Ointment", "Inhaler", "Sachet"].map((f) => <option key={f} value={f} />)}</datalist>
      </div>

      <div className="card">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-semibold">Pack sizes and prices</h2>
          <button type="button" className="btn btn-sm" onClick={() => setUnits((p) => [...p, { name: p.length === 1 ? "Strip" : "Box", factor: "", price: "", cost: "", barcode: "" }])} disabled={units.length >= 4}>
            + Add pack level
          </button>
        </div>
        <p className="mb-2 text-xs text-slate-500">
          First row is the smallest unit stock is counted in (factor 1). &quot;Factor&quot; = how many smallest units in one pack, e.g. Strip 10, Box 100.
          Leave the smallest unit&apos;s price empty to work it out from the pack price.
          {priceLocked && <b className="text-amber-700"> Only Admin can change prices.</b>}
        </p>
        <table className="table">
          <thead>
            <tr><th>Unit name</th><th className="w-24">Factor</th><th className="w-32">Sale price (Rs)</th><th className="w-32">Purchase cost (Rs)</th><th>Pack barcode</th><th className="w-8"></th></tr>
          </thead>
          <tbody>
            {units.map((u, i) => (
              <tr key={i}>
                <td><input className="input" value={u.name} onChange={(e) => setUnit(i, "name", e.target.value)} required /></td>
                <td><input className="input" value={u.factor} onChange={(e) => setUnit(i, "factor", e.target.value)} disabled={i === 0} required /></td>
                <td><input className="input text-right" value={u.price} onChange={(e) => setUnit(i, "price", e.target.value)} placeholder={i === 0 && units.length > 1 ? "auto" : ""} disabled={priceLocked} /></td>
                <td><input className="input text-right" value={u.cost} onChange={(e) => setUnit(i, "cost", e.target.value)} /></td>
                <td><input className="input" value={u.barcode} onChange={(e) => setUnit(i, "barcode", e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.preventDefault()} /></td>
                <td>{i > 0 && <button type="button" className="text-red-600" onClick={() => setUnits((p) => p.filter((_, j) => j !== i))}>✕</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {preview && <p className="mt-2 text-sm text-slate-600">{preview}</p>}
      </div>

      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-800">{error}</p>}
      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save medicine"}</button>
        <button type="button" className="btn" onClick={() => router.back()}>Cancel</button>
      </div>
    </form>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="label">{label}</label>
      {children}
    </div>
  );
}
