import { prisma } from "@/server/db";
import { apiRoute } from "@/server/api";
import { previewImport, runImport } from "@/server/services/import";
import { UserError } from "@/server/errors";

export const dynamic = "force-dynamic";

export const POST = apiRoute("import.run", async (req, user) => {
  const mode = new URL(req.url).searchParams.get("mode");
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw new UserError("Choose a file");
  if (file.size > 20 * 1024 * 1024) throw new UserError("File is larger than 20 MB");
  const buf = Buffer.from(await file.arrayBuffer());
  if (mode === "run") return { ok: true, result: await runImport(prisma, user, buf, file.name) };
  return { ok: true, preview: await previewImport(buf, file.name) };
});
