import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { prisma } from "@/server/db";
import { apiRoute } from "@/server/api";
import { restoreBackup } from "@/server/services/backup";
import { UserError } from "@/server/errors";

export const dynamic = "force-dynamic";

export const POST = apiRoute("backup.manage", async (req, user) => {
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw new UserError("Choose a backup file");
  if (String(form.get("confirm")).toUpperCase() !== "RESTORE") throw new UserError("Type RESTORE to confirm");
  const tmp = path.join(os.tmpdir(), `pms-upload-${Date.now()}.pmsbak`);
  await fs.writeFile(tmp, Buffer.from(await file.arrayBuffer()));
  try {
    await restoreBackup(prisma, user, { uploadedFile: tmp, name: file.name });
  } finally {
    await fs.rm(tmp, { force: true });
  }
  return { ok: true };
});
