/**
 * Puts everything the shop PC needs into installer/stage. Runs in GitHub Actions on Windows:
 *   node installer/build.mjs <PostgreSQL folder>
 * Needs `npm ci`, `npx prisma generate` and `npx next build` first.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const stage = path.join(here, "stage");
const server = path.join(stage, "server");
const pgRoot = process.argv[2];
const copy = (from, to, filter) => fs.cpSync(from, to, { recursive: true, dereference: true, filter });

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(server, { recursive: true });

// The built app. `dereference` turns the links Next makes for server packages into real files.
const skip = new Set(["cache", "dev", "trace", "types", "diagnostics"].map((d) => path.join(root, ".next", d)));
copy(path.join(root, ".next"), path.join(server, ".next"), (src) => !skip.has(src));
copy(path.join(root, "prisma", "migrations"), path.join(server, "migrations"));
await build({ entryPoints: [path.join(root, "next.config.ts")], outfile: path.join(server, "next.config.mjs"), format: "esm", platform: "node" });

// Command-line tools as plain JavaScript.
const tools = { seed: "prisma/seed.ts", backup: "scripts/backup-now.ts" };
for (const [name, src] of Object.entries(tools)) {
  await build({ entryPoints: [path.join(root, src)], outfile: path.join(server, "tools", `${name}.mjs`), bundle: true, packages: "external", format: "esm", platform: "node", target: "node22", tsconfig: path.join(root, "tsconfig.json") });
}

// Runtime packages only.
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
pkg.dependencies.dotenv ??= pkg.devDependencies.dotenv; // the two tools import it
delete pkg.devDependencies.dotenv;
fs.writeFileSync(path.join(server, "package.json"), JSON.stringify(pkg, null, 2));
fs.copyFileSync(path.join(root, "package-lock.json"), path.join(server, "package-lock.json"));
execSync("npm install --omit=dev --ignore-scripts --no-audit --no-fund", { cwd: server, stdio: "inherit" });

// npm also brings build-time tools that the running app never uses. They are most of the size.
const nm = path.join(server, "node_modules");
for (const d of ["prisma", "typescript", "@typescript", "@next", "@img", "sharp", "playwright", "playwright-core", "@playwright", "@electric-sql", "@prisma/engines", "@prisma/engines-version", "@prisma/fetch-engine", "@prisma/get-platform", "@prisma/dev", "@prisma/config", "@prisma/studio-core", "effect"])
  if (d !== "@next") fs.rmSync(path.join(nm, d), { recursive: true, force: true });
  else for (const x of fs.existsSync(path.join(nm, d)) ? fs.readdirSync(path.join(nm, d)) : []) if (x.startsWith("swc-")) fs.rmSync(path.join(nm, d, x), { recursive: true, force: true });

fs.copyFileSync(path.join(here, "pms.mjs"), path.join(stage, "pms.mjs"));
fs.mkdirSync(path.join(stage, "node"));
fs.copyFileSync(process.execPath, path.join(stage, "node", path.basename(process.execPath)));

if (pgRoot) {
  for (const d of ["bin", "lib", "share"]) {
    copy(path.join(pgRoot, d), path.join(stage, "pgsql", d), (src) => !/[\\/](pgAdmin[^\\/]*|doc|locale|include)$/i.test(src) && !/\.(pdb|lib)$/i.test(src));
  }
}
console.log("Stage ready:", stage);
