import Link from "next/link";
import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { getSettings } from "@/server/services/common";
import { can, ROLE_LABELS, type Permission } from "@/lib/permissions";
import { logoutAction } from "../login/actions";
import SessionWatcher from "@/components/SessionWatcher";
import NavLink from "@/components/NavLink";

export const dynamic = "force-dynamic";

const NAV: { href: string; label: string; permission: Permission; key?: string }[] = [
  { href: "/dashboard", label: "Dashboard", permission: "dashboard.view" },
  { href: "/pos", label: "POS", permission: "pos.sell", key: "F2" },
  { href: "/sales", label: "Bills & returns", permission: "pos.reprint" },
  { href: "/medicines", label: "Medicines", permission: "medicines.view" },
  { href: "/stock", label: "Stock", permission: "stock.view" },
  { href: "/purchases", label: "Purchases", permission: "purchases.manage" },
  { href: "/suppliers", label: "Suppliers", permission: "suppliers.view" },
  { href: "/customers", label: "Customers", permission: "customers.view" },
  { href: "/reports", label: "Reports", permission: "reports.sales" },
  { href: "/settings", label: "Settings", permission: "settings.manage" },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePage();
  const [settings, counter] = await Promise.all([
    getSettings(prisma),
    user.counterId ? prisma.counter.findUnique({ where: { id: user.counterId } }) : null,
  ]);
  const items = NAV.filter((n) => can(user.role, n.permission));
  return (
    <div className="flex min-h-screen">
      <aside className="no-print flex w-52 shrink-0 flex-col bg-slate-900 text-slate-100">
        <div className="border-b border-slate-800 px-4 py-3">
          <div className="text-sm font-semibold leading-tight">{settings.pharmacyName}</div>
          <div className="text-xs text-slate-400">Pharmacy Management</div>
        </div>
        <nav className="flex-1 space-y-0.5 p-2">
          {items.map((n) => (
            <NavLink key={n.href} href={n.href} label={n.label} hotkey={n.key} />
          ))}
        </nav>
        <div className="border-t border-slate-800 p-3 text-xs">
          <div className="font-medium">{user.name}</div>
          <div className="text-slate-400">
            {ROLE_LABELS[user.role]} · {counter ? counter.name : "Back office"}
          </div>
          <div className="mt-2 flex gap-2">
            <Link href="/account" className="text-slate-300 hover:text-white">Password</Link>
            <form action={async () => { "use server"; await logoutAction(); }}>
              <button className="text-slate-300 hover:text-white">Sign out</button>
            </form>
          </div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <SessionWatcher idleMinutes={settings.idleLockMinutes} />
        <main className="flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
