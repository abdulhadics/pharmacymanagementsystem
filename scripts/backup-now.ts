/** Makes a backup from the command line (for Windows Task Scheduler or before an update). */
import "dotenv/config";
import { createPrismaClient } from "../src/server/db";
import { createBackup } from "../src/server/services/backup";

const db = createPrismaClient();
createBackup(db, "MANUAL", null)
  .then((b) => console.log(`Backup saved: ${b.fileName} (${Math.round(b.sizeBytes / 1024)} KB)`))
  .catch((e) => {
    console.error("Backup failed:", e.message);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
