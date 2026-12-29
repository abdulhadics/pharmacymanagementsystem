# Design decisions and comparison with alternatives

This document explains **what was built, how, and why**, and compares each main choice with the realistic alternatives.
It is written so it can be read aloud in a viva or a client meeting. Requirement IDs (FR-…, NFR-…) refer to SRS v1.1.

---

## 1. The decisions in one table

| # | Decision | Chosen | Main alternatives | Why the chosen one wins here |
| --- | --- | --- | --- | --- |
| 1 | Where it runs | **Local server on the main shop PC**, counters use a browser | Cloud hosting; hybrid (local + cloud sync); separate desktop app on each PC | Billing must work with no internet (NFR-04). One copy of the data means both counters always agree (FR-CTR-02). |
| 2 | Application framework | **Next.js 16 (React + Node in one project)** | React + Express (two projects); Electron desktop app; Django; ASP.NET | One language and one project for screens and server; counters need only a browser (NFR-11); updates happen in one place (NFR-10). |
| 3 | Database | **PostgreSQL** | SQLite; MySQL/MariaDB; MongoDB | Real row locking for two counters, CHECK constraints, transactions, trigram search, free, and reliable `pg_dump` backups. |
| 4 | Database access | **Prisma 7** (+ a few hand-written SQL queries) | Drizzle; raw SQL only; TypeORM | Type-safe queries and versioned migrations; raw SQL kept for the parts where SQL is clearer (locks, reports). |
| 5 | Two counters, same stock | **Row locks (`SELECT … FOR UPDATE`) inside one transaction + guarded `UPDATE` + database `CHECK (quantity >= 0)`** | Optimistic version numbers; SERIALIZABLE isolation with retries; one global lock; reserving stock in the cart | Correct under any timing, simple to explain, no retries needed, and three independent safety nets. |
| 6 | Money | **Whole paisa in integer columns** | Floating-point rupees; DECIMAL everywhere | Exact arithmetic; totals always add up; simple in JavaScript. |
| 7 | Loose tablets | **All stock counted in the smallest unit**; boxes and strips are just factors | Separate stock per pack type | One number per batch, so a loose sale and a box sale can never disagree (FR-LSE-01). |
| 8 | Udhaar | **Ledger of entries; balance = sum; corrections by reversing entries** | A `balance` column that is edited | Full history, nothing can be changed silently (FR-CUS-07), statements come for free. |
| 9 | Bill numbers | **Counter table row locked in the sale's transaction** (`B-000123`) | PostgreSQL SEQUENCE; random IDs | Unique across counters **and gap-free**, which auditors and owners like. |
| 10 | Lost network during a sale | **Idempotency key** (`clientRequestId`) + heartbeat banner | Hope; disable the button | A retried bill is never saved twice (FR-CTR-06, NFR-05). |
| 11 | Login | **Server-side sessions in the database**, bcrypt passwords, httpOnly cookie | JWT tokens; plain cookie with user id | Idle lock and "sign this user out now" are trivial with server sessions (FR-AUTH-05). |
| 12 | Backups | **`pg_dump` → AES-256-GCM encrypted file**, daily + catch-up, 30 kept, optional S3 cloud copy | Copying the database folder; Windows File History; database replication | Consistent while counters sell, small, encrypted (NFR-08), tamper-evident, restorable exactly (NFR-06). |
| 13 | Receipts | **Browser printing + Chrome `--kiosk-printing`** through the Windows driver | Sending ESC/POS bytes to the printer directly | Works with any 58/80 mm printer that has a Windows driver (SRS 4.2); no printer-specific code. |
| 14 | Reports | **One report shape → one table, one PDF/Excel/CSV exporter** | A custom export per report; a BI tool | All 17 reports export in three formats with no extra code (FR-REP-07). |

---

## 2. How the work was done

1. **Read the SRS and turned every "shall" into a checklist** (now `docs/REQUIREMENTS-TRACE.md`).
2. **Designed the database first** (`prisma/schema.prisma`), from SRS section 6, deciding the hard rules up front:
   money in paisa, stock in smallest units, ledgers instead of balances, nothing hard-deleted.
