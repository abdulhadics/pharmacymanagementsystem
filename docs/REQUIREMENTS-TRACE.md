# Requirements trace (SRS v1.1 → code → test)

Each "shall" requirement, where it is built, and how it is checked. Paths are relative to the project root.
"Integration" tests run against a real PostgreSQL database; "Smoke" is `scripts/smoke-pages.ts`; "E2E" is `tests/e2e`.

## 3.1 Login and roles

| ID | Built in | Checked by |
| --- | --- | --- |
| FR-AUTH-01 Username and password | `src/app/login`, `src/server/services/auth.ts` (`login`) | Integration: *signs in with the right password only*; E2E sign-in |
| FR-AUTH-02 Three roles | `src/lib/permissions.ts`, used by `requirePage` / `requireActor` and the menu | Smoke (pages refused per role); integration permission checks; E2E *cashier cannot open settings* |
| FR-AUTH-03 Create, edit, deactivate users, reset passwords | `src/server/services/admin.ts`, `/settings/users` | Integration: *deactivating a user ends their sessions…* |
| FR-AUTH-04 Hashed passwords | bcrypt in `auth.ts` | Integration: hash checked, plain password absent |
| FR-AUTH-05 Idle lock (configurable) | `checkSession` (server), `SessionWatcher` (browser), Settings | Integration: *locks a session that was idle…* |
| FR-AUTH-06 Audit log | `audit()` in `services/common.ts`; `/settings/audit` | Integration: adjustment audited; login audited |

## 3.2 Medicine catalog and inventory

| ID | Built in | Checked by |
| --- | --- | --- |
| FR-INV-01 Medicine record | `prisma/schema.prisma` (Medicine, MedicineUnit), `/medicines` | Smoke |
| FR-INV-02 Search as you type | `searchMedicines` (trigram indexes), `/api/medicines/search`, POS | Smoke; E2E |
| FR-INV-03 Pack sizes with factors | `MedicineUnit`, `src/lib/domain/units.ts` | Unit: *converts any unit…*, *rejects broken pack definitions* |
| FR-INV-04 Stock per batch | `Batch` model, `addToBatch` | Integration: purchases and opening stock |
| FR-INV-05 Low-stock alert | `stockAlerts`, dashboard, `/stock?tab=low` | Integration: *flags low stock…* |
| FR-INV-06 Near-expiry and expired alerts | `stockAlerts`, Settings window | Unit: near-expiry; integration: alerts |
| FR-INV-07 Block sale of expired batches | `createSale` locks only non-expired batches; `allocateFefo` | Unit + integration: *never sells an expired batch* |
| FR-INV-08 Stock adjustments with reason | `adjustStock`, medicine page | Integration: *stock adjustments need a reason…* |
| FR-INV-09 Excel/CSV import with failed rows | `src/server/services/import.ts`, `/settings/import` | Integration: *reports bad rows by number…*, *reads CSV files* |

## 3.3 Loose tablet sales

| ID | Built in | Checked by |
| --- | --- | --- |
| FR-LSE-01 Stock in smallest unit | `Batch.quantity` | Integration: *sells boxes, strips and loose tablets from the same stock* |
| FR-LSE-02 Show packs and loose together | `describeQuantity` | Unit: *2 Box, 3 Strip, 4 Tablet* |
| FR-LSE-03 Choose unit per line | POS unit selector; `createSale` | Integration (strip + tablet on one bill) |
| FR-LSE-04 Loose price from pack price, Admin override | `unitPrice`, rounding setting | Unit: derive + round, override |
| FR-LSE-05 Not for loose sale | `sellableUnits`; server check in `createSale` | Unit + integration: *blocks loose sale…* |
| FR-LSE-06 Receipt shows unit | `/receipt/[id]` | Integration: receipt unit names |
| FR-LSE-07 Loose returns to same batch | `createSalesReturn` | Integration: *returns loose tablets to the batch they came from* |

## 3.4 POS and billing

| ID | Built in | Checked by |
| --- | --- | --- |
| FR-POS-01 Add by barcode or search | POS search box (scanner = typing + Enter); medicine and pack barcodes | E2E barcode scan |
| FR-POS-02 FEFO, split across batches | `allocateFefo`, `createSale` | Unit + integration |
| FR-POS-03 Discounts within Admin limits | `calculateBill`, Settings limits; Admin may exceed | Unit + integration: *enforces discount limits…* |
| FR-POS-04 Cash, card, credit, change | `settlePayment`; POS payment panel | Unit: payment split |
| FR-POS-05 Thermal receipt | `/receipt/[id]` (58/80 mm per counter), hidden-frame printing | Smoke |
| FR-POS-06 Keyboard shortcuts | POS: F2, F4, F6, F7, F8, F9, F10, arrows, +/−, Del, Ctrl+Del, Esc | E2E (keyboard-only sale) |
| FR-POS-07 Hold and resume | `HeldBill`, `/api/held-bills` | Smoke (API) |
| FR-POS-08 Returns against bill | `/sales/[id]` return form, `createSalesReturn` | Integration |
| FR-POS-09 Reprint any receipt | `/sales` → Reprint, marked "duplicate copy" | Smoke |

## 3.5 Two-counter operation

