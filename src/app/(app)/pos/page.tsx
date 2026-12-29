import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { getSettings } from "@/server/services/common";
import { can } from "@/lib/permissions";
import PosScreen from "./PosScreen";

export const dynamic = "force-dynamic";

export default async function PosPage() {
  const user = await requirePage("pos.sell");
  if (!user.counterId) {
    return (
      <div className="card max-w-lg">
        <h1 className="page-title mb-2">This computer is not a counter</h1>
        <p className="text-sm text-slate-600">
          You signed in as &quot;Back office&quot;. To make bills, sign out and sign in again choosing <b>Counter 1</b> or <b>Counter 2</b>.
          Each bill records the counter it was made on (FR-CTR-05).
        </p>
      </div>
    );
  }
  const [settings, counter] = await Promise.all([getSettings(prisma), prisma.counter.findUnique({ where: { id: user.counterId } })]);
  return (
    <PosScreen
      counterName={counter?.name ?? "Counter"}
      userName={user.name}
      limits={{ maxItemDiscountPct: settings.maxItemDiscountPct, maxBillDiscountPct: settings.maxBillDiscountPct, bypass: can(user.role, "discount.bypassLimits") }}
      canReturn={can(user.role, "pos.return")}
    />
  );
}
