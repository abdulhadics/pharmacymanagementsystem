/**
 * Who may do what (SRS 2.2, FR-AUTH-02, NFR-07). One table in one place, used by the menu,
 * by every page and by every server action, so the rules cannot drift apart.
 */
export type Role = "ADMIN" | "PHARMACIST" | "CASHIER";

export const PERMISSIONS = {
  "dashboard.view": ["ADMIN", "PHARMACIST", "CASHIER"],
  "pos.sell": ["ADMIN", "PHARMACIST", "CASHIER"],
  "pos.return": ["ADMIN", "PHARMACIST"],
  "pos.reprint": ["ADMIN", "PHARMACIST", "CASHIER"],
  "medicines.view": ["ADMIN", "PHARMACIST"],
  "medicines.edit": ["ADMIN", "PHARMACIST"],
  "prices.edit": ["ADMIN"],
  "stock.view": ["ADMIN", "PHARMACIST"],
  "stock.adjust": ["ADMIN", "PHARMACIST"],
  "purchases.manage": ["ADMIN", "PHARMACIST"],
  "suppliers.view": ["ADMIN", "PHARMACIST"],
  "suppliers.edit": ["ADMIN"],
  "suppliers.pay": ["ADMIN"],
  "customers.view": ["ADMIN", "PHARMACIST", "CASHIER"],
  "customers.edit": ["ADMIN", "PHARMACIST"],
  "customers.payment": ["ADMIN", "PHARMACIST", "CASHIER"],
  "customers.reverse": ["ADMIN"],
  "reports.sales": ["ADMIN", "PHARMACIST"],
  "reports.stock": ["ADMIN", "PHARMACIST"],
  "reports.profit": ["ADMIN"],
  "reports.suppliers": ["ADMIN", "PHARMACIST"],
  "reports.customers": ["ADMIN", "PHARMACIST"],
  "users.manage": ["ADMIN"],
  "settings.manage": ["ADMIN"],
  "backup.manage": ["ADMIN"],
  "import.run": ["ADMIN"],
  "audit.view": ["ADMIN"],
  "discount.bypassLimits": ["ADMIN"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: "Admin",
  PHARMACIST: "Pharmacist",
  CASHIER: "Cashier",
};
