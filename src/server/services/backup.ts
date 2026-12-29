/**
 * Backups (FR-SYS-01..05, NFR-06, NFR-08).
 *
 * pg_dump makes a complete, consistent copy of the database even while counters are selling.
 * The dump is encrypted with AES-256-GCM using a passphrase from .env, so a lost USB stick or a
 * cloud account leak does not expose the pharmacy's data. GCM also detects tampering or damage:
 * a corrupted backup refuses to decrypt instead of restoring garbage.
 *
 * File layout: "PMSBK1" (6 bytes) | salt (16) | iv (12) | ciphertext ... | auth tag (16)
 */
import { spawn } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "node:crypto";
import { createReadStream, createWriteStream, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { PassThrough, Transform } from "node:stream";
import type { Db } from "../db";
import { UserError } from "../errors";
import { assertCan, audit, type Actor } from "./common";
import type { BackupKind } from "@/generated/prisma/enums";
import { APP_TIMEZONE } from "@/lib/domain/dates";

const MAGIC = Buffer.from("PMSBK1");
const KEEP_AUTO = Number(process.env.BACKUP_KEEP || 30);

export function backupDir() {
  return process.env.BACKUP_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), "backups");
}

function pgBin(name: "pg_dump" | "pg_restore") {
  const dir = process.env.PG_BIN_DIR;
  const exe = process.platform === "win32" ? `${name}.exe` : name;
  return dir ? path.join(dir, exe) : exe;
}

/**
 * Connection string for pg_dump / pg_restore. Prisma-only options like ?schema=public are removed
 * (pg_dump rejects them), and the password is passed in the PGPASSWORD environment variable
 * instead of on the command line, where other programs on the PC could see it.
 */
export function pgConnectionString(url = process.env.DATABASE_URL || "") {
  const u = new URL(url);
  const keep = new URLSearchParams();
  const ssl = u.searchParams.get("sslmode");
  if (ssl) keep.set("sslmode", ssl);
  u.search = keep.toString();
  u.password = "";
  return u.toString();
}

function pgEnv(url = process.env.DATABASE_URL || "") {
  const password = decodeURIComponent(new URL(url).password);
  return password ? { ...process.env, PGPASSWORD: password } : process.env;
}

function keyFor(salt: Buffer) {
  const pass = process.env.BACKUP_ENCRYPTION_KEY;
  if (!pass || pass.length < 12) throw new UserError("BACKUP_ENCRYPTION_KEY is missing or too short in .env (at least 12 characters)");
  return scryptSync(pass, salt, 32);
}

function run(cmd: string, args: string[], stdout?: NodeJS.WritableStream, stdin?: NodeJS.ReadableStream): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: [stdin ? "pipe" : "ignore", stdout ? "pipe" : "ignore", "pipe"], env: pgEnv() });
    let err = "";
    child.stderr?.on("data", (d) => (err += d.toString()));
    if (stdout) child.stdout!.pipe(stdout);
    if (stdin) stdin.pipe(child.stdin!);
    child.on("error", (e) => reject(new UserError(`Could not run ${path.basename(cmd)}: ${e.message}. Check PG_BIN_DIR in .env.`)));
    child.on("close", (code) => (code === 0 ? resolve() : reject(new UserError(`${path.basename(cmd)} failed: ${err.trim().split("\n").slice(-3).join(" ")}`))));
  });
}

function stamp(d = new Date()) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: APP_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return `${g("year")}${g("month")}${g("day")}-${g("hour")}${g("minute")}${g("second")}`;
}

/** Encrypts a stream into a .pmsbak file. */
function encryptTo(source: NodeJS.ReadableStream, file: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    let cipher;
    try {
      cipher = createCipheriv("aes-256-gcm", keyFor(salt), iv);
    } catch (e) {
      reject(e);
      return;
    }
    const out = createWriteStream(file);
    out.on("error", reject);
    source.on("error", reject);
    cipher.on("error", reject);
    out.write(Buffer.concat([MAGIC, salt, iv]));
    cipher.pipe(out, { end: false });
    cipher.on("end", () => out.end(cipher.getAuthTag(), () => resolve()));
    source.pipe(cipher);
  });
}

