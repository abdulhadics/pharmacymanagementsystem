import { prisma } from "@/server/db";
import { requirePage } from "@/server/session";
import { getSettings } from "@/server/services/common";
import { backupDir, cloudConfigured } from "@/server/services/backup";
import { formatDateTime } from "@/lib/domain/dates";
import ActionForm from "@/components/ActionForm";
import SettingsNav from "../SettingsNav";
import { backupNowAction, copyBackupAction, restoreBackupAction } from "../actions";
import RestoreUpload from "./RestoreUpload";

export const dynamic = "force-dynamic";

/** Backups (FR-SYS-01..05). */
export default async function BackupPage() {
  await requirePage("backup.manage");
  const [settings, backups] = await Promise.all([getSettings(prisma), prisma.backupRecord.findMany({ orderBy: { createdAt: "desc" }, take: 60 })]);
  const cloud = cloudConfigured();
  return (
    <div className="space-y-3">
      <h1 className="page-title">Settings</h1>
      <SettingsNav active="/settings/backup" />
      <div className="grid gap-3 md:grid-cols-3">
        <div className="card">
          <div className="label">Last backup</div>
          <div className="text-lg font-semibold">{settings.lastBackupAt ? formatDateTime(settings.lastBackupAt) : "Never"}</div>
          <div className="text-xs text-slate-500">Automatic daily at {process.env.BACKUP_DAILY_AT || "22:30"}, plus a catch-up if the PC was off. Last {process.env.BACKUP_KEEP || 30} kept.</div>
        </div>
        <div className="card">
          <div className="label">Last cloud copy</div>
          <div className="text-lg font-semibold">{cloud ? (settings.lastCloudBackupAt ? formatDateTime(settings.lastCloudBackupAt) : "Not yet") : "Not set up"}</div>
          <div className="text-xs text-slate-500">{cloud ? "Encrypted copies go up when the internet is available." : "Add CLOUD_BACKUP_* values to .env to switch this on (see README)."}</div>
        </div>
        <div className="card">
          <div className="label">Backup folder on this PC</div>
          <div className="break-all font-mono text-xs">{backupDir()}</div>
          <ActionForm action={async () => { "use server"; return backupNowAction(); }} submitLabel="Back up now" />
        </div>
      </div>
      <div className="card p-0">
        <table className="table">
          <thead><tr><th>Backup</th><th>Made</th><th>Type</th><th className="num">Size</th><th>Cloud</th><th>Download</th><th>Copy to USB / folder</th><th>Restore</th></tr></thead>
          <tbody>
            {backups.map((b) => (
              <tr key={b.id}>
                <td className="font-mono text-xs">{b.fileName}</td>
                <td className="text-xs">{formatDateTime(b.createdAt)}</td>
                <td><span className="badge badge-gray">{b.kind.replace("_", " ").toLowerCase()}</span></td>
                <td className="num text-xs">{(b.sizeBytes / 1024).toFixed(0)} KB</td>
                <td className="text-xs">{b.cloudUploadedAt ? <span className="badge badge-green">Uploaded</span> : b.cloudError ? <span className="badge badge-amber" title={b.cloudError}>Waiting</span> : "-"}</td>
                <td><a className="link text-xs" href={`/api/backup/${b.id}`}>Download</a></td>
                <td>
                  <ActionForm action={copyBackupAction.bind(null, b.id)} submitLabel="Copy" inline>
                    <input name="dir" className="input w-36 py-0.5 text-xs" placeholder="E:\PMS-Backups" />
                  </ActionForm>
                </td>
                <td>
                  <ActionForm action={restoreBackupAction.bind(null, b.id)} submitLabel="Restore" inline danger confirm="Restore will REPLACE all current data with this backup. A safety backup is made first. Both counters should stop billing. Continue?">
                    <input name="confirm" className="input w-24 py-0.5 text-xs" placeholder="type RESTORE" />
                  </ActionForm>
                </td>
              </tr>
            ))}
            {backups.length === 0 && <tr><td colSpan={8} className="py-6 text-center text-slate-500">No backups yet. Press &quot;Back up now&quot;.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="card max-w-xl">
        <h2 className="mb-1 font-semibold">Restore from a file (USB or another PC)</h2>
        <p className="mb-2 text-xs text-slate-500">Choose a .pmsbak file. It must have been made with the same backup passphrase.</p>
        <RestoreUpload />
      </div>
    </div>
  );
}