| ID | Built in | Checked by |
| --- | --- | --- |
| FR-CTR-01 Both counters bill at once | One server, one database; row-level locks only on the batches involved | Integration: 20 parallel sales |
| FR-CTR-02 Same stock, prices, balances | Single PostgreSQL database | Integration |
| FR-CTR-03 Stock checked at save, short item named | `SELECT … FOR UPDATE`, guarded UPDATE, CHECK constraint, `ShortStockError` | Integration: *two counters racing for the last stock* |
| FR-CTR-04 Unique bill numbers | `DocumentSequence` row lock; unique index | Integration: bills 1–12 unique, no gaps |
| FR-CTR-05 Counter, user, time on every record | `Sale`, `SalesReturn`, `Payment`, ledger entries | Schema |
| FR-CTR-06 Tell user on network loss, no incomplete bill | Heartbeat banner, Save disabled offline, `clientRequestId` idempotency, single transaction | Integration: *saving the same bill twice…*, *a failed sale leaves nothing behind* |

## 3.6 Purchasing and suppliers

| ID | Built in | Checked by |
| --- | --- | --- |
| FR-PUR-01 Supplier records with opening balance | `saveSupplier`, `/suppliers` | Integration |
| FR-PUR-02 Purchase entry with batch, expiry, bonus, cost | `createPurchase`, `/purchases/new` | Integration: bonus lowers cost |
| FR-PUR-03 Receiving adds stock to batches | `addToBatch` (weighted average cost when a batch repeats) | Integration |
| FR-PUR-04 Purchase returns | `createPurchaseReturn`, purchase and supplier pages | Integration |
| FR-PUR-05 Supplier balances | `SupplierLedgerEntry`, statement, payments, reversals | Integration |
| FR-PUR-06 Reorder list | `reorderSuggestions`, `/stock?tab=reorder` | Integration |

## 3.7 Customers and udhaar

| ID | Built in | Checked by |
| --- | --- | --- |
| FR-CUS-01 Customer records with credit limit | `saveCustomer`, `/customers` | Integration |
| FR-CUS-02 Credit sales, limit warning | `createSale` (customer row locked), WARN/BLOCK setting | Integration: *warns at the credit limit…* |
| FR-CUS-03 Payments with receipt | `receiveCustomerPayment`, `/receipt/payment/[id]` | Integration |
| FR-CUS-04 Statement with running balance | `buildStatement`, customer page (printable) | Unit + integration |
| FR-CUS-05 Opening balance | First ledger entry | Integration |
| FR-CUS-06 Part paid, rest on udhaar | POS "Rest on udhaar", `settlePayment` | Unit + integration |
| FR-CUS-07 Separate entries, reversing corrections | Ledger + `reverseCustomerEntry` | Unit + integration |
| FR-CUS-08 Balance on POS and receipt | POS customer panel; `customerBalanceAfterPaisa` on receipt | Integration |
| FR-CUS-09 Outstanding list with last payment | `outstandingCustomers`, `/customers?owing=1`, report | Integration |

## 3.8 Dashboard and reports

| ID | Built in | Checked by |
| --- | --- | --- |
| FR-REP-01 Dashboard | `dashboardStats`, `/dashboard` | Smoke |
| FR-REP-02 Sales reports by day, range, user, counter, medicine, payment | `src/server/services/reports.ts` | Smoke (all reports, all roles) |
| FR-REP-03 Profit report, Admin only | `profit-by-medicine`, `profit-by-day` (`reports.profit`) | Smoke (refused for Pharmacist) |
| FR-REP-04 Stock reports | stock, low-stock, near-expiry, expired | Smoke |
| FR-REP-05 Supplier reports | purchases, purchase-returns, supplier-balances | Smoke |
| FR-REP-06 Customer reports | credit-sales, outstanding | Smoke |
| FR-REP-07 Print, PDF, Excel | `src/server/export.ts`, `/api/reports/[key]` | Smoke (PDF, Excel, CSV downloads); E2E Excel |

## 3.9 Backup, restore and settings

| ID | Built in | Checked by |
| --- | --- | --- |
| FR-SYS-01 Daily backup, keep 30 | `src/server/scheduler.ts`, `pruneOldBackups` | Manual run; integration backup |
| FR-SYS-02 Manual backup to folder or USB | Settings → Backup (Back up now, Copy, Download) | Integration |
| FR-SYS-03 Restore after confirmation | Type RESTORE + confirm; safety backup first | Integration: *restoring brings the data back exactly* |
| FR-SYS-04 Pharmacy settings | `/settings`, `/settings/counters` | Smoke |
| FR-SYS-05 Encrypted cloud copy, last date shown | `uploadPendingToCloud` (S3-compatible), Settings → Backup | Configuration (needs a bucket) |

## 5. Non-functional

| ID | How it is met |
| --- | --- |
| NFR-01 Search < 1 s at 20,000 medicines | Trigram GIN indexes on brand and generic name; barcode unique index; results limited to 15 |
| NFR-02 10-item bill in 30 s | Keyboard-only POS, scanner support, auto-print |
| NFR-03 Login screen < 10 s | Server-rendered page from the shop PC |
| NFR-04 Works offline | Everything runs on the shop network; only cloud backup uses the internet |
| NFR-05 Bill saved completely or not at all | Single transaction; integration test |
| NFR-06 Restore exact | pg_dump/pg_restore in one transaction; integration test |
| NFR-07 Role-based access | Permission table enforced on every page, action and API route |
| NFR-08 Data not readable without access | DB password-protected and local-only; backups AES-256-GCM; BitLocker recommended |
| NFR-09 Cashier ready after 30 minutes | Focused POS, on-screen shortcut hints, `docs/USER-GUIDE.md` |
| NFR-10 Updates without data loss | Versioned migrations; `update.ps1` backs up first; counters load the new version from the server |
| NFR-11 Counter needs only a browser | Web app; `open-counter.bat` shortcut |
