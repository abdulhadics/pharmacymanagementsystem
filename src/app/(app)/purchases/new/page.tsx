import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { todayKey } from "@/lib/domain/dates";
import PurchaseForm from "../PurchaseForm";

export const dynamic = "force-dynamic";

export default async function NewPurchase() {
  await requirePage("purchases.manage");
  const suppliers = await prisma.supplier.findMany({ where: { active: true }, orderBy: { name: "asc" } });
  if (!suppliers.length) {
    return <div className="card">Add a supplier first. <Link className="link" href="/suppliers">Suppliers</Link></div>;
  }
  const units = await prisma.medicineUnit.findMany({ select: { medicineId: true, name: true, purchasePricePaisa: true } });
  const unitCosts: Record<number, Record<string, number | null>> = {};
  for (const u of units) (unitCosts[u.medicineId] ??= {})[u.name] = u.purchasePricePaisa;
  return (
    <div className="space-y-3">
      <h1 className="page-title">Receive purchase</h1>
      <PurchaseForm suppliers={suppliers.map((s) => ({ id: s.id, name: s.name }))} today={todayKey()} unitCosts={unitCosts} />
    </div>
  );
}