3. **Wrote the risky business rules as pure functions with tests before any screen**: unit conversion, loose pricing and rounding,
   FEFO, discounts and their limits, payment split, refunds, ledger balances (`src/lib/domain`, `tests/unit`).
4. **Wrote the database operations as services** (`src/server/services`) that take an "actor" (who is doing it), so the
   same code is used by the screens, the API, the seed script and the tests. Then **integration tests against a real PostgreSQL**,
   including two counters selling at the same time.
5. **Built the screens** on top, keyboard-first for the POS.
6. **Ran everything end to end**: production build, every page opened as each role by a script, real sales through the API,
   backups made and restored, and the full test suite (51 automated tests) green.

The guiding idea: **the database and the server enforce the rules; the screens only make them easy to follow.**
A bug in a screen can annoy a cashier, but it cannot corrupt stock or balances.

---

## 3. Where the system runs: local server vs cloud vs hybrid

| | **Local server on shop PC (chosen)** | Cloud hosting (e.g. Vercel + hosted DB) | Hybrid (local DB that syncs to cloud) |
| --- | --- | --- | --- |
| Works without internet | **Yes** (NFR-04) | No: internet down = no billing | Yes |
| Both counters see the same stock instantly | **Yes**, one database | Yes | Yes locally |
| Monthly cost | **None** | Hosting + database fees | Some |
| Remote access for the owner | Not in Phase 1 | Yes | Yes |
| Complexity | **Low** | Low | High: sync conflicts (two places edit stock) |
| Data location | In the shop, plus encrypted cloud backup | Third-party servers | Both |

The SRS requires billing without the internet and gives the pharmacy one main PC (SRS 2.3, 2.5). A cloud-only system fails the
most important requirement on the first internet outage. A hybrid adds **sync conflicts** (who wins if stock changed in both places?)
that Phase 1 does not need. **Local server + encrypted cloud backups** gives offline billing and off-site safety.
It also does not block Phase 2: multi-branch can later add a central server that branches sync to.

---

## 4. Application framework

