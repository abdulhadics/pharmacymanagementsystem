import { requirePage } from "@/server/session";
import ActionForm from "@/components/ActionForm";
import { resetPasswordAction } from "../settings/actions";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const user = await requirePage();
  return (
    <div className="max-w-sm space-y-3">
      <h1 className="page-title">Change my password</h1>
      <p className="text-sm text-slate-500">Signed in as {user.name} (@{user.username}). You will need to sign in again afterwards.</p>
      <ActionForm action={resetPasswordAction.bind(null, user.userId)} submitLabel="Change password" resetOnSuccess className="card space-y-2">
        <div><label className="label">New password (8+ characters)</label><input name="password" type="password" className="input" autoComplete="new-password" required /></div>
        <div><label className="label">Repeat</label><input name="password2" type="password" className="input" autoComplete="new-password" required /></div>
      </ActionForm>
    </div>
  );
}
