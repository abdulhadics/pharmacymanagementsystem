import { requirePage } from "@/server/session";
import SettingsNav from "../SettingsNav";
import ImportClient from "./ImportClient";

export const dynamic = "force-dynamic";

export default async function ImportPage() {
  await requirePage("import.run");
  return (
    <div className="space-y-3">
      <h1 className="page-title">Settings</h1>
      <SettingsNav active="/settings/import" />
      <div className="card max-w-4xl space-y-2 text-sm">
        <h2 className="font-semibold">Import medicines and opening stock from Excel or CSV (FR-INV-09)</h2>
        <ol className="list-decimal space-y-1 pl-5 text-slate-700">
          <li><a className="link" href="/api/import/template">Download the template</a>, or use your own sheet with similar column names.</li>
          <li>Choose the file and press <b>Check file</b>. Nothing is saved yet; every row with a problem is listed with its row number.</li>
          <li>Fix rows in Excel if you like, then press <b>Import valid rows</b>. Running it again does not duplicate medicines.</li>
        </ol>
      </div>
      <ImportClient />
    </div>
  );
}
