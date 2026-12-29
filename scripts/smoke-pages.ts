/**
 * Opens every page of a running server as each role and reports any page that fails.
 *   npx tsx scripts/smoke-pages.ts [http://localhost:3000]
 * Signs in through the same login code the app uses (needs the demo users from `npm run db:seed -- --demo`).
 */
import "dotenv/config";
import { createPrismaClient } from "../src/server/db";
import { login } from "../src/server/services/auth";

const base = process.argv[2] || "http://localhost:3000";
const db = createPrismaClient();

const PAGES = [
  "/dashboard", "/pos", "/sales", "/medicines", "/medicines/new", "/medicines/1", "/medicines/1?edit=1", "/stock", "/stock?tab=low", "/stock?tab=expiry",
  "/stock?tab=expired", "/stock?tab=reorder", "/stock?tab=adjustments", "/purchases", "/purchases/new", "/suppliers", "/suppliers/1", "/customers",
  "/customers?owing=1", "/customers/1", "/reports", "/reports/sales-by-day?preset=30d", "/reports/bills", "/reports/sales-by-user", "/reports/sales-by-counter",
  "/reports/sales-by-payment", "/reports/sales-by-medicine", "/reports/profit-by-medicine", "/reports/profit-by-day", "/reports/stock", "/reports/low-stock",
  "/reports/near-expiry", "/reports/expired", "/reports/purchases", "/reports/purchase-returns", "/reports/supplier-balances", "/reports/credit-sales",
  "/reports/outstanding", "/settings", "/settings/users", "/settings/counters", "/settings/backup", "/settings/import", "/settings/audit", "/account",
  "/api/reports/sales-by-day?format=pdf", "/api/reports/stock?format=xlsx", "/api/reports/bills?format=csv", "/api/import/template",
  "/api/medicines/search?q=pan", "/api/customers/search?q=a", "/api/health",
];

async function main() {
  const extra: string[] = [];
  const sale = await db.sale.findFirst({ orderBy: { id: "desc" } });
  if (sale) extra.push(`/sales/${sale.id}`, `/receipt/${sale.id}`);
  const purchase = await db.purchase.findFirst();
  if (purchase) extra.push(`/purchases/${purchase.id}`);
  const pay = await db.payment.findFirst({ where: { partyType: "CUSTOMER" } });
  if (pay) extra.push(`/receipt/payment/${pay.id}`);
  const ret = await db.salesReturn.findFirst();
  if (ret) extra.push(`/receipt/return/${ret.id}`);

  let failures = 0;
  for (const [username, password] of [["admin", process.env.SEED_ADMIN_PASSWORD || "ChangeMe@123"], ["pharmacist", "Demo@1234"], ["cashier", "Demo@1234"]]) {
    const { token, user } = await login(db, username, password, 1);
    const counts: Record<string, number> = {};
    for (const path of [...PAGES, ...extra]) {
      const res = await fetch(base + path, { headers: { cookie: `pms_session=${token}` }, redirect: "manual" });
      const body = res.status === 200 && (res.headers.get("content-type") || "").includes("html") ? await res.text() : "";
      const broken = res.status >= 500 || /Application error|Unhandled Runtime Error|This page couldn.t load/i.test(body);
      const label = res.status === 307 || res.status === 308 ? `redirect → ${res.headers.get("location")}` : String(res.status);
      const key = label.startsWith("redirect") ? (label.includes("not-allowed") ? "not-allowed" : label) : label;
      counts[key] = (counts[key] ?? 0) + 1;
      if (broken) {
        failures++;
        console.log(`FAIL ${user.role} ${path} -> ${label}`);
      }
    }
    console.log(`${user.role}:`, JSON.stringify(counts));
  }
  console.log(failures ? `${failures} failing pages` : "All pages OK");
  process.exitCode = failures ? 1 : 0;
}
main().finally(() => db.$disconnect());
