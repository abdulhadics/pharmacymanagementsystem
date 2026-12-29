# Pharmacy Management System (Phase 1)

A web-based system for **one pharmacy with two billing counters**, built from SRS v1.1.
It runs on the pharmacy's own main computer. Both counters open it in Chrome or Edge over the shop network,
so billing works **without the internet**. The internet is only used to send an encrypted copy of the daily backup to the cloud.

**Stack:** TypeScript · Next.js 16 (React UI + Node server) · PostgreSQL 16+ · Prisma 7 · Vitest · Playwright · Tailwind CSS

Why these choices, and how they compare with the alternatives, is explained in
[docs/DESIGN-DECISIONS.md](docs/DESIGN-DECISIONS.md). Where each SRS requirement lives in the code and which test checks it is in
[docs/REQUIREMENTS-TRACE.md](docs/REQUIREMENTS-TRACE.md). A short guide for the pharmacy staff is in [docs/USER-GUIDE.md](docs/USER-GUIDE.md).

---

## What it does

| Area | Features |
| --- | --- |
| **Login and roles** | Username and password (bcrypt hashes), Admin / Pharmacist / Cashier, menu shows only what the role may use, screen locks after 15 idle minutes, lockout after 5 wrong passwords, audit log of logins, price changes, adjustments, returns and more |
| **Medicines** | Brand, generic, strength, form, manufacturer, category, barcode, reorder level; pack levels (Tablet → Strip → Box) with their own prices and barcodes; "not for loose sale" flag; search as you type by brand, generic or barcode |
| **Stock** | Batches with batch number, expiry and cost; stock always counted in the smallest unit and shown as "2 Box, 3 Strip, 4 Tablet"; low-stock, near-expiry and expired alerts (red/amber); adjustments with a reason; full stock movement history; reorder suggestions |
| **POS** | Keyboard and scanner only; FEFO batch picking across batches; box/strip/tablet per line; item and bill discounts within Admin's limits; cash, card, udhaar or a mix, with change; hold and resume bills; thermal receipt (58 / 80 mm) with batch and expiry; reprint any bill; returns against the original bill back to the same batch |
| **Two counters** | Same stock, prices and balances; overselling is impossible (row locks + a database CHECK); unique, gap-free bill numbers; every bill records counter, user and time; a red banner when a counter loses the network, and a bill can never be saved twice |
| **Purchases** | Supplier invoices with batch, expiry, quantity, bonus and cost; adds stock; purchase returns (including expired stock); supplier balances and payments |
| **Udhaar** | Registered customers with credit limits; part-paid bills; credit-limit warning; payments with a receipt; statements with a running balance; mistakes fixed by reversing entries, never by editing the balance |
| **Reports** | Dashboard plus 17 reports (sales by day / user / counter / medicine / payment type, bill list, profit by medicine and by day, stock value, low stock, near-expiry, expired, purchases, purchase returns, supplier balances, credit sales, outstanding balances); every report prints and exports to **PDF, Excel and CSV** |
| **Import** | Medicine list and opening stock from Excel or CSV, with a check step that lists every bad row by its row number |
| **Backup** | Automatic daily backup (and catch-up if the PC was off), last 30 kept, AES-256 encrypted, optional cloud copy (any S3-compatible storage), manual backup, copy to USB, download, restore with a safety backup first |

---

## Install on the main shop PC (Windows 10 / 11)

**You need:** Node.js 22 LTS, PostgreSQL 16 or 17, and this folder copied to e.g. `C:\PMS`.

1. Install **Node.js 22 LTS** from nodejs.org (tick "Add to PATH").
2. Install **PostgreSQL 16 or 17** from postgresql.org. Write down the password you give the `postgres` user. Keep port 5432.
3. Open **PowerShell as Administrator** in the project folder and run:
   ```powershell
   Set-ExecutionPolicy -Scope Process Bypass
   .\scripts\windows\install.ps1
   ```
   It creates the database and a separate database user, writes `.env` with random passwords, creates the tables,
   creates the `admin` account and Counter 1 / Counter 2, builds the app, opens port 3000 on the **private** network,
   and registers a task that starts the app whenever the PC starts.
4. **Write down the backup passphrase** the script prints, and keep it off the PC. Without it, backups cannot be restored.
5. Open `http://localhost:3000`, sign in as `admin` (password printed by the script, default `ChangeMe@123`),
   and change the password (link at the bottom of the menu). Then fill in **Settings → Pharmacy**.

### On each counter computer

