import { apiRoute } from "@/server/api";
import { importTemplate } from "@/server/services/import";

export const dynamic = "force-dynamic";

export const GET = apiRoute("import.run", async () => {
  const buf = await importTemplate();
  return new Response(new Uint8Array(buf), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": 'attachment; filename="medicine-import-template.xlsx"' },
  });
});