/** Decrypts a .pmsbak file into a plain pg_dump file, checking it was not damaged. */
export async function decryptFile(file: string, outFile: string) {
  const fh = await fs.open(file, "r");
  const { size } = await fh.stat();
  const head = Buffer.alloc(34);
  await fh.read(head, 0, 34, 0);
  const tag = Buffer.alloc(16);
  await fh.read(tag, 0, 16, size - 16);
  await fh.close();
  if (!head.subarray(0, 6).equals(MAGIC)) throw new UserError("This is not a pharmacy backup file");
  const decipher = createDecipheriv("aes-256-gcm", keyFor(head.subarray(6, 22)), head.subarray(22, 34));
  decipher.setAuthTag(tag);
  try {
    await pipeline(createReadStream(file, { start: 34, end: size - 17 }), decipher, createWriteStream(outFile));
  } catch {
    await fs.rm(outFile, { force: true });
    throw new UserError("The backup could not be decrypted. The file is damaged, or BACKUP_ENCRYPTION_KEY is different from when it was made.");
  }
}

async function sha256(file: string) {
  const h = createHash("sha256");
  await pipeline(createReadStream(file), new Transform({ transform(c, _e, cb) { h.update(c); cb(); } }));
  return h.digest("hex");
}

export async function createBackup(db: Db, kind: BackupKind, actor: Actor | null) {
  if (actor) assertCan(actor, "backup.manage");
  const dir = backupDir();
  await fs.mkdir(dir, { recursive: true });
  const fileName = `pms-${stamp()}-${kind.toLowerCase()}.pmsbak`;
  const file = path.join(dir, fileName);
  const dump = new PassThrough();
  // -Fc: compressed custom format, restorable with pg_restore. Consistent snapshot, no locks on sales.
  const dumping = run(pgBin("pg_dump"), ["-Fc", "--no-owner", "--no-privileges", `--dbname=${pgConnectionString()}`], dump);
  try {
    await Promise.all([dumping, encryptTo(dump, file)]);
  } catch (e) {
    await fs.rm(file, { force: true });
    throw e;
  }
  const { size } = await fs.stat(file);
  const record = await db.backupRecord.create({ data: { fileName, kind, sizeBytes: size, sha256: await sha256(file) } });
  await db.settings.update({ where: { id: 1 }, data: { lastBackupAt: record.createdAt } });
  await audit(db, actor, "BACKUP_CREATED", "BackupRecord", record.id, { fileName, kind, sizeBytes: size });
  await pruneOldBackups(db);
  await uploadPendingToCloud(db).catch((e) => console.error("[backup] cloud copy failed:", e));
  return record;
}

/** Keeps the newest 30 automatic backups (FR-SYS-01). Manual and pre-restore backups are kept. */
export async function pruneOldBackups(db: Db) {
  const old = await db.backupRecord.findMany({ where: { kind: "AUTO" }, orderBy: { createdAt: "desc" }, skip: KEEP_AUTO });
  for (const b of old) {
    await fs.rm(path.join(backupDir(), b.fileName), { force: true });
    await db.backupRecord.delete({ where: { id: b.id } });
  }
}

export async function backupFilePath(db: Db, id: number) {
  const b = await db.backupRecord.findUnique({ where: { id } });
  if (!b) throw new UserError("Backup not found");
  const file = path.join(backupDir(), b.fileName);
  await fs.access(file).catch(() => {
    throw new UserError(`Backup file ${b.fileName} is missing from ${backupDir()}`);
  });
  return { record: b, file };
}

/** Copies a backup to a folder or USB drive on the main PC (FR-SYS-02). */
export async function copyBackupTo(db: Db, actor: Actor, id: number, targetDir: string) {
  assertCan(actor, "backup.manage");
  const dir = targetDir.trim();
  if (!dir) throw new UserError("Enter a folder, for example E:\\PMS-Backups");
  const { record, file } = await backupFilePath(db, id);
  await fs.mkdir(dir, { recursive: true }).catch(() => {
    throw new UserError(`Cannot open folder ${dir}. Is the USB drive plugged in?`);
  });
  const target = path.join(dir, record.fileName);
  await fs.copyFile(file, target);
  if ((await sha256(target)) !== record.sha256) throw new UserError("The copy on the drive does not match. Try another drive.");
  await audit(db, actor, "BACKUP_COPIED", "BackupRecord", id, { target });
  return target;
}

/**
 * Restores the database from a backup (FR-SYS-03, NFR-06). A safety backup of the current data
 * is made first, so even a restore by mistake can be undone.
 */
