/**
 * Runs the whole system on the main shop PC: PostgreSQL + the app. No setup by hand.
 * Windows starts "node pms.mjs run" with the PC (see service.ps1). First run creates the database.
 *
 * Programs live in the install folder. Data (database, backups, passwords, logs) lives in
 * C:\ProgramData\PharmacyPMS, which updates and uninstall never touch.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(APP, "server");
const PGBIN = process.env.PMS_PGBIN || path.join(APP, "pgsql", "bin");
const DATA = process.env.PMS_DATA || path.join(process.env.ProgramData || "/var/lib", "PharmacyPMS");
const DB_DIR = path.join(DATA, "db");
const LOGS = path.join(DATA, "logs");
const CONFIG = path.join(DATA, "config.json");
const FIRST_RUN = path.join(DATA, "first-run.txt"); // admin password chosen in the installer; deleted after use
const STOP = path.join(DATA, "stop.request");
const DB_PORT = 54329;
const APP_PORT = Number(process.env.PMS_PORT || 3000);
const exe = (n) => path.join(PGBIN, process.platform === "win32" ? `${n}.exe` : n);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.mkdirSync(LOGS, { recursive: true });
const logFile = path.join(LOGS, "pms.log");
if (fs.existsSync(logFile) && fs.statSync(logFile).size > 5_000_000) fs.renameSync(logFile, path.join(LOGS, "pms.old.log"));
const logFd = fs.openSync(logFile, "a");
const log = (m) => fs.writeSync(logFd, `${new Date().toISOString()} ${m}\n`);

const { Client } = createRequire(path.join(SERVER, "package.json"))("pg");

function run(cmd, args, env = process.env) {
  // Output goes to the log file, never to a pipe: PostgreSQL would keep a pipe open and block us.
  const r = spawnSync(cmd, args, { stdio: ["ignore", logFd, logFd], env, cwd: SERVER, windowsHide: true });
  if (r.error) throw r.error;
  return r.status;
}

function config() {
  if (fs.existsSync(CONFIG)) return JSON.parse(fs.readFileSync(CONFIG, "utf8"));
  if (fs.existsSync(path.join(DB_DIR, "PG_VERSION"))) throw new Error(`${CONFIG} is missing but a database exists. Put config.json back; do not reinstall.`);
  const c = { superPassword: randomBytes(24).toString("hex"), appPassword: randomBytes(24).toString("hex"), backupKey: randomBytes(16).toString("hex").match(/.{8}/g).join("-") };
  fs.writeFileSync(CONFIG, JSON.stringify(c, null, 2));
  return c;
}

function appEnv(c) {
  return {
    ...process.env,
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    DATABASE_URL: `postgresql://pms_app:${c.appPassword}@127.0.0.1:${DB_PORT}/pms`,
    APP_TIMEZONE: c.timezone || "Asia/Karachi",
    BACKUP_DIR: path.join(DATA, "backups"),
    BACKUP_ENCRYPTION_KEY: c.backupKey,
    BACKUP_DAILY_AT: c.backupDailyAt || "22:30",
    PG_BIN_DIR: PGBIN,
    ...(c.env || {}), // optional extras, e.g. CLOUD_BACKUP_*
  };
}

async function connect(c, database, user = "postgres") {
  const client = new Client({ host: "127.0.0.1", port: DB_PORT, user, password: user === "postgres" ? c.superPassword : c.appPassword, database, connectionTimeoutMillis: 5000 });
  client.on("error", () => {});
  await client.connect();
  return client;
}

async function dbUp(c) {
  try {
    const x = await connect(c, "postgres");
    await x.end();
    return true;
  } catch {
    return false;
  }
}

async function ensureDatabaseServer(c) {
  if (await dbUp(c)) return;
  if (!fs.existsSync(path.join(DB_DIR, "PG_VERSION"))) {
    log("Creating the database (first run)");
    fs.rmSync(DB_DIR, { recursive: true, force: true }); // only ever a half-made first run: no PG_VERSION means no data
    const pw = path.join(DATA, "pw.tmp");
    fs.writeFileSync(pw, c.superPassword);
    const code = run(exe("initdb"), ["-D", DB_DIR, "-U", "postgres", "-A", "scram-sha-256", `--pwfile=${pw}`, "-E", "UTF8", "--locale=C"]);
    fs.rmSync(pw, { force: true });
    if (code !== 0) throw new Error(`initdb failed (${code})`);
  }
  log("Starting PostgreSQL");
  run(exe("pg_ctl"), ["start", "-D", DB_DIR, "-w", "-t", "120", "-l", path.join(LOGS, "postgres.log"), "-o", `-p ${DB_PORT} -h 127.0.0.1`]);
  for (let i = 0; i < 60; i++) {
    if (await dbUp(c)) return;
    await sleep(1000);
  }
  throw new Error("PostgreSQL did not start. See postgres.log");
}

/** Creates the app's database and applies new migrations, recorded the same way Prisma does it. */
async function prepareDatabase(c) {
  const root = await connect(c, "postgres");
  if (!(await root.query("SELECT 1 FROM pg_roles WHERE rolname='pms_app'")).rowCount) await root.query(`CREATE ROLE pms_app LOGIN PASSWORD '${c.appPassword}'`);
  if (!(await root.query("SELECT 1 FROM pg_database WHERE datname='pms'")).rowCount) await root.query("CREATE DATABASE pms OWNER pms_app");
  await root.end();

  const db = await connect(c, "pms", "pms_app");
  try {
    await db.query(`CREATE TABLE IF NOT EXISTS "_prisma_migrations" (id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL, finished_at timestamptz,
      migration_name varchar(255) NOT NULL, logs text, rolled_back_at timestamptz, started_at timestamptz NOT NULL DEFAULT now(), applied_steps_count integer NOT NULL DEFAULT 0)`);
    const done = new Set((await db.query(`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`)).rows.map((r) => r.migration_name));
    const dir = path.join(SERVER, "migrations");
    const todo = fs.readdirSync(dir).sort().filter((d) => fs.existsSync(path.join(dir, d, "migration.sql")) && !done.has(d));
    if (todo.length && done.size) {
      log("Backing up before updating the database");
      if (run(process.execPath, [path.join(SERVER, "tools", "backup.mjs")], appEnv(c)) !== 0) throw new Error("Backup before update failed; database not changed");
    }
    for (const d of todo) {
      const sql = fs.readFileSync(path.join(dir, d, "migration.sql"), "utf8");
      log(`Applying ${d}`);
      await db.query("BEGIN");
      try {
        await db.query(sql);
        await db.query(`INSERT INTO "_prisma_migrations" (id, checksum, migration_name, finished_at, applied_steps_count) VALUES (gen_random_uuid()::text, $1, $2, now(), 1)`, [createHash("sha256").update(sql).digest("hex"), d]);
        await db.query("COMMIT");
      } catch (e) {
        await db.query("ROLLBACK");
        throw e;
      }
    }
    const admins = (await db.query(`SELECT 1 FROM "User" WHERE role='ADMIN' LIMIT 1`)).rowCount;
    if (!admins) {
      const password = fs.existsSync(FIRST_RUN) ? fs.readFileSync(FIRST_RUN, "utf8").replace(/^\uFEFF/, "").replace(/[\r\n]+$/, "") : "";
      if (password.length < 8) throw new Error("No admin password was chosen. Run the installer again.");
      log("Creating the admin account and counters");
      // SEED output names the password, so it must not go to the log.
      const r = spawnSync(process.execPath, [path.join(SERVER, "tools", "seed.mjs")], { stdio: "ignore", cwd: SERVER, windowsHide: true, env: { ...appEnv(c), SEED_ADMIN_PASSWORD: password } });
      if (r.status !== 0) throw new Error("Creating the admin account failed");
    }
    fs.rmSync(FIRST_RUN, { force: true });
  } finally {
    await db.end();
  }
}

