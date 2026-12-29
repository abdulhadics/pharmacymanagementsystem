import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { formatDateTime } from "@/lib/domain/dates";
import { ROLE_LABELS } from "@/lib/permissions";
import ActionForm from "@/components/ActionForm";
import SettingsNav from "../SettingsNav";
import { createUserAction, resetPasswordAction, updateUserAction } from "../actions";

export const dynamic = "force-dynamic";

/** User management (FR-AUTH-03): create, edit, deactivate and reset passwords. Users are never deleted, so history keeps their name. */
export default async function UsersPage() {
  await requirePage("users.manage");
  const users = await prisma.user.findMany({ orderBy: [{ active: "desc" }, { fullName: "asc" }] });
  const lastLogin = await prisma.session.groupBy({ by: ["userId"], _max: { createdAt: true } });
  return (
    <div className="space-y-3">
      <h1 className="page-title">Settings</h1>
      <SettingsNav active="/settings/users" />
      <div className="grid gap-3 lg:grid-cols-[1fr_320px]">
        <div className="space-y-2">
          {users.map((u) => (
            <details key={u.id} className={`card ${u.active ? "" : "opacity-60"}`}>
              <summary className="flex cursor-pointer items-center justify-between">
                <span><b>{u.fullName}</b> <span className="text-slate-500">@{u.username}</span> <span className="badge badge-gray ml-1">{ROLE_LABELS[u.role]}</span> {!u.active && <span className="badge badge-red">Inactive</span>}</span>
                <span className="text-xs text-slate-500">Last sign-in: {(() => { const d = lastLogin.find((l) => l.userId === u.id)?._max.createdAt; return d ? formatDateTime(d) : "never"; })()}</span>
              </summary>
              <div className="mt-3 grid gap-4 md:grid-cols-2">
                <ActionForm action={updateUserAction.bind(null, u.id)} className="space-y-2">
                  <div><label className="label">Full name</label><input name="fullName" defaultValue={u.fullName} className="input" /></div>
                  <div><label className="label">Role</label><select name="role" defaultValue={u.role} className="input"><option value="ADMIN">Admin</option><option value="PHARMACIST">Pharmacist</option><option value="CASHIER">Cashier</option></select></div>
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={u.active} /> Active (untick to deactivate)</label>
                </ActionForm>
                <ActionForm action={resetPasswordAction.bind(null, u.id)} submitLabel="Reset password" resetOnSuccess className="space-y-2">
                  <div><label className="label">New password (8+ characters)</label><input name="password" type="password" className="input" autoComplete="new-password" required /></div>
                  <div><label className="label">Repeat</label><input name="password2" type="password" className="input" autoComplete="new-password" required /></div>
                </ActionForm>
              </div>
            </details>
          ))}
        </div>
        <div className="card h-fit">
          <h2 className="mb-2 font-semibold">New user</h2>
          <ActionForm action={createUserAction} submitLabel="Create user" resetOnSuccess className="space-y-2">
            <div><label className="label">Full name</label><input name="fullName" className="input" required /></div>
            <div><label className="label">Username</label><input name="username" className="input" required /></div>
            <div><label className="label">Role</label><select name="role" className="input"><option value="CASHIER">Cashier</option><option value="PHARMACIST">Pharmacist</option><option value="ADMIN">Admin</option></select></div>
            <div><label className="label">Password (8+ characters)</label><input name="password" type="password" className="input" autoComplete="new-password" required /></div>
            <div><label className="label">Repeat password</label><input name="password2" type="password" className="input" autoComplete="new-password" required /></div>
          </ActionForm>
          <p className="mt-3 text-xs text-slate-500">Cashier: POS and customer payments only. Pharmacist: everything except users, settings and profit. Admin: everything.</p>
        </div>
      </div>
    </div>
  );
}
