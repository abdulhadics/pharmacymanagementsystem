import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { getSettings } from "@/server/services/common";
import ActionForm from "@/components/ActionForm";
import SettingsNav from "./SettingsNav";
import { saveSettingsAction } from "./actions";

export const dynamic = "force-dynamic";

/** Pharmacy settings (FR-SYS-04). The rounding rule and credit-limit policy answer SRS 9.1 points 3 and 5. */
export default async function SettingsPage() {
  await requirePage("settings.manage");
  const s = await getSettings(prisma);
  return (
    <div className="space-y-3">
      <h1 className="page-title">Settings</h1>
      <SettingsNav active="/settings" />
      <ActionForm action={saveSettingsAction} submitLabel="Save settings" className="card grid max-w-3xl gap-3 md:grid-cols-2">
        <div><label className="label">Pharmacy name</label><input name="pharmacyName" defaultValue={s.pharmacyName} className="input" required /></div>
        <div><label className="label">Licence no</label><input name="licenceNo" defaultValue={s.licenceNo} className="input" /></div>
        <div><label className="label">Address</label><input name="address" defaultValue={s.address} className="input" /></div>
        <div><label className="label">Phone</label><input name="phone" defaultValue={s.phone} className="input" /></div>
        <div className="md:col-span-2"><label className="label">Receipt footer</label><textarea name="receiptFooter" defaultValue={s.receiptFooter} className="input" rows={2} /></div>
        <div><label className="label">Near-expiry window (days)</label><input name="nearExpiryDays" type="number" defaultValue={s.nearExpiryDays} className="input" /></div>
        <div><label className="label">Lock screen after idle (minutes)</label><input name="idleLockMinutes" type="number" defaultValue={s.idleLockMinutes} className="input" /></div>
        <div><label className="label">Max item discount (%)</label><input name="maxItemDiscountPct" type="number" defaultValue={s.maxItemDiscountPct} className="input" /></div>
        <div><label className="label">Max bill discount (%)</label><input name="maxBillDiscountPct" type="number" defaultValue={s.maxBillDiscountPct} className="input" /></div>
        <div>
          <label className="label">Loose price rounding</label>
          <select name="looseRounding" defaultValue={s.looseRounding} className="input">
            <option value="NEAREST_RUPEE">Nearest rupee (3.33 → 3, 3.50 → 4)</option>
            <option value="UP_RUPEE">Always up to the next rupee (3.01 → 4)</option>
            <option value="NEAREST_HALF">Nearest 50 paisa</option>
            <option value="NONE">No rounding (keep paisa)</option>
          </select>
        </div>
        <div>
          <label className="label">When udhaar passes the credit limit</label>
          <select name="creditLimitPolicy" defaultValue={s.creditLimitPolicy} className="input">
            <option value="WARN">Warn, but allow after confirmation</option>
            <option value="BLOCK">Block the sale (Admin can still override)</option>
          </select>
        </div>
      </ActionForm>
    </div>
  );
}
