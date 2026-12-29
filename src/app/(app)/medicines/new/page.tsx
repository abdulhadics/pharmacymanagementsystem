import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { getSettings } from "@/server/services/common";
import { can } from "@/lib/permissions";
import MedicineForm from "../MedicineForm";

export const dynamic = "force-dynamic";

export default async function NewMedicine() {
  const user = await requirePage("medicines.edit");
  const settings = await getSettings(prisma);
  return (
    <div className="space-y-3">
      <h1 className="page-title">New medicine</h1>
      <MedicineForm
        id={null}
        rounding={settings.looseRounding}
        canEditPrices={can(user.role, "prices.edit")}
        initial={{
          brandName: "", genericName: "", strength: "", form: "Tablet", manufacturer: "", category: "", barcode: "", allowLooseSale: true, reorderLevel: 0,
          units: [
            { name: "Tablet", factor: 1, salePricePaisa: null, purchasePricePaisa: null, barcode: null },
            { name: "Strip", factor: 10, salePricePaisa: null, purchasePricePaisa: null, barcode: null },
          ],
        }}
      />
    </div>
  );
}