export async function restoreBackup(db: Db, actor: Actor, source: { id: number } | { uploadedFile: string; name: string }) {
  assertCan(actor, "backup.manage");
  const file = "id" in source ? (await backupFilePath(db, source.id)).file : source.uploadedFile;
  const tmp = path.join(os.tmpdir(), `pms-restore-${Date.now()}.dump`);
  await decryptFile(file, tmp); // fails early, before touching data, if the file is bad
  try {
    const safety = await createBackup(db, "PRE_RESTORE", actor);
    await audit(db, actor, "RESTORE_STARTED", "BackupRecord", "id" in source ? source.id : source.name, { safetyBackup: safety.fileName });
    await run(pgBin("pg_restore"), ["--clean", "--if-exists", "--no-owner", "--no-privileges", "--single-transaction", `--dbname=${pgConnectionString()}`, tmp]);
  } finally {
    await fs.rm(tmp, { force: true });
  }
  // The restored database has its own backup list; make sure the files we have on disk are listed.
  await syncBackupRecords(db);
  await audit(db, actor, "RESTORE_COMPLETED", "BackupRecord", "id" in source ? source.id : source.name);
}

/** After a restore, re-list the backup files that exist on disk. */
async function syncBackupRecords(db: Db) {
  const files = (await fs.readdir(backupDir()).catch(() => [] as string[])).filter((f) => f.endsWith(".pmsbak"));
  for (const f of files) {
    const exists = await db.backupRecord.findUnique({ where: { fileName: f } });
    if (exists) continue;
    const full = path.join(backupDir(), f);
    const { size, mtime } = await fs.stat(full);
    const kind: BackupKind = f.includes("-manual") ? "MANUAL" : f.includes("-pre_restore") ? "PRE_RESTORE" : "AUTO";
    await db.backupRecord.create({ data: { fileName: f, kind, sizeBytes: size, sha256: await sha256(full), createdAt: mtime } });
  }
}

// ─────────────── Cloud copy (FR-SYS-05) ───────────────

export function cloudConfigured() {
  return !!(process.env.CLOUD_BACKUP_BUCKET && process.env.CLOUD_BACKUP_ACCESS_KEY_ID && process.env.CLOUD_BACKUP_SECRET_ACCESS_KEY);
}

/**
 * Sends every backup not yet in the cloud. Called after each backup and every 30 minutes, so a
 * copy made while the internet was down goes up as soon as it is back. Files are already
 * encrypted, so the cloud provider only ever sees unreadable data.
 */
export async function uploadPendingToCloud(db: Db) {
  if (!cloudConfigured()) return { uploaded: 0, skipped: "not configured" as const };
  const { S3Client, PutObjectCommand } = await import("@aws-sdk/client-s3");
  const client = new S3Client({
    region: process.env.CLOUD_BACKUP_REGION || "auto",
    endpoint: process.env.CLOUD_BACKUP_ENDPOINT || undefined,
    forcePathStyle: !!process.env.CLOUD_BACKUP_ENDPOINT,
    credentials: { accessKeyId: process.env.CLOUD_BACKUP_ACCESS_KEY_ID!, secretAccessKey: process.env.CLOUD_BACKUP_SECRET_ACCESS_KEY! },
  });
  const pending = await db.backupRecord.findMany({ where: { cloudUploadedAt: null, kind: { in: ["AUTO", "MANUAL"] } }, orderBy: { createdAt: "desc" }, take: 5 });
  let uploaded = 0;
  for (const b of pending) {
    try {
      const file = path.join(backupDir(), b.fileName);
      const body = await fs.readFile(file);
      await client.send(new PutObjectCommand({ Bucket: process.env.CLOUD_BACKUP_BUCKET!, Key: `pms-backups/${b.fileName}`, Body: body, ContentType: "application/octet-stream" }));
      const now = new Date();
      await db.backupRecord.update({ where: { id: b.id }, data: { cloudUploadedAt: now, cloudError: null } });
      await db.settings.update({ where: { id: 1 }, data: { lastCloudBackupAt: now } });
      uploaded++;
    } catch (e) {
      await db.backupRecord.update({ where: { id: b.id }, data: { cloudError: (e as Error).message.slice(0, 300) } });
      break; // probably offline; try again later
    }
  }
  return { uploaded };
}
