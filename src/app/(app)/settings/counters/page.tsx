import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import ActionForm from "@/components/ActionForm";
import SettingsNav from "../SettingsNav";
import { saveCounterAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function CountersPage() {
  await requirePage("settings.manage");
  const counters = await prisma.counter.findMany({ orderBy: { name: "asc" } });
  return (
    <div className="space-y-3">
      <h1 className="page-title">Settings</h1>
      <SettingsNav active="/settings/counters" />
      <p className="max-w-3xl text-sm text-slate-600">
        Each computer chooses its counter on the sign-in screen, and remembers it. Receipts print through the counter&apos;s Windows printer driver at the width set here.
        See the README for Chrome&apos;s silent (kiosk) printing so receipts print without a dialog.
      </p>
      <div className="grid gap-3 md:grid-cols-3">
        {counters.map((c) => (
          <div key={c.id} className="card">
            <ActionForm action={saveCounterAction.bind(null, c.id)} className="space-y-2">
              <div><label className="label">Name</label><input name="name" defaultValue={c.name} className="input" /></div>
              <div><label className="label">Receipt width</label><select name="receiptWidthMm" defaultValue={c.receiptWidthMm} className="input"><option value={80}>80 mm</option><option value={58}>58 mm</option></select></div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="openCashDrawer" defaultChecked={c.openCashDrawer} /> Cash drawer on printer</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={c.active} /> Active</label>
            </ActionForm>
          </div>
        ))}
        <div className="card">
          <h2 className="mb-2 font-semibold">Add counter</h2>
          <ActionForm action={saveCounterAction.bind(null, null)} submitLabel="Add" resetOnSuccess className="space-y-2">
            <div><label className="label">Name</label><input name="name" className="input" required placeholder="Counter 3" /></div>
            <div><label className="label">Receipt width</label><select name="receiptWidthMm" className="input"><option value={80}>80 mm</option><option value={58}>58 mm</option></select></div>
          </ActionForm>
        </div>
      </div>
    </div>
  );
}