1. Make sure the shop network is set to **Private** in Windows network settings on the main PC.
2. Edit `scripts\windows\open-counter.bat`, replace `MAIN-PC` with the main PC's name or IP, and put a shortcut to it on the counter's desktop.
   It opens Chrome as an app window with `--kiosk-printing`, so receipts print straight to the thermal printer **without a print dialog**
   (set the thermal printer as the counter's default printer, and "Margins: none" once in Chrome's print settings).
3. Sign in and choose **Counter 1** or **Counter 2** on the sign-in screen. The browser remembers it.

> Tip: give the main PC a fixed IP address in the router (DHCP reservation) so the counters' shortcut never breaks. A UPS on the main PC is strongly recommended (SRS 2.4).

### Updating to a new version

Close billing on both counters, then in PowerShell (Administrator) in the project folder:
```powershell
.\scripts\windows\update.ps1
```
It backs up first, stops the app, pulls the new code, runs database migrations, rebuilds and starts again. Counters just press F5 (NFR-10).

---

## Developer setup (any OS)

```bash
cp .env.example .env              # set DATABASE_URL, BACKUP_ENCRYPTION_KEY, PG_BIN_DIR
npm install
npx prisma generate               # generate the typed database client
npx prisma migrate deploy         # create the tables
npm run db:seed -- --demo         # admin + counters + demo medicines, stock, a supplier and a customer
npm run dev                       # http://localhost:3000
```

Demo users: `admin` / `ChangeMe@123`, `pharmacist` / `Demo@1234`, `cashier` / `Demo@1234`.

### Tests

```bash
npm run typecheck
npm test                          # unit + integration tests (set TEST_DATABASE_URL to an EMPTY database)
npm run test:e2e                  # browser tests against a running app (npx playwright install chromium once)
npx tsx scripts/smoke-pages.ts    # opens every page as each role against a running app
```

The integration tests run against a real PostgreSQL database (`TEST_DATABASE_URL`). They **wipe that database** before each test,
so never point it at real data. They include two counters racing for the last strip, 20 simultaneous sales against 12 tablets,
a network retry that must not save a bill twice, encrypted backup and restore, and import of a messy spreadsheet.

### Useful commands

| Command | What it does |
| --- | --- |
| `npm run build` / `npm start` | Production build and server on port 3000 (all network interfaces) |
| `npm run db:migrate` | Apply database migrations (safe on live data) |
| `npm run backup:now` | Encrypted backup now (also `scripts\windows\backup-now.bat`) |
| `npx prisma studio` | Browse the database (developers only) |

### Cloud backup (optional, FR-SYS-05)

Create a bucket on any S3-compatible service (Cloudflare R2 and Backblaze B2 have free tiers) and fill in
`CLOUD_BACKUP_ENDPOINT`, `CLOUD_BACKUP_BUCKET`, `CLOUD_BACKUP_ACCESS_KEY_ID`, `CLOUD_BACKUP_SECRET_ACCESS_KEY` in `.env`.
Files are encrypted before they leave the PC. When the internet is down, copies wait and go up within 30 minutes of it coming back.
**Settings → Backup** shows the date of the last successful cloud copy.

---

## Project layout

```
prisma/schema.prisma          database design (SRS section 6), with comments
prisma/migrations/            SQL migrations, incl. CHECK constraints that forbid negative stock
src/lib/domain/               pure business rules: units, FEFO, billing, ledger, money, dates (no database)
src/lib/permissions.ts        who may do what (one table for menu, pages and actions)
src/server/services/          business operations using the database: sales, purchases, stock, customers, reports, backup, import
src/app/                      screens (Next.js App Router) and API routes
src/instrumentation.ts        starts the backup scheduler with the server
tests/unit, tests/integration, tests/e2e
scripts/windows/              install, start, update, backup scripts for the shop PC
docs/                         design decisions, requirements trace, user guide
```

## Points still to confirm with the client (SRS 9.1)

The system follows the SRS assumptions and makes the uncertain ones **settings**, so a different answer needs no code change:

| SRS 9.1 point | Built as | Where to change |
| --- | --- | --- |
| 3. Loose price rounding | Nearest rupee | Settings → Loose price rounding (nearest rupee, always up, nearest 50 paisa, none) |
| 5. Over credit limit | Warn, allow after confirmation | Settings → When udhaar passes the credit limit (warn / block) |
| 9. Up to 3 users | Up to 10 active users allowed | `MAX_ACTIVE_USERS` in `.env` |
| 1. Two counters | Any number of counters | Settings → Counters & printers |
| 6. Excel medicine list | Excel and CSV import with flexible column names | Settings → Import |
