import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { getMedicineDetail } from "@/server/services/medicines";
import { getSettings } from "@/server/services/common";
import { can } from "@/lib/permissions";
import { formatAmount } from "@/lib/domain/money";
import { formatDateTime, formatExpiry } from "@/lib/domain/dates";
import { describeQuantity } from "@/lib/domain/units";
import ActionForm from "@/components/ActionForm";
import MedicineForm from "../MedicineForm";
import { adjustStockAction, openingStockAction, toggleMedicineAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function MedicineDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string }> }) {
  const user = await requirePage("medicines.view");
  const id = Number((await params).id);
  const sp = await searchParams;
  const d = await getMedicineDetail(prisma, id);
  if (!d) notFound();
  const settings = await getSettings(prisma);
  const m = d.medicine;
  const canEdit = can(user.role, "medicines.edit");
  const canAdjust = can(user.role, "stock.adjust");
  const movements = await prisma.stockMovement.findMany({
    where: { batch: { medicineId: id } },
    include: { batch: true },
    orderBy: { id: "desc" },
    take: 25,
  });
  const users = await prisma.user.findMany({ select: { id: true, fullName: true } });
  const total = d.batches.reduce((s, b) => s + b.quantity, 0);

  if (sp.edit === "1" && canEdit) {
    return (
      <div className="space-y-3">
        <h1 className="page-title">Edit {m.brandName}</h1>
        <MedicineForm
          id={id}
          rounding={settings.looseRounding}
          canEditPrices={can(user.role, "prices.edit")}
          initial={{
            brandName: m.brandName, genericName: m.genericName, strength: m.strength, form: m.form, manufacturer: m.manufacturer, category: m.category,
            barcode: m.barcode ?? "", allowLooseSale: m.allowLooseSale, reorderLevel: m.reorderLevel,
            units: d.units.map((u) => ({ name: u.name, factor: u.factor, salePricePaisa: u.salePricePaisa, purchasePricePaisa: u.purchasePricePaisa, barcode: u.barcode })),
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="page-title">{m.brandName} {m.strength} {!m.active && <span className="badge badge-gray">Inactive</span>}</h1>
          <p className="text-sm text-slate-500">{[m.genericName, m.form, m.manufacturer, m.category].filter(Boolean).join(" · ")}{m.barcode && ` · Barcode ${m.barcode}`}</p>
        </div>
        {canEdit && (
          <div className="flex gap-2">
            <Link href={`/medicines/${id}?edit=1`} className="btn btn-primary">Edit</Link>
            <ActionForm action={async () => { "use server"; return toggleMedicineAction(id, !m.active); }} submitLabel={m.active ? "Deactivate" : "Reactivate"} inline danger={m.active}
              confirm={m.active ? "Deactivate this medicine? It will no longer appear in POS search. History is kept." : undefined} />
          </div>
        )}
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <div className="card">
          <div className="label">Stock (all batches)</div>
          <div className="text-xl font-semibold">{describeQuantity(total, d.units) || "0"}</div>
          <div className="text-xs text-slate-500">Sellable now: {d.pos.stockText || "0"} · Reorder at {describeQuantity(m.reorderLevel, d.units) || "-"}</div>
        </div>
        <div className="card">
          <div className="label">Sale prices</div>
          {d.pos.units.map((u) => <div key={u.name} className="text-sm">{u.name}{u.factor > 1 && ` (${u.factor} ${m.baseUnitName})`}: <b>Rs {formatAmount(u.pricePaisa)}</b></div>)}
          {!m.allowLooseSale && <div className="text-xs text-amber-700">Not sold loose</div>}
        </div>
        <div className="card">
          <div className="label">Pack sizes</div>
          {d.units.map((u) => <div key={u.id} className="text-sm">1 {u.name} = {u.factor} {m.baseUnitName}{u.barcode && <span className="text-xs text-slate-500"> · {u.barcode}</span>}</div>)}
        </div>
      </div>

      <div className="card p-0">
        <h2 className="px-4 pt-3 font-semibold">Batches (earliest expiry first; sold in this order)</h2>
        <table className="table mt-2">
          <thead><tr><th>Batch</th><th>Expiry</th><th>Quantity</th><th className="num">Cost / {m.baseUnitName}</th><th className="num">Value</th><th></th></tr></thead>
          <tbody>
            {d.batches.map((b) => (
              <tr key={b.id} className={b.expired ? "bg-red-50" : b.nearExpiry ? "bg-amber-50" : ""}>
                <td>{b.batchNo}</td>
                <td>{formatExpiry(b.expiryDate)} {b.expired ? <span className="badge badge-red">Expired</span> : b.nearExpiry ? <span className="badge badge-amber">Near expiry</span> : null}</td>
                <td>{b.quantityText || "0"}</td>
                <td className="num">{(b.unitCostPaisa / 100).toFixed(2)}</td>
                <td className="num">{formatAmount(Math.round(b.unitCostPaisa * b.quantity))}</td>
                <td></td>
              </tr>
            ))}
            {d.batches.length === 0 && <tr><td colSpan={6} className="py-4 text-center text-slate-500">No stock yet. Receive a purchase or add opening stock.</td></tr>}
          </tbody>
        </table>
      </div>

      {canAdjust && (
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="card">
            <h2 className="mb-2 font-semibold">Add opening stock</h2>
            <p className="mb-2 text-xs text-slate-500">For stock already in the shop at go-live, or found during a count. New deliveries go through Purchases.</p>
            <ActionForm action={openingStockAction.bind(null, id)} submitLabel="Add stock" resetOnSuccess className="grid grid-cols-2 gap-2">
              <div><label className="label">Batch no</label><input name="batchNo" className="input" required /></div>
              <div><label className="label">Expiry (MM/YYYY)</label><input name="expiry" className="input" placeholder="08/2027" required /></div>
              <div><label className="label">Quantity</label><input name="quantity" type="number" min={1} className="input" required /></div>
              <div><label className="label">Unit</label>
                <select name="unitFactor" className="input">{d.units.map((u) => <option key={u.id} value={u.factor}>{u.name}</option>)}</select></div>
              <div className="col-span-2"><label className="label">Cost of one chosen unit (Rs)</label><input name="cost" className="input" placeholder="e.g. box cost" required /></div>
            </ActionForm>
          </div>
          <div className="card">
            <h2 className="mb-2 font-semibold">Stock adjustment</h2>
            <p className="mb-2 text-xs text-slate-500">Damaged, expired or lost items, or a count correction. Logged with your name (FR-INV-08).</p>
            <ActionForm action={adjustStockAction.bind(null, id)} submitLabel="Save adjustment" resetOnSuccess confirm="Save this stock adjustment?" className="grid grid-cols-2 gap-2">
              <div className="col-span-2"><label className="label">Batch</label>
                <select name="batchId" className="input" required>{d.batches.map((b) => <option key={b.id} value={b.id}>{b.batchNo} · exp {formatExpiry(b.expiryDate)} · {b.quantityText || 0}</option>)}</select></div>
              <div><label className="label">Remove or add</label>
                <select name="direction" className="input"><option value="remove">Remove</option><option value="add">Add (count correction only)</option></select></div>
              <div><label className="label">Reason</label>
                <select name="reason" className="input"><option value="DAMAGED">Damaged</option><option value="EXPIRED">Expired</option><option value="LOST">Lost</option><option value="COUNT_CORRECTION">Count correction</option><option value="OTHER">Other</option></select></div>
              <div><label className="label">Quantity</label><input name="quantity" type="number" min={1} className="input" required /></div>
              <div><label className="label">Unit</label><select name="unitFactor" className="input">{d.units.map((u) => <option key={u.id} value={u.factor}>{u.name}</option>)}</select></div>
              <div className="col-span-2"><label className="label">Note</label><input name="note" className="input" /></div>
            </ActionForm>
          </div>
        </div>
      )}

      <div className="card p-0">
        <h2 className="px-4 pt-3 font-semibold">Recent stock movements</h2>
        <table className="table mt-2">
          <thead><tr><th>When</th><th>Type</th><th>Batch</th><th className="num">Change</th><th>Note</th><th>By</th></tr></thead>
          <tbody>
            {movements.map((mv) => (
              <tr key={mv.id}>
                <td className="text-xs">{formatDateTime(mv.createdAt)}</td>
                <td><span className="badge badge-gray">{mv.type.replace("_", " ")}</span></td>
                <td>{mv.batch.batchNo}</td>
                <td className={`num ${mv.quantityChange < 0 ? "text-red-700" : "text-green-700"}`}>{mv.quantityChange > 0 ? "+" : ""}{mv.quantityChange}</td>
                <td className="text-xs">{mv.note}</td>
                <td className="text-xs">{users.find((u) => u.id === mv.userId)?.fullName}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
