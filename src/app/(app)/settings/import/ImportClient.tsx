"use client";
import { useState } from "react";

interface Preview {
  total: number;
  valid: number;
  unknownHeaders: string[];
  parsed: { row: number; ok: boolean; errors: string[]; medicine?: { brandName: string; strength: string }; stock?: { batchNo: string; quantity: number } }[];
}

export default function ImportClient() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<{ created: number; batches: number; failed: { row: number; errors: string[] }[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async (mode: "preview" | "run") => {
    if (!file) return;
    setBusy(true);
    setError(null);
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(`/api/import?mode=${mode}`, { method: "POST", body: fd });
    const body = await res.json().catch(() => ({ ok: false, error: "Import failed" }));
    setBusy(false);
    if (!body.ok) return setError(body.error);
    if (mode === "preview") {
      setPreview(body.preview);
      setResult(null);
    } else setResult(body.result);
  };

  return (
    <div className="space-y-3">
      <div className="card flex flex-wrap items-center gap-2">
        <input type="file" accept=".xlsx,.csv" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview(null); setResult(null); }} />
        <button className="btn" disabled={!file || busy} onClick={() => send("preview")}>Check file</button>
        <button className="btn btn-primary" disabled={!preview || preview.valid === 0 || busy} onClick={() => window.confirm(`Import ${preview?.valid} valid rows?`) && send("run")}>
          Import valid rows{preview ? ` (${preview.valid})` : ""}
        </button>
        {busy && <span className="text-sm text-slate-500">Working…</span>}
      </div>
      {error && <p className="rounded bg-red-50 p-2 text-sm text-red-800">{error}</p>}
      {result && (
        <div className="card text-sm">
          <p className="font-semibold text-green-800">Done: {result.created} new medicines, {result.batches} stock batches added.</p>
          {result.failed.length > 0 && <p className="text-red-700">{result.failed.length} rows were not imported (listed below).</p>}
          {result.failed.map((f) => <div key={f.row}>Row {f.row}: {f.errors.join("; ")}</div>)}
        </div>
      )}
      {preview && (
        <div className="card p-0">
          <p className="p-3 text-sm">
            {preview.total} rows found: <b className="text-green-700">{preview.valid} OK</b>, <b className="text-red-700">{preview.total - preview.valid} with problems</b>.
            {preview.unknownHeaders.length > 0 && <span className="text-amber-700"> Ignored columns: {preview.unknownHeaders.join(", ")}</span>}
          </p>
          <table className="table">
            <thead><tr><th>Row</th><th>Medicine</th><th>Stock</th><th>Result</th></tr></thead>
            <tbody>
              {preview.parsed.map((p) => (
                <tr key={p.row} className={p.ok ? "" : "bg-red-50"}>
                  <td>{p.row}</td>
                  <td>{p.medicine ? `${p.medicine.brandName} ${p.medicine.strength}` : ""}</td>
                  <td className="text-xs">{p.stock ? `${p.stock.quantity} in batch ${p.stock.batchNo}` : ""}</td>
                  <td className="text-xs">{p.ok ? <span className="badge badge-green">OK</span> : p.errors.join("; ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