async function supervise() {
  fs.rmSync(STOP, { force: true });
  let app = null;
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    log("Stopping");
    app?.kill();
    run(exe("pg_ctl"), ["stop", "-D", DB_DIR, "-m", "fast", "-w", "-t", "60"]);
    fs.rmSync(STOP, { force: true });
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  setInterval(() => fs.existsSync(STOP) && stop(), 1000);

  for (;;) {
    try {
      const c = config();
      await ensureDatabaseServer(c);
      await prepareDatabase(c);
      log(`Starting the app on port ${APP_PORT}`);
      app = spawn(process.execPath, [path.join(SERVER, "node_modules", "next", "dist", "bin", "next"), "start", "-H", "0.0.0.0", "-p", String(APP_PORT)], { cwd: SERVER, env: appEnv(c), stdio: ["ignore", logFd, logFd], windowsHide: true });
      const watch = setInterval(async () => {
        if (!stopping && !(await dbUp(c))) await ensureDatabaseServer(c).catch((e) => log(`Database: ${e.message}`));
      }, 20_000);
      const code = await new Promise((r) => { app.once("exit", r); app.once("error", (e) => { log(e.message); r(-1); }); });
      clearInterval(watch);
      log(`The app stopped (${code}); starting it again`);
    } catch (e) {
      log(`ERROR ${e.stack || e}`);
    }
    await sleep(5000);
  }
}

log("---- start ----");
supervise();
