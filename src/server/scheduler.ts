import cron from "node-cron";
import { prisma } from "./db";
import { createBackup, uploadPendingToCloud } from "./services/backup";
import { APP_TIMEZONE } from "@/lib/domain/dates";

let started = false;

/**
 * - Daily backup at BACKUP_DAILY_AT (default 22:30, shop time).
 * - Every 30 minutes: if the PC was off at backup time and there is no backup in the last
 *   26 hours, make one now ("catch-up"); and retry any cloud copies that are still waiting
 *   for the internet.
 */
export function startScheduler() {
  if (started) return;
  started = true;
  const [h, m] = (process.env.BACKUP_DAILY_AT || "22:30").split(":").map(Number);
  cron.schedule(`${m || 0} ${h || 22} * * *`, () => void dailyBackup("scheduled"), { timezone: APP_TIMEZONE });
  cron.schedule("*/30 * * * *", () => void catchUp(), { timezone: APP_TIMEZONE });
  setTimeout(() => void catchUp(), 60_000);
  console.log(`[scheduler] daily backup at ${h}:${String(m).padStart(2, "0")} ${APP_TIMEZONE}`);
}

let running = false;
async function dailyBackup(why: string) {
  if (running) return;
  running = true;
  try {
    const b = await createBackup(prisma, "AUTO", null);
    console.log(`[backup] ${why}: ${b.fileName}`);
  } catch (e) {
    console.error(`[backup] ${why} failed:`, (e as Error).message);
  } finally {
    running = false;
  }
}

async function catchUp() {
  const last = await prisma.backupRecord.findFirst({ where: { kind: { in: ["AUTO", "MANUAL"] } }, orderBy: { createdAt: "desc" } }).catch(() => null);
  if (!last || Date.now() - last.createdAt.getTime() > 26 * 3600_000) await dailyBackup("catch-up");
  await uploadPendingToCloud(prisma).catch((e) => console.error("[backup] cloud retry:", (e as Error).message));
}
