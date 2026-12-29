import { cookies } from "next/headers";
import { prisma } from "@/server/db";
import { COUNTER_COOKIE } from "@/server/session";
import { getSettings } from "@/server/services/common";
import LoginForm from "./LoginForm";

export const dynamic = "force-dynamic";

const REASONS: Record<string, string> = {
  idle: "The screen was locked because it was idle. Please sign in again.",
  inactive: "This account has been deactivated. Ask Admin.",
  signin: "Please sign in.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const { reason } = await searchParams;
  const [settings, counters, userCount] = await Promise.all([
    getSettings(prisma),
    prisma.counter.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
    prisma.user.count(),
  ]);
  const remembered = (await cookies()).get(COUNTER_COOKIE)?.value ?? "";
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-brand-700 text-2xl font-bold text-white">℞</div>
          <h1 className="text-xl font-semibold">{settings.pharmacyName}</h1>
          <p className="text-sm text-slate-500">Pharmacy Management System</p>
        </div>
        <div className="card">
          {reason && REASONS[reason] && <p className="mb-3 rounded bg-amber-50 p-2 text-sm text-amber-900">{REASONS[reason]}</p>}
          {userCount === 0 ? (
            <p className="text-sm text-slate-700">
              No users yet. Run <code className="kbd">npm run db:seed</code> on the main computer to create the first Admin account.
            </p>
          ) : (
            <LoginForm counters={counters.map((c) => ({ id: c.id, name: c.name }))} remembered={remembered} />
          )}
        </div>
      </div>
    </main>
  );
}
