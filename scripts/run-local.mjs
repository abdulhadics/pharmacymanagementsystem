/**
 * Runs the app on this PC for development/demo, with no PostgreSQL install needed.
 *   Windows: run-local.bat      Any OS: node scripts/run-local.mjs
 *
 * A private PostgreSQL is kept outside the project (see `home` below) on port 5433.
 * Demo data only. For the real shop PC use scripts/windows/install.ps1.
 */
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const PG_VERSION = "17.10.0-beta.17";
const DB_PORT = 5433;
const APP_PORT = 3000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const home = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), ".local", "share"), "pms-local");
const url = `http://localhost:${APP_PORT}`;

const say = (m) => console.log(`\n==> ${m}`);
function run(command, cwd = root) {
  const r = spawnSync(command, { cwd, stdio: "inherit", shell: true });
  if (r.status !== 0) throw new Error(`"${command}" failed. See the messages above.`);
}
const portOpen = (port) =>
  new Promise((resolve) => {
    const s = net.connect({ port, host: "localhost" });
    s.once("connect", () => { s.destroy(); resolve(true); });
    s.once("error", () => resolve(false));
  });

async function main() {
  if (Number(process.versions.node.split(".")[0]) < 22) throw new Error(`Node.js 22 or newer is needed; this is ${process.version}.`);
  if (await portOpen(APP_PORT)) throw new Error(`Port ${APP_PORT} is already in use. The app may already be running: open ${url}`);

  // These win over .env, so a real shop database can never be touched from here.
  Object.assign(process.env, {
    DATABASE_URL: `postgresql://postgres:local_dev@localhost:${DB_PORT}/pms`,
    APP_TIMEZONE: "Asia/Karachi",
    BACKUP_DIR: path.join(home, "backups"),
    BACKUP_ENCRYPTION_KEY: "local-development-only-not-for-real-data",
    PG_BIN_DIR: "",
    CLOUD_BACKUP_ENDPOINT: "",
    CLOUD_BACKUP_BUCKET: "",
    NEXT_TELEMETRY_DISABLED: "1",
  });

  if (!existsSync(path.join(root, "node_modules", ".package-lock.json"))) {
    say("Installing packages (first run only, a few minutes)");
    run("npm ci");
  }

  mkdirSync(home, { recursive: true });
  const homePkg = path.join(home, "package.json");
  if (!existsSync(homePkg)) writeFileSync(homePkg, '{ "name": "pms-local", "private": true }\n');
  const pgEntry = path.join(home, "node_modules", "embedded-postgres", "dist", "index.js");
  if (!existsSync(pgEntry)) {
    say("Getting the local database (first run only)");
    run(`npm install embedded-postgres@${PG_VERSION} --no-audit --no-fund`, home);
  }

  if (!(await portOpen(DB_PORT))) {
    say("Starting the local database");
    const { default: EmbeddedPostgres } = await import(pathToFileURL(pgEntry).href);
    const dataDir = path.join(home, "data");
    const db = new EmbeddedPostgres({
      databaseDir: dataDir, user: "postgres", password: "local_dev", port: DB_PORT, persistent: true,
      initdbFlags: ["--encoding=UTF8", "--locale=C"], onLog: () => {}, onError: (e) => e && console.error(String(e)),
    });
    if (!existsSync(path.join(dataDir, "PG_VERSION"))) await db.initialise();
    await db.start();
  }

  const { Client } = createRequire(path.join(root, "package.json"))("pg");
  const client = new Client({ host: "localhost", port: DB_PORT, user: "postgres", password: "local_dev", database: "postgres" });
  await client.connect();
  const found = await client.query("SELECT 1 FROM pg_database WHERE datname = 'pms'");
  if (!found.rowCount) await client.query("CREATE DATABASE pms");
  await client.end();

  say("Preparing tables and demo data");
  run("npx prisma generate");
  run("npx prisma migrate deploy");
  run("npm run db:seed -- --demo");

  say(`Starting the app at ${url}  (keep this window open; Ctrl+C stops it)`);
  const app = spawn(`npx next dev -H localhost -p ${APP_PORT}`, { cwd: root, stdio: "inherit", shell: true });
  app.on("exit", (code) => process.exit(code ?? 0));
  if (process.platform === "win32" && !process.env.PMS_NO_OPEN) {
    for (let i = 0; i < 120 && !(await portOpen(APP_PORT)); i++) await new Promise((r) => setTimeout(r, 500));
    spawn("cmd", ["/c", "start", "", url], { stdio: "ignore" });
  }
}

main().catch((e) => {
  console.error(`\nCould not start: ${e?.message ?? e ?? "the local database did not start"}`);
  process.exit(1);
});
