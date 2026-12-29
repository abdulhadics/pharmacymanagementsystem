"use client";
import { useState } from "react";

export default function RestoreUpload() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        if (String(data.get("confirm")).toUpperCase() !== "RESTORE") return setMsg({ ok: false, text: "Type RESTORE to confirm" });
        if (!window.confirm("This REPLACES all current data with the backup. A safety backup is made first. Continue?")) return;
        setBusy(true);
        const res = await fetch("/api/backup/restore", { method: "POST", body: data });
        const body = await res.json().catch(() => ({ ok: false, error: "Restore failed" }));
        setBusy(false);
        setMsg(body.ok ? { ok: true, text: "Restored. Please sign in again on both counters." } : { ok: false, text: body.error });
      }}
    >
      <input type="file" name="file" accept=".pmsbak" className="text-sm" required />
      <input name="confirm" className="input w-32" placeholder="type RESTORE" />
      <button className="btn btn-danger" disabled={busy}>{busy ? "Restoring…" : "Restore"}</button>
      {msg && <span className={`text-sm ${msg.ok ? "text-green-700" : "text-red-700"}`}>{msg.text}</span>}
    </form>
  );
}
