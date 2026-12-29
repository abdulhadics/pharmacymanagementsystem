"use client";
/**
 * The billing screen (FR-POS-01..09, FR-LSE-03, FR-CUS-06/08, FR-CTR-06).
 *
 * Built to be used with the keyboard and a barcode scanner only. The search box always has
 * focus after each action; a scanner "types" the barcode and presses Enter, which adds the item.
 * Totals are calculated here with the same code the server uses, but the server recalculates
 * everything when the bill is saved and is the only one that touches stock.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BillError, calculateBill, type Discount } from "@/lib/domain/billing";
import { formatAmount, formatPKR, parseRupees } from "@/lib/domain/money";
import { formatExpiry } from "@/lib/domain/dates";
import type { PosMedicine } from "@/server/services/medicines";

interface Line {
  key: string;
  med: PosMedicine;
  unitName: string;
  quantity: number;
  discount: Discount | null;
}

interface Customer {
  id: number;
  name: string;
  phone: string;
  creditLimitPaisa: number | null;
  balancePaisa: number;
}

interface Props {
  counterName: string;
  userName: string;
  limits: { maxItemDiscountPct: number; maxBillDiscountPct: number; bypass: boolean };
  canReturn: boolean;
}

const newRequestId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

function parseDiscount(text: string): Discount | null {
  const t = text.trim();
  if (!t) return null;
  if (t.endsWith("%")) {
    const v = Number(t.slice(0, -1));
    if (!Number.isFinite(v) || v < 0) throw new BillError(`"${text}" is not a valid discount`);
    return { type: "PERCENT", value: v };
  }
  return { type: "AMOUNT", value: parseRupees(t) };
}

function discountText(d: Discount | null) {
  if (!d) return "";
  return d.type === "PERCENT" ? `${d.value}%` : formatAmount(d.value);
}

export default function PosScreen({ counterName, userName, limits, canReturn }: Props) {
  const [lines, setLines] = useState<Line[]>([]);
  const [selected, setSelected] = useState(-1);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PosMedicine[]>([]);
  const [resultsFor, setResultsFor] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [searching, setSearching] = useState(false);
  const [billDiscountText, setBillDiscountText] = useState("");
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [customerQuery, setCustomerQuery] = useState("");
  const [customerResults, setCustomerResults] = useState<Customer[]>([]);
  const [tenderedText, setTenderedText] = useState("");
  const [cardText, setCardText] = useState("");
  const [creditText, setCreditText] = useState("");
  const [message, setMessage] = useState<{ kind: "error" | "ok" | "info"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [online, setOnline] = useState(true);
  const [lastBill, setLastBill] = useState<{ id: number; billNo: string; changePaisa: number; totalPaisa: number } | null>(null);
  const [held, setHeld] = useState<{ id: number; label: string; createdAt: string }[] | null>(null);
  const requestId = useRef(newRequestId());
  const searchRef = useRef<HTMLInputElement>(null);
  const customerRef = useRef<HTMLInputElement>(null);
  const tenderedRef = useRef<HTMLInputElement>(null);
  const billDiscRef = useRef<HTMLInputElement>(null);
  const printFrame = useRef<HTMLIFrameElement>(null);

  const focusSearch = () => setTimeout(() => searchRef.current?.focus(), 0);

  // ── Network state from the SessionWatcher heartbeat ──
  useEffect(() => {
    const h = (e: Event) => setOnline((e as CustomEvent<boolean>).detail);
    window.addEventListener("pms:online", h);
    return () => window.removeEventListener("pms:online", h);
  }, []);

  // ── Medicine search as you type (FR-INV-02) ──
  const searchSeq = useRef(0);
  const runSearch = useCallback(async (q: string) => {
    const seq = ++searchSeq.current;
    if (!q.trim()) {
      setResults([]);
      return [];
    }
    setSearching(true);
    try {
      const res = await fetch(`/api/medicines/search?q=${encodeURIComponent(q)}`, { cache: "no-store" });
      const body = await res.json();
      if (seq !== searchSeq.current) return [];
      if (!body.ok) throw new Error(body.error);
      setResults(body.results);
      setResultsFor(q);
      setHighlight(0);
      return body.results as PosMedicine[];
    } catch (e) {
      setMessage({ kind: "error", text: (e as Error).message || "Search failed" });
      return [];
    } finally {
      if (seq === searchSeq.current) setSearching(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => runSearch(query), 150);
    return () => clearTimeout(t);
  }, [query, runSearch]);

  const addMedicine = useCallback((med: PosMedicine, unitName?: string) => {
    if (med.units.length === 0) {
      setMessage({ kind: "error", text: `${med.brandName} has no sale price. Ask Admin to set one.` });
      return;
    }
    // Default unit: the scanned pack, else the smallest sellable unit (usually tablet or strip)
    const unit = med.units.find((u) => u.name === (unitName ?? med.matchedUnit)) ?? med.units[0];
    setLines((prev) => {
      const i = prev.findIndex((l) => l.med.id === med.id && l.unitName === unit.name);
      if (i >= 0) {
        const copy = [...prev];
        copy[i] = { ...copy[i], quantity: copy[i].quantity + 1, med };
        setSelected(i);
        return copy;
      }
      setSelected(prev.length);
      return [...prev, { key: `${med.id}-${unit.name}-${Date.now()}`, med, unitName: unit.name, quantity: 1, discount: null }];
    });
    if (med.sellableBase <= 0) setMessage({ kind: "error", text: `${med.brandName} shows no sellable stock. The bill will not save unless stock arrives.` });
    else setMessage(null);
    setQuery("");
    setResults([]);
    focusSearch();
  }, []);

  const onSearchKey = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (results.length) setHighlight((h) => Math.min(h + 1, results.length - 1));
      else if (lines.length) setSelected((s) => Math.min(s + 1, lines.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (results.length) setHighlight((h) => Math.max(h - 1, 0));
      else if (lines.length) setSelected((s) => Math.max(s - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      // A scanner types fast and presses Enter: search right away instead of waiting.
      // Only trust the list on screen if it belongs to exactly what is typed now.
      const list = results.length && resultsFor === query ? results : await runSearch(query);
      if (list.length) addMedicine(list[Math.min(highlight, list.length - 1)]);
      else if (query.trim()) setMessage({ kind: "error", text: `No medicine found for "${query}"` });
    } else if (e.key === "Escape") {
      setQuery("");
      setResults([]);
    } else if (!query && selected >= 0 && lines[selected]) {
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        changeQty(selected, lines[selected].quantity + 1);
      } else if (e.key === "-") {
        e.preventDefault();
        changeQty(selected, lines[selected].quantity - 1);
      } else if (e.key === "Delete") {
        e.preventDefault();
        removeLine(selected);
      }
    }
  };

  const changeQty = (i: number, q: number) => {
    if (!Number.isFinite(q)) return;
    if (q <= 0) return removeLine(i);
    setLines((prev) => prev.map((l, j) => (j === i ? { ...l, quantity: Math.floor(q) } : l)));
  };
  const changeUnit = (i: number, unitName: string) => setLines((prev) => prev.map((l, j) => (j === i ? { ...l, unitName } : l)));
  const changeLineDiscount = (i: number, text: string) => {
    try {
      const d = parseDiscount(text);
      setLines((prev) => prev.map((l, j) => (j === i ? { ...l, discount: d } : l)));
    } catch (e) {
      setMessage({ kind: "error", text: (e as Error).message });
    }
  };
  const removeLine = (i: number) => {
    setLines((prev) => prev.filter((_, j) => j !== i));
    setSelected((s) => Math.min(s, lines.length - 2));
    focusSearch();
  };

  // ── Totals ──
  const computed = useMemo(() => {
    try {
      const billDiscount = parseDiscount(billDiscountText);
      const bill = calculateBill(
        lines.map((l) => ({ unitPricePaisa: l.med.units.find((u) => u.name === l.unitName)?.pricePaisa ?? 0, quantity: l.quantity, discount: l.discount })),
        billDiscount,
        limits,
      );
      return { bill, billDiscount, error: null as string | null };
    } catch (e) {
      return { bill: null, billDiscount: null, error: (e as Error).message };
    }
  }, [lines, billDiscountText, limits]);

  const total = computed.bill?.totalPaisa ?? 0;
  let card = 0,
    credit = 0,
    tendered = 0,
    payError: string | null = null;
  try {
    card = cardText ? parseRupees(cardText) : 0;
    credit = creditText ? parseRupees(creditText) : 0;
    tendered = tenderedText ? parseRupees(tenderedText) : 0;
  } catch (e) {
    payError = (e as Error).message;
  }
  const cashDue = Math.max(0, total - card - credit);
  const cashGiven = tenderedText ? tendered : cashDue;
  const change = cashGiven - cashDue;
  if (!payError && card + credit > total) payError = "Card and udhaar are more than the bill";
  if (!payError && tenderedText && tendered < cashDue) payError = "Cash received is less than cash due";
  if (!payError && credit > 0 && !customer) payError = "Choose a customer for udhaar (F4)";

  // Stock warnings: compare each medicine's total need with sellable stock
  const shortLines = useMemo(() => {
    const need = new Map<number, number>();
    for (const l of lines) {
      const f = l.med.units.find((u) => u.name === l.unitName)?.factor ?? 1;
      need.set(l.med.id, (need.get(l.med.id) ?? 0) + l.quantity * f);
    }
    return new Set(lines.filter((l) => (need.get(l.med.id) ?? 0) > l.med.sellableBase).map((l) => l.med.id));
  }, [lines]);

  // ── Customers (F4) ──
  useEffect(() => {
    if (!customerQuery.trim()) {
      setCustomerResults([]);
      return;
    }
    const t = setTimeout(async () => {
      const res = await fetch(`/api/customers/search?q=${encodeURIComponent(customerQuery)}`, { cache: "no-store" });
      const body = await res.json();
      if (body.ok) setCustomerResults(body.results);
    }, 200);
    return () => clearTimeout(t);
  }, [customerQuery]);

  const resetBill = useCallback(() => {
    setLines([]);
    setSelected(-1);
    setBillDiscountText("");
    setCustomer(null);
    setCustomerQuery("");
    setTenderedText("");
    setCardText("");
    setCreditText("");
    requestId.current = newRequestId();
    focusSearch();
  }, []);

  const printReceipt = (saleId: number) => {
    const f = printFrame.current;
    if (!f) return;
    f.onload = () => {
      try {
        f.contentWindow?.focus();
        f.contentWindow?.print();
      } catch {
        window.open(`/receipt/${saleId}?print=1`, "_blank");
      }
    };
    f.src = `/receipt/${saleId}?print=1&frame=1`;
  };

  // ── Save (F10) ──
  const save = async (confirmOverLimit = false) => {
    if (saving) return;
    if (!lines.length) return setMessage({ kind: "error", text: "The bill is empty" });
    if (computed.error) return setMessage({ kind: "error", text: computed.error });
    if (payError) return setMessage({ kind: "error", text: payError });
    if (!online) return setMessage({ kind: "error", text: "No connection to the main computer. The bill was NOT saved. Try again when the red banner goes away." });
    setSaving(true);
    try {
      const body = {
        clientRequestId: requestId.current,
        customerId: customer?.id ?? null,
        lines: lines.map((l) => ({ medicineId: l.med.id, unitName: l.unitName, quantity: l.quantity, discount: l.discount })),
        billDiscount: computed.billDiscount,
        payment: { cardPaisa: card, creditPaisa: credit, tenderedPaisa: tenderedText ? tendered : 0 },
        expectedTotalPaisa: total,
        confirmOverLimit,
      };
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 20_000);
      let res: Response;
      try {
        res = await fetch("/api/sales", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal });
      } catch {
        // We don't know if the server saved it. The same request id makes a retry safe.
        setMessage({ kind: "error", text: "The connection dropped while saving. Press F10 again: the bill will not be saved twice." });
        return;
      } finally {
        clearTimeout(timer);
      }
      const r = await res.json();
      if (!r.ok) {
        if (r.code === "CREDIT_LIMIT") {
          const d = r.details as { balanceAfter: number; limitPaisa: number };
          if (window.confirm(`${customer?.name} will owe ${formatPKR(d.balanceAfter)}, over the limit of ${formatPKR(d.limitPaisa)}.\n\nSave the bill anyway?`)) {
            setSaving(false);
            return save(true);
          }
          return setMessage({ kind: "error", text: "Not saved: over the credit limit." });
        }
        if (r.code === "PRICE_CHANGED") await refreshPrices();
        if (r.code === "SESSION") window.location.href = "/login?reason=idle";
        return setMessage({ kind: "error", text: r.error });
      }
      setLastBill({ id: r.saleId, billNo: r.billNo, changePaisa: change, totalPaisa: total });
      setMessage({ kind: "ok", text: `Saved bill ${r.billNo}.${change > 0 ? ` Give change ${formatPKR(change)}.` : ""}` });
      printReceipt(r.saleId);
      resetBill();
    } finally {
      setSaving(false);
    }
  };

  const refreshPrices = async () => {
    const fresh = await Promise.all(
      lines.map(async (l) => {
        const res = await fetch(`/api/medicines/search?q=${encodeURIComponent(l.med.brandName)}`, { cache: "no-store" });
        const body = await res.json();
        return (body.results as PosMedicine[] | undefined)?.find((m) => m.id === l.med.id) ?? l.med;
      }),
    );
    setLines((prev) => prev.map((l, i) => ({ ...l, med: fresh[i] ?? l.med })));
  };

  // ── Hold and resume (F6 / F7) ──
  const holdCurrent = async () => {
    if (!lines.length) return;
    const label = window.prompt("Name for this held bill (customer name or note):", customer?.name ?? "");
    if (label === null) return;
    const cart = { lines, billDiscountText, customer, cardText, creditText };
    const res = await fetch("/api/held-bills", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ label, cart }) });
    const body = await res.json();
    if (!body.ok) return setMessage({ kind: "error", text: body.error });
    setMessage({ kind: "info", text: `Bill held as "${label || "Held bill"}". Press F7 to resume.` });
    resetBill();
  };
  const openHeld = async () => {
    const res = await fetch("/api/held-bills", { cache: "no-store" });
    const body = await res.json();
    if (body.ok) setHeld(body.bills);
  };
  const resume = async (id: number) => {
    if (lines.length && !window.confirm("The current bill will be replaced. Continue?")) return;
    const res = await fetch(`/api/held-bills/${id}`, { method: "POST" });
    const body = await res.json();
    if (!body.ok) return setMessage({ kind: "error", text: body.error });
    const c = body.cart as { lines: Line[]; billDiscountText: string; customer: Customer | null; cardText: string; creditText: string };
    setLines(c.lines);
    setBillDiscountText(c.billDiscountText ?? "");
    setCustomer(c.customer);
    setCardText(c.cardText ?? "");
    setCreditText(c.creditText ?? "");
    requestId.current = newRequestId();
    setHeld(null);
    setMessage({ kind: "info", text: "Held bill resumed. Prices are checked again when you save." });
    focusSearch();
  };

  // ── Global keyboard shortcuts (FR-POS-06) ──
  const saveRef = useRef(save);
  saveRef.current = save;
  const holdRef = useRef(holdCurrent);
  holdRef.current = holdCurrent;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key;
      if (k === "F2" || (e.ctrlKey && k === "f")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        searchRef.current?.focus();
      } else if (k === "F4") {
        e.preventDefault();
        customerRef.current?.focus();
      } else if (k === "F6") {
        e.preventDefault();
        holdRef.current();
      } else if (k === "F7") {
        e.preventDefault();
        openHeld();
      } else if (k === "F8") {
        e.preventDefault();
        billDiscRef.current?.focus();
      } else if (k === "F9") {
        e.preventDefault();
        tenderedRef.current?.focus();
        tenderedRef.current?.select();
      } else if (k === "F10" || (e.ctrlKey && k === "Enter")) {
        e.preventDefault();
        saveRef.current();
      } else if (e.ctrlKey && k === "Delete") {
        e.preventDefault();
        if (window.confirm("Clear this bill?")) resetBill();
      } else if (k === "Escape") {
        setHeld(null);
        setCustomerResults([]);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [resetBill]);

  useEffect(() => {
    focusSearch();
  }, []);

  return (
    <div className="flex h-[calc(100vh-3rem)] flex-col gap-3">
      <iframe ref={printFrame} title="receipt" className="hidden" />
      <div className="flex items-center justify-between">
        <div>
          <h1 className="page-title">Point of sale</h1>
          <p className="text-xs text-slate-500">
            {counterName} · {userName} {online ? <span className="badge badge-green ml-1">Connected</span> : <span className="badge badge-red ml-1">Offline</span>}
          </p>
        </div>
        <div className="flex gap-2 text-xs">
          <button className="btn btn-sm" onClick={holdCurrent}>Hold <span className="kbd">F6</span></button>
          <button className="btn btn-sm" onClick={openHeld}>Held bills <span className="kbd">F7</span></button>
          {canReturn && <a className="btn btn-sm" href="/sales">Returns / reprint</a>}
          {lastBill && (
            <a className="btn btn-sm" href={`/receipt/${lastBill.id}?print=1`} target="_blank">Reprint {lastBill.billNo}</a>
          )}
        </div>
      </div>

      {message && (
        <div className={`rounded p-2 text-sm ${message.kind === "error" ? "bg-red-50 text-red-800" : message.kind === "ok" ? "bg-green-50 text-green-800" : "bg-sky-50 text-sky-800"}`}>
          {message.text}
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[1fr_340px]">
        {/* Left: search and bill lines */}
        <div className="flex min-h-0 flex-col gap-2">
          <div className="relative">
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKey}
              placeholder="Scan barcode or type brand / generic name…   (F2)"
              className="input py-2.5 text-base"
              data-testid="pos-search"
              autoComplete="off"
            />
            {searching && <span className="absolute right-3 top-3 text-xs text-slate-400">searching…</span>}
            {results.length > 0 && (
              <div className="absolute z-20 mt-1 max-h-96 w-full overflow-auto rounded-md border border-slate-200 bg-white shadow-lg">
                {results.map((m, i) => (
                  <button
                    key={m.id}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      addMedicine(m);
                    }}
                    className={`flex w-full items-center justify-between px-3 py-2 text-left text-sm ${i === highlight ? "bg-brand-50" : "hover:bg-slate-50"}`}
                  >
                    <span>
                      <span className="font-medium">{m.brandName}</span> {m.strength} <span className="text-slate-500">{m.form}</span>
                      <span className="block text-xs text-slate-500">{m.genericName} {m.manufacturer && `· ${m.manufacturer}`}</span>
                    </span>
                    <span className="text-right text-xs">
                      <span className={m.sellableBase > 0 ? "text-slate-700" : "font-semibold text-red-700"}>{m.sellableBase > 0 ? m.stockText : "Out of stock"}</span>
                      <span className="block text-slate-500">{m.units.map((u) => `${u.name} ${formatAmount(u.pricePaisa)}`).join(" · ")}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="card min-h-0 flex-1 overflow-auto p-0">
            <table className="table">
              <thead className="sticky top-0">
                <tr>
                  <th className="w-8">#</th>
                  <th>Medicine</th>
                  <th className="w-28">Unit</th>
                  <th className="w-20 num">Qty</th>
                  <th className="w-24 num">Price</th>
                  <th className="w-24 num">Discount</th>
                  <th className="w-28 num">Amount</th>
                  <th className="w-8"></th>
                </tr>
              </thead>
              <tbody>
                {lines.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-400">
                      Scan or search to add items. <span className="kbd">↑</span> <span className="kbd">↓</span> select a line, <span className="kbd">+</span> <span className="kbd">-</span> change quantity, <span className="kbd">Del</span> remove.
                    </td>
                  </tr>
                )}
                {lines.map((l, i) => {
                  const unit = l.med.units.find((u) => u.name === l.unitName);
                  const calc = computed.bill?.lines[i];
                  const short = shortLines.has(l.med.id);
                  return (
                    <tr key={l.key} className={i === selected ? "bg-brand-50" : ""} onClick={() => setSelected(i)}>
                      <td className="text-slate-400">{i + 1}</td>
                      <td>
                        <div className="font-medium">{l.med.brandName} {l.med.strength}</div>
                        <div className={`text-xs ${short ? "font-semibold text-red-700" : "text-slate-500"}`}>
                          {short ? "Not enough stock: " : "In stock: "}
                          {l.med.stockText || "0"}
                          {l.med.nearestExpiry && ` · exp ${formatExpiry(l.med.nearestExpiry)}`}
                        </div>
                      </td>
                      <td>
                        <select className="input py-1" value={l.unitName} onChange={(e) => changeUnit(i, e.target.value)}>
                          {l.med.units.map((u) => (
                            <option key={u.name} value={u.name}>{u.name}{u.factor > 1 ? ` (${u.factor})` : ""}</option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <input type="number" min={1} className="input py-1 text-right" value={l.quantity} onChange={(e) => changeQty(i, Number(e.target.value))} />
                      </td>
                      <td className="num">{unit ? formatAmount(unit.pricePaisa) : "-"}</td>
                      <td>
                        <input
                          className="input py-1 text-right"
                          defaultValue={discountText(l.discount)}
                          placeholder="0 or 5%"
                          onBlur={(e) => changeLineDiscount(i, e.target.value)}
                          onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), focusSearch())}
                        />
                      </td>
                      <td className="num font-medium">{calc ? formatAmount(calc.totalPaisa) : ""}</td>
                      <td>
                        <button className="text-slate-400 hover:text-red-600" title="Remove" onClick={() => removeLine(i)}>✕</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="text-xs text-slate-500">
            Shortcuts: <span className="kbd">F2</span> search · <span className="kbd">F4</span> customer · <span className="kbd">F6</span> hold · <span className="kbd">F7</span> held bills · <span className="kbd">F8</span> bill discount · <span className="kbd">F9</span> cash received · <span className="kbd">F10</span> save &amp; print · <span className="kbd">Ctrl+Del</span> clear
          </div>
        </div>

        {/* Right: customer, totals and payment */}
        <div className="flex min-h-0 flex-col gap-3 overflow-auto">
          <div className="card space-y-2">
            <div className="flex items-center justify-between">
              <span className="label mb-0">Customer (for udhaar) <span className="kbd">F4</span></span>
              {customer && (
                <button className="text-xs text-red-700" onClick={() => { setCustomer(null); setCreditText(""); }}>Remove</button>
              )}
            </div>
            {customer ? (
              <div className="rounded bg-slate-50 p-2 text-sm">
                <div className="font-medium">{customer.name} <span className="text-slate-500">{customer.phone}</span></div>
                <div>Current balance: <b>{formatPKR(customer.balancePaisa)}</b></div>
                {customer.creditLimitPaisa != null && <div className="text-xs text-slate-500">Limit {formatPKR(customer.creditLimitPaisa)}</div>}
                {credit > 0 && (
                  <div className={customer.creditLimitPaisa != null && customer.balancePaisa + credit > customer.creditLimitPaisa ? "font-semibold text-red-700" : ""}>
                    New balance after this bill: {formatPKR(customer.balancePaisa + credit)}
                  </div>
                )}
              </div>
            ) : (
              <div className="relative">
                <input ref={customerRef} className="input" placeholder="Name or phone" value={customerQuery} onChange={(e) => setCustomerQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && customerResults[0]) {
                      setCustomer(customerResults[0]);
                      setCustomerQuery("");
                      setCustomerResults([]);
                      focusSearch();
                    }
                  }}
                />
                {customerResults.length > 0 && (
                  <div className="absolute z-20 mt-1 w-full rounded border border-slate-200 bg-white shadow">
                    {customerResults.map((c) => (
                      <button key={c.id} className="block w-full px-2 py-1.5 text-left text-sm hover:bg-slate-50"
                        onMouseDown={(e) => { e.preventDefault(); setCustomer(c); setCustomerQuery(""); setCustomerResults([]); focusSearch(); }}>
                        {c.name} <span className="text-slate-500">{c.phone}</span>
                        <span className="float-right text-xs">{formatAmount(c.balancePaisa)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="card space-y-1 text-sm">
            <Row label="Items" value={String(lines.length)} />
            <Row label="Subtotal" value={formatAmount(computed.bill?.subtotalPaisa ?? 0)} />
            <Row label="Item discounts" value={`- ${formatAmount(computed.bill?.itemDiscountPaisa ?? 0)}`} />
            <div className="flex items-center justify-between gap-2">
              <span>Bill discount <span className="kbd">F8</span></span>
              <input ref={billDiscRef} className="input w-28 py-1 text-right" placeholder="0 or 5%" value={billDiscountText} onChange={(e) => setBillDiscountText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && focusSearch()} />
            </div>
            <div className="mt-2 flex items-end justify-between border-t pt-2">
              <span className="text-base font-semibold">Total</span>
              <span className="text-3xl font-bold tabular-nums" data-testid="pos-total">{formatAmount(total)}</span>
            </div>
            {computed.error && <p className="text-xs text-red-700">{computed.error}</p>}
            <p className="text-[11px] text-slate-500">Discount limits: item {limits.maxItemDiscountPct}%, bill {limits.maxBillDiscountPct}%{limits.bypass ? " (you can go past them)" : ""}</p>
          </div>

          <div className="card space-y-2 text-sm">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label">Card</label>
                <input className="input text-right" value={cardText} onChange={(e) => setCardText(e.target.value)} placeholder="0" />
              </div>
              <div>
                <label className="label">Udhaar (credit)</label>
                <input className="input text-right" value={creditText} onChange={(e) => setCreditText(e.target.value)} placeholder="0" disabled={!customer} />
              </div>
            </div>
            <div className="flex gap-2">
              <button className="btn btn-sm flex-1" onClick={() => { setCardText(formatAmount(total - credit).replace(/,/g, "")); setTenderedText(""); }}>All by card</button>
              <button className="btn btn-sm flex-1" disabled={!customer} onClick={() => { setCreditText(formatAmount(Math.max(0, total - card - (tenderedText ? tendered : 0))).replace(/,/g, "")); }}>
                Rest on udhaar
              </button>
            </div>
            <Row label="Cash due" value={formatAmount(cashDue)} bold />
            <div>
              <label className="label">Cash received <span className="kbd">F9</span></label>
              <input ref={tenderedRef} className="input py-2 text-right text-lg" value={tenderedText} onChange={(e) => setTenderedText(e.target.value)} placeholder={formatAmount(cashDue)}
                onKeyDown={(e) => e.key === "Enter" && save()} data-testid="pos-tendered" />
            </div>
            <div className={`flex justify-between text-lg font-semibold ${change > 0 ? "text-green-700" : ""}`}>
              <span>Change</span>
              <span className="tabular-nums">{formatAmount(Math.max(0, change))}</span>
            </div>
            {payError && lines.length > 0 && <p className="text-xs text-red-700">{payError}</p>}
            <button className="btn btn-primary w-full py-3 text-base" disabled={saving || !lines.length || !!computed.error || !!payError || !online} onClick={() => save()} data-testid="pos-save">
              {saving ? "Saving…" : "Save & print  (F10)"}
            </button>
          </div>

          {lastBill && (
            <div className="card text-sm">
              Last bill <b>{lastBill.billNo}</b>: {formatPKR(lastBill.totalPaisa)}
              {lastBill.changePaisa > 0 && <> · change {formatPKR(lastBill.changePaisa)}</>}
            </div>
          )}
        </div>
      </div>

      {held && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30" onClick={() => setHeld(null)}>
          <div className="card w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <h2 className="mb-2 font-semibold">Held bills on this counter</h2>
            {held.length === 0 && <p className="text-sm text-slate-500">No held bills.</p>}
            {held.map((h) => (
              <button key={h.id} className="mb-1 flex w-full justify-between rounded border p-2 text-left text-sm hover:bg-slate-50" onClick={() => resume(h.id)}>
                <span>{h.label}</span>
                <span className="text-xs text-slate-500">{new Date(h.createdAt).toLocaleTimeString()}</span>
              </button>
            ))}
            <button className="btn mt-2" onClick={() => setHeld(null)}>Close (Esc)</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between ${bold ? "font-semibold" : ""}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