| | **Next.js (chosen)** | React + Express | Electron desktop app | Django (Python) | ASP.NET (C#) |
| --- | --- | --- | --- | --- | --- |
| Counter needs | Browser only | Browser only | App installed on **every** PC | Browser only | Browser only |
| Projects to maintain | **1** | 2 (frontend + API) | 1, but a separate install per PC | 1 | 1 |
| Language front + back | TypeScript both | TypeScript both | TypeScript both | Python + JS | C# + JS |
| Update both counters | **Update main PC once** | Once | Reinstall/auto-update each PC | Once | Once |
| Rich keyboard POS screen | React | React | React | Templates + JS | Razor/Blazor |
| Matches SRS 2.5 | **Yes** | Partly | No | No | No |

**Why not Electron?** A desktop app on each counter means installing and updating software on three PCs, and the two counters
would still need a shared database server, so you end up with a server anyway. The SRS (NFR-11) asks that a counter needs only a browser.

**Why not React + Express?** It works, but it is two projects with an API contract between them to keep in sync.
Next.js gives the same result in one project: server components read the database directly, **server actions** handle forms,
and a few API routes serve the POS screen. Fewer moving parts is better for a small team and a student project.

**Why not Django or .NET?** Both are excellent. They are not chosen because the SRS fixed TypeScript, and using one language for
screens, server and business rules lets the **same billing code run in the browser (to show totals) and on the server (to check them)**.

---

## 5. Database

| | **PostgreSQL (chosen)** | SQLite | MySQL / MariaDB | MongoDB |
| --- | --- | --- | --- | --- |
| Two counters writing at once | **Row-level locks** | One writer at a time for the whole file | Row locks (InnoDB) | Document locks; multi-document transactions are heavier |
| CHECK constraints (e.g. stock ≥ 0) | **Yes** | Yes | Yes since 8.0.16 | No (schema validation is weaker) |
| Fast "contains" search on 20,000 names | **Trigram index (pg_trgm)** | Full table scan or FTS5 | FULLTEXT, weaker for partial words | Text index |
| Network access from counters | Built in | Not designed for it (file locking over network is unsafe) | Built in | Built in |
| Backups while in use | `pg_dump` consistent snapshot | Copy file carefully | `mysqldump` | `mongodump` |
| Cost on Windows | Free | Free | Free | Free |

SQLite is tempting for a small shop, but it locks the **whole database** for each write, and it is meant to be opened by one program,
not shared over a network. It would work only if every write went through the single Node server, and we would still lose `SELECT … FOR UPDATE`.
Money, stock and balances are naturally **relational** (bills have lines, lines have batches), so a document database like MongoDB brings no benefit and loses constraints.
PostgreSQL and MySQL are both good; PostgreSQL wins on CHECK constraints, trigram search, `FILTER` in reports, and it is what the SRS named.

---

## 6. Database access layer

| | **Prisma 7 (chosen)** | Drizzle | Raw SQL only (`pg`) | TypeORM |
| --- | --- | --- | --- | --- |
| Type-safe results | **Yes, generated** | Yes, inferred | No (hand-written types) | Partly |
| Migrations | **Versioned SQL files** | Yes | Hand-made | Yes |
| Readability for students | **High** (schema file is documentation) | High | Depends | Medium (decorators) |
| Complex SQL (locks, reports) | Via `$queryRaw` | Good | Best | Via query builder |
| Runtime size | Small in v7 (no Rust engine) | Smallest | Smallest | Medium |

Prisma's schema file doubles as **readable documentation** of the data model (it is commented). Version 7 runs on the normal
`pg` driver (no separate query engine), so it is light. Where plain SQL is clearer, the code uses it on purpose:
the row locks in the sale, the guarded stock decrement, and the reports (grouping by day in the shop's time zone, `FILTER`, CTEs).
Drizzle would also have been a fine choice; it was not picked because the SRS named Prisma and the difference does not justify changing.

---

## 7. Two counters and the same stock (the most important design point)

**The problem.** Only one strip of Augmentin is left. Counter 1 and Counter 2 both scan it within the same second.
If each counter reads "1 strip left", both decide "OK", and both subtract, stock becomes −1 and one customer got medicine that did not exist.

**What the system does** (`src/server/services/sales.ts`, `createSale`):

1. Opens **one database transaction** for the whole bill.
2. Runs `SELECT … FROM "Batch" WHERE medicine in (…) AND not expired … ORDER BY medicine, expiry, id FOR UPDATE`.
   This **locks** those batch rows. The second counter's transaction waits at this line (a few milliseconds) until the first one finishes.
3. Checks stock and picks batches with FEFO **using the locked numbers**. If short, it stops with a message naming the item:
   *"Not enough stock: Augmentin 625mg (needed 1 Strip, only 0 left)"* (FR-CTR-03).
4. Writes the bill, its lines and which batch each tablet came from, takes the stock, adds udhaar, and **commits**.
   Only now does the second counter continue, and it sees the new stock.

Locks are always taken **in the same order** (by medicine, expiry, id), so two bills that share several medicines cannot
deadlock by locking them in opposite orders.

**Two more safety nets behind the locks:**
- The stock decrement is `UPDATE … SET quantity = quantity - n WHERE id = … AND quantity >= n`. If it would go negative it changes nothing and the bill fails.
- The database itself has `CHECK ("quantity" >= 0)` on batches. Even a future bug cannot store negative stock.

**Proven by tests** (`tests/integration/sales.test.ts`): two counters racing for the last strip (exactly one wins, the other is told which item is short),
and 20 simultaneous one-tablet sales against 12 tablets (exactly 12 succeed, stock ends at 0, bill numbers 1–12 with no gaps).

**Alternatives compared:**

| Approach | How it works | Why not chosen |
| --- | --- | --- |
| **Pessimistic row locks (chosen)** | Lock the rows, check, update, commit | — Correct, no retry loop, waits are milliseconds for a 2-counter shop |
| Optimistic locking (version column) | Read version, update `WHERE version = x`, retry if it changed | Needs a retry loop in every write; FEFO across several batches makes retries fiddly |
| SERIALIZABLE isolation | Database aborts one of two conflicting transactions | Correct, but the loser gets a generic error and must retry the whole bill; harder to explain |
| One global lock / queue | Only one sale at a time in the whole shop | Simple but blocks unrelated bills; doesn't scale to more counters |
| Reserve stock when added to cart | Stock is held while the bill is open | Held bills and abandoned carts lock stock for minutes; needs expiry/cleanup; not asked for in the SRS |

**Atomic bills (NFR-05).** Because the bill, its lines, the stock changes, the bill number and the udhaar entry are written in one transaction,
a power cut at any moment leaves either the whole bill or nothing. PostgreSQL's write-ahead log guarantees this even if the PC loses power.
A test (`a failed sale leaves nothing behind`) checks that a failed bill takes no stock and does not use up a bill number.

---

## 8. Bill numbers (FR-CTR-04)

| | **Locked counter row (chosen)** | PostgreSQL SEQUENCE | Random/UUID |
| --- | --- | --- | --- |
| Unique across counters | Yes | Yes | Yes |
| No gaps | **Yes** (rolled back with a failed bill) | No (a failed bill burns a number) | — |
| Human friendly | `B-000123` | Yes | No |

A row in `DocumentSequence` is incremented with `UPDATE … RETURNING` inside the sale's transaction. Two counters queue on that row for
microseconds. If the sale fails, the increment rolls back, so numbers have **no gaps**, which matters to owners and auditors who
expect every number to be accounted for. The same mechanism numbers sales returns (`SR-`), purchase returns (`PR-`) and payment receipts (`RC-`).

---

## 9. Money in paisa

`0.1 + 0.2` in JavaScript is `0.30000000000000004`. Over thousands of bills, floating-point rupees drift and reports stop matching.
All money is stored as **whole paisa in integer columns** (Rs 12.50 = 1250), formatted only when shown.

The one exception is the **cost of a single tablet**, which can be a fraction of a paisa (a box of 30 for Rs 755 = 2516.67 paisa per tablet).
That is stored as `DECIMAL(14,4)` so profit is exact; the final profit figure is rounded once at the end.

When a bill discount is spread over lines (needed so a return refunds what was actually paid), the **largest-remainder method**
makes the parts add up to the exact discount, never a paisa more or less (`allocateProportionally`).

---

## 10. Loose tablets and pack sizes (FR-LSE-01…07)

**Rule: every batch stores one number, the count of the smallest unit** (tablets, capsules, bottles).
A medicine's pack levels are just factors: Tablet ×1, Strip ×10, Box ×100.

- Selling 1 Box takes 100; selling 3 tablets takes 3, **from the same number**, so the counts can never disagree.
- Stock is shown as "2 Box, 3 Strip, 4 Tablet" by dividing down (`describeQuantity`).
- The loose price is worked out from the pack price (`Rs 35 strip / 10 = Rs 3.50`) and **rounded by the pharmacy's rule**
  (nearest rupee / always up / nearest 50 paisa / none), which answers SRS 9.1 point 3 with a setting. Admin can set a different loose price.
- "Not for loose sale" hides the smallest unit at the POS, and the **server also refuses it**.
- Returns of loose tablets go back to **the exact batch** they were sold from (the sale remembers each batch used).

Alternative: keeping separate stock for strips and tablets ("opened strips"). That needs "break a strip" operations and can drift.
The single-number design is simpler and cannot drift.

---

## 11. FEFO and expiry

- Batches are sold **earliest expiry first**, splitting a line across batches when needed (FR-POS-02). Same-expiry ties go to the older batch.
- Expiry printed as **MM/YYYY means the end of that month** (08/2027 → 31 Aug 2027); a batch is sold up to and including that date
  and blocked from the next day (FR-INV-07). Both the POS and the server enforce this, and the server only ever locks non-expired batches.
- "Today" uses the **shop's time zone** (Asia/Karachi) even if the PC's clock or the server runs in UTC, so a sale at 11:30 pm is not on "tomorrow".
- Near-expiry window is a setting (default 90 days); colours follow SRS 4.1 (red expired, amber near-expiry and low).

---

## 12. Udhaar as a ledger (FR-CUS-04…09)

Instead of a `balance` column that the program edits, each customer has **entries**: opening balance, credit sale, return, payment, reversal.
The balance is always **the sum of the entries**.

| | **Ledger (chosen)** | Editable balance column |
| --- | --- | --- |
| History / statement | Built in | Needs a separate log, which can disagree |
| Fix a mistake | Add a **reversal** entry (visible on the statement) | Edit the number (no trace) |
| Two counters taking payments at once | Each adds a row; customer row locked while checking the limit | Lost updates unless carefully locked |

Credit sales and returns are tied to bills, so they are corrected with a **sales return**, not a reversal. Reversals are Admin-only
and need a reason; a reversal cannot itself be reversed, and an entry can be reversed only once (enforced by a unique column).
Suppliers use exactly the same design (FR-PUR-05).

Credit-limit check (FR-CUS-02): the customer row is **locked** while the balance is summed, so two counters cannot both push a
customer past the limit. The policy (warn and allow after confirmation, or block) is a setting, answering SRS 9.1 point 5.

---

## 13. Network loss at a counter (FR-CTR-06)

- Every screen pings the main PC every 5 seconds. If it fails, a **red banner** says the connection is lost and the POS disables **Save**.
- Each bill gets a random **`clientRequestId`** when it is started. If the connection drops while saving, the cashier presses F10 again;
  the server sees the same id and returns the bill it already saved instead of saving a second one.
  The database has a unique index on that column, so even two retries arriving together save one bill (tested).
- The server recalculates every price and total and refuses the bill if a price changed while it was open, so a stale screen can't undercharge.

---

## 14. Login and security

| Topic | Choice | Alternative and why not |
| --- | --- | --- |
| Sessions | **Random token in an httpOnly, SameSite=strict cookie; only its SHA-256 hash stored in the database** | JWT: can't be revoked before it expires, which makes idle lock and "deactivate user now" awkward |
| Passwords | **bcrypt, cost 12** (FR-AUTH-04) | Argon2 is slightly stronger but needs a native module on Windows; bcryptjs is pure JavaScript and installs anywhere |
| Guessing | 5 wrong passwords → 2-minute lock per username, failed logins audited | — |
| Idle lock | Server ends sessions idle > 15 minutes (setting); the browser also redirects after the same time (FR-AUTH-05) | Browser-only timer can be bypassed |
| Permissions | One table (`src/lib/permissions.ts`) used by the menu, **every page and every server action** (NFR-07) | Hiding menu items alone is not security |
| Audit | Logins, logouts, failed logins, price changes, stock adjustments, returns, reversals, user changes, settings, backups, restores, exports (FR-AUTH-06) | — |
| Data at rest (NFR-08) | Database reachable only with its password and only from the main PC (port 5432 not opened); **backups AES-256-GCM encrypted**; recommend Windows BitLocker on the main PC | Encrypting every column makes search and reports impractical |
| Network | Port 3000 opened on the **private** network profile only | — |

---

## 15. Backups (FR-SYS-01…05, NFR-06, NFR-08)

- `pg_dump` makes a **consistent snapshot while counters keep selling**, in PostgreSQL's compressed format.
- The dump is streamed through **AES-256-GCM** with a key derived (scrypt) from a passphrase in `.env`.
  GCM also detects damage or tampering: a corrupted file **refuses to restore** instead of restoring garbage (tested).
- Daily at 22:30 (setting), plus a **catch-up** within 30 minutes of start-up if the last backup is over 26 hours old (the PC may have been off).
  The newest 30 automatic backups are kept; manual and pre-restore backups are kept until deleted.
- **Cloud copy**: any S3-compatible bucket. Only encrypted files leave the PC. If the internet is down, uploads retry every 30 minutes.
- **Restore** checks the file first, then makes a **safety backup** of the current data, then restores in a single transaction.
  A test restores and checks the data comes back exactly (NFR-06).

| | **pg_dump + encryption (chosen)** | Copy the PostgreSQL data folder | Streaming replication |
| --- | --- | --- | --- |
| Safe while in use | Yes | No (must stop the database) | Yes |
| Size | Small, compressed | Large | Full copy |
| Restorable on another PC / version | Yes | Same version only | Needs a second server |
| Encrypted | Yes | No | No |

---

## 16. Receipts and printers

The POS prints the receipt page in a **hidden frame** right after saving. With Chrome started with `--kiosk-printing`
(the `open-counter.bat` shortcut) it prints straight to the default printer with no dialog. The receipt CSS sets the page width
for 58 mm or 80 mm per counter (Settings → Counters). This works with any thermal printer that has a Windows driver (SRS 4.2).

Alternative: sending ESC/POS commands directly to the printer gives finer control (cutter, logo, cash drawer kick) but needs
printer-specific code and a helper program on each counter. It can be added later if the client wants the cash drawer to open automatically;
the counter setting for it already exists.

---

## 17. Reports and exports

Every report returns the same shape: `{ title, subtitle, columns (with type), rows, totals }`. One table component shows them,
and one exporter turns any report into **PDF** (pdfkit, A4, repeating header, page numbers), **Excel** (real numbers with number
formats, frozen header) or **CSV** (UTF-8 with BOM so Excel opens it correctly). Adding a report is one function.
Reports are computed in SQL (grouping by day **in the shop's time zone**), so they stay fast with two years of sales (NFR-01).
Profit = sale price after all discounts minus the **actual cost of the batches sold**, with returns taken off (FR-REP-03).

---

## 18. Testing strategy

| Level | Tool | What it covers | Count |
| --- | --- | --- | --- |
| Unit | Vitest | Units and rounding, FEFO, expiry dates, discounts and limits, payment split, refunds, ledger, money | 26 |
| Integration (real PostgreSQL) | Vitest | Sales, FEFO across batches, concurrency, idempotency, atomic failure, discounts by role, returns, udhaar, credit limit, purchases with bonus, supplier ledger, adjustments, alerts, reorder, login/idle/lockout, users, backup/restore, tampered backup, Excel/CSV import | 25 |
| Page smoke test | script | Opens every page and export as Admin, Pharmacist and Cashier; checks no page errors and that forbidden pages are refused | 57 pages × 3 roles |
| End to end | Playwright | Keyboard-only sale with a barcode, role restrictions, report export (run on a PC with Chrome) | 3 |

Testing focuses on the logic where a mistake costs money: stock, prices, balances and concurrency.

---

## 19. Known limits and what comes next

- **One main PC is a single point of failure.** If it is off, the counters cannot bill. Mitigations: UPS, daily backups, and the
  restore procedure on any PC. A standby PC with PostgreSQL replication is a possible Phase 2 item.
- **Receipt printing uses the browser.** Automatic cash-drawer opening needs either a printer driver setting or a small ESC/POS helper.
- **Phase 2 is not blocked:** accounting can read the ledgers; the controlled-drug register can be a flag on medicines plus a register table;
  multi-branch can add a `branchId` and a central server; SMS reminders can use the customer phone numbers already stored.
- **To confirm with the client (SRS 9.1):** rounding rule, credit-limit policy and user count are settings already; FBR integration is out of scope for Phase 1.

---

## 20. Quick viva answers

- **Why not a cloud app?** Billing must work with no internet. Cloud = no internet, no sales.
- **How do you stop two counters selling the same last strip?** Both sales lock the batch rows in one transaction; the second waits, then sees the new stock and is told which item is short. A guarded UPDATE and a CHECK constraint back it up.
- **What if the power goes out in the middle of a bill?** The bill is one transaction; PostgreSQL saves all of it or none of it.
- **What if the network drops while saving?** The bill has a unique request id; pressing F10 again returns the saved bill instead of making a duplicate.
- **How are loose tablets handled?** Stock is counted in tablets; strips and boxes are multiples. One number, no drift.
- **How is udhaar kept honest?** It's a ledger; the balance is the sum; mistakes are reversed with a visible entry, never edited.
- **Why integers for money?** Floating point can't represent 0.1 exactly; paisa integers are exact.
- **Are passwords safe?** bcrypt hashes only; sessions are random tokens stored as hashes; idle sessions end on the server.
- **Can backups be stolen?** They are AES-256-GCM encrypted; without the passphrase they are unreadable, and damage is detected.
