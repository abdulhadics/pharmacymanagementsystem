import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { prisma } from "@/server/db";
import { apiRoute } from "@/server/api";
import { backupFilePath } from "@/server/services/backup";
import { audit } from "@/server/services/common";

export const dynamic = "force-dynamic";

/** Download a backup file to save it anywhere (FR-SYS-02). The file is encrypted. */
export const GET = apiRoute<{ params: Promise<{ id: string }> }>("backup.manage", async (_req, user, ctx) => {
  const { id } = await ctx.params;
  const { record, file } = await backupFilePath(prisma, Number(id));
  await audit(prisma, user, "BACKUP_DOWNLOADED", "BackupRecord", record.id);
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
    headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${record.fileName}"`, "Content-Length": String(record.sizeBytes) },
  });
});
