/**
 * Reports (FR-REP-01..07). Every report returns the same shape (title, columns, rows, totals),
 * so one table component shows them all and one exporter turns any of them into Excel, PDF or CSV.
 */
import type { Permission } from "@/lib/permissions";
import { dayRangeToInstants, dateKeyToDate, formatDateTime, todayKey, addDays, APP_TIMEZONE } from "@/lib/domain/dates";
import { getSettings, type DbOrTx } from "./common";
import { stockAlerts, stockValuation } from "./stock";
import { outstandingCustomers } from "./customers";
import { supplierBalances } from "./purchases";

export type ColumnType = "text" | "money" | "int" | "date" | "datetime";
export interface Column {
  key: string;
  label: string;
  type: ColumnType;
}
export type Row = Record<string, string | number | null>;
export interface ReportResult {
  title: string;
  subtitle: string;
  columns: Column[];
  rows: Row[];
  totals?: Row;
}

export interface ReportParams {
  from: string; // YYYY-MM-DD
  to: string;
  counterId?: number;
  userId?: number;
}

export interface ReportDef {
  key: string;
  title: string;
  group: "Sales" | "Profit" | "Stock" | "Suppliers" | "Customers";
  permission: Permission;
  usesDates: boolean;
  usesCounterUser?: boolean;
  run: (db: DbOrTx, p: ReportParams) => Promise<ReportResult>;
}

const tz = APP_TIMEZONE;
const sumCol = (rows: Row[], key: string) => rows.reduce((s, r) => s + (Number(r[key]) || 0), 0);
function totalsFor(rows: Row[], columns: Column[], label = "Total"): Row {
  const t: Row = {};
  columns.forEach((c, i) => {
    if (i === 0) t[c.key] = label;
    else if (c.type === "money" || (c.type === "int" && !/level|days/i.test(c.key))) t[c.key] = sumCol(rows, c.key);
    else t[c.key] = null;
  });
  return t;
}
const rangeText = (p: ReportParams) => (p.from === p.to ? `For ${p.from}` : `From ${p.from} to ${p.to}`);

function saleFilters(p: ReportParams) {
  const { gte, lt } = dayRangeToInstants(p.from, p.to);
  return { gte, lt, counterId: p.counterId ?? null, userId: p.userId ?? null };
}

// ─────────────── Sales ───────────────

async function salesByDay(db: DbOrTx, p: ReportParams): Promise<ReportResult> {
  const f = saleFilters(p);
  const rows = await db.$queryRaw<Row[]>`
    WITH s AS (
      SELECT to_char(s."createdAt" AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day, s.*
      FROM "Sale" s
      WHERE s."createdAt" >= ${f.gte} AND s."createdAt" < ${f.lt}
        AND (${f.counterId}::int IS NULL OR s."counterId" = ${f.counterId}::int)
        AND (${f.userId}::int IS NULL OR s."userId" = ${f.userId}::int)
    ), r AS (
      SELECT to_char(r."createdAt" AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day, SUM(r."totalPaisa")::int AS returns
      FROM "SalesReturn" r
      WHERE r."createdAt" >= ${f.gte} AND r."createdAt" < ${f.lt}
        AND (${f.counterId}::int IS NULL OR r."counterId" = ${f.counterId}::int)
        AND (${f.userId}::int IS NULL OR r."userId" = ${f.userId}::int)
      GROUP BY 1
    ), days AS (SELECT day FROM s UNION SELECT day FROM r)
    SELECT d.day,
      COUNT(s.id)::int AS bills,
      COALESCE(SUM(s."subtotalPaisa"),0)::int AS gross,
      COALESCE(SUM(s."itemDiscountPaisa" + s."billDiscountPaisa"),0)::int AS discount,
      COALESCE(SUM(s."totalPaisa"),0)::int AS sales,
      COALESCE(MAX(r.returns),0)::int AS returns,
      (COALESCE(SUM(s."totalPaisa"),0) - COALESCE(MAX(r.returns),0))::int AS net,
      COALESCE(SUM(s."cashPaisa"),0)::int AS cash,
      COALESCE(SUM(s."cardPaisa"),0)::int AS card,
      COALESCE(SUM(s."creditPaisa"),0)::int AS credit
    FROM days d LEFT JOIN s ON s.day = d.day LEFT JOIN r ON r.day = d.day
    GROUP BY d.day ORDER BY d.day`;
  const columns: Column[] = [
    { key: "day", label: "Date", type: "date" },
    { key: "bills", label: "Bills", type: "int" },
    { key: "gross", label: "Gross", type: "money" },
    { key: "discount", label: "Discount", type: "money" },
    { key: "sales", label: "Sales", type: "money" },
    { key: "returns", label: "Returns", type: "money" },
    { key: "net", label: "Net sales", type: "money" },
    { key: "cash", label: "Cash", type: "money" },
    { key: "card", label: "Card", type: "money" },
    { key: "credit", label: "Udhaar", type: "money" },
  ];
  return { title: "Sales by day", subtitle: rangeText(p), columns, rows, totals: totalsFor(rows, columns) };
}

async function salesBy(db: DbOrTx, p: ReportParams, by: "user" | "counter" | "payment"): Promise<ReportResult> {
  const f = saleFilters(p);
  if (by === "payment") {
    const r = await db.$queryRaw<{ cash: number; card: number; credit: number; bills: number }[]>`
      SELECT COALESCE(SUM("cashPaisa"),0)::int cash, COALESCE(SUM("cardPaisa"),0)::int card, COALESCE(SUM("creditPaisa"),0)::int credit, COUNT(*)::int bills
      FROM "Sale" WHERE "createdAt" >= ${f.gte} AND "createdAt" < ${f.lt}
        AND (${f.counterId}::int IS NULL OR "counterId" = ${f.counterId}::int)
        AND (${f.userId}::int IS NULL OR "userId" = ${f.userId}::int)`;
    const counts = await db.$queryRaw<{ cash: number; card: number; credit: number }[]>`
      SELECT COUNT(*) FILTER (WHERE "cashPaisa" > 0)::int cash, COUNT(*) FILTER (WHERE "cardPaisa" > 0)::int card, COUNT(*) FILTER (WHERE "creditPaisa" > 0)::int credit
      FROM "Sale" WHERE "createdAt" >= ${f.gte} AND "createdAt" < ${f.lt}
        AND (${f.counterId}::int IS NULL OR "counterId" = ${f.counterId}::int)
        AND (${f.userId}::int IS NULL OR "userId" = ${f.userId}::int)`;
    const rows: Row[] = [
      { name: "Cash", bills: counts[0].cash, amount: r[0].cash },
      { name: "Card", bills: counts[0].card, amount: r[0].card },
      { name: "Udhaar (credit)", bills: counts[0].credit, amount: r[0].credit },
    ];
    const columns: Column[] = [
      { key: "name", label: "Payment type", type: "text" },
      { key: "bills", label: "Bills using it", type: "int" },
      { key: "amount", label: "Amount", type: "money" },
    ];
    return { title: "Sales by payment type", subtitle: rangeText(p), columns, rows, totals: { name: "Total", bills: r[0].bills, amount: sumCol(rows, "amount") } };
  }
  const rows =
    by === "user"
      ? await db.$queryRaw<Row[]>`
        SELECT u."fullName" AS name, COUNT(s.id)::int AS bills, COALESCE(SUM(s."totalPaisa"),0)::int AS sales,
          COALESCE(SUM(s."itemDiscountPaisa"+s."billDiscountPaisa"),0)::int AS discount,
          COALESCE((SELECT SUM(r."totalPaisa") FROM "SalesReturn" r WHERE r."userId" = u.id AND r."createdAt" >= ${f.gte} AND r."createdAt" < ${f.lt}
            AND (${f.counterId}::int IS NULL OR r."counterId" = ${f.counterId}::int)),0)::int AS returns
        FROM "User" u JOIN "Sale" s ON s."userId" = u.id AND s."createdAt" >= ${f.gte} AND s."createdAt" < ${f.lt}
          AND (${f.counterId}::int IS NULL OR s."counterId" = ${f.counterId}::int)
        GROUP BY u.id ORDER BY sales DESC`
      : await db.$queryRaw<Row[]>`
        SELECT c.name AS name, COUNT(s.id)::int AS bills, COALESCE(SUM(s."totalPaisa"),0)::int AS sales,
          COALESCE(SUM(s."itemDiscountPaisa"+s."billDiscountPaisa"),0)::int AS discount,
          COALESCE((SELECT SUM(r."totalPaisa") FROM "SalesReturn" r WHERE r."counterId" = c.id AND r."createdAt" >= ${f.gte} AND r."createdAt" < ${f.lt}
            AND (${f.userId}::int IS NULL OR r."userId" = ${f.userId}::int)),0)::int AS returns
        FROM "Counter" c JOIN "Sale" s ON s."counterId" = c.id AND s."createdAt" >= ${f.gte} AND s."createdAt" < ${f.lt}
          AND (${f.userId}::int IS NULL OR s."userId" = ${f.userId}::int)
        GROUP BY c.id ORDER BY c.name`;
  rows.forEach((r) => (r.net = Number(r.sales) - Number(r.returns)));
  const columns: Column[] = [
    { key: "name", label: by === "user" ? "User" : "Counter", type: "text" },
    { key: "bills", label: "Bills", type: "int" },
    { key: "discount", label: "Discount given", type: "money" },
    { key: "sales", label: "Sales", type: "money" },
    { key: "returns", label: "Returns", type: "money" },
    { key: "net", label: "Net sales", type: "money" },
  ];
  return { title: by === "user" ? "Sales by user" : "Sales by counter", subtitle: rangeText(p), columns, rows, totals: totalsFor(rows, columns) };
}

async function salesByMedicine(db: DbOrTx, p: ReportParams): Promise<ReportResult> {
  const f = saleFilters(p);
  const rows = await db.$queryRaw<Row[]>`
    SELECT m."brandName" || CASE WHEN m.strength <> '' THEN ' ' || m.strength ELSE '' END AS medicine,
      m."genericName" AS generic, m."baseUnitName" AS unit,
      SUM(l."quantityBase")::int AS qty, COUNT(DISTINCT l."saleId")::int AS bills, SUM(l."netPaisa")::int AS sales
    FROM "SaleLine" l JOIN "Sale" s ON s.id = l."saleId" JOIN "Medicine" m ON m.id = l."medicineId"
    WHERE s."createdAt" >= ${f.gte} AND s."createdAt" < ${f.lt}
      AND (${f.counterId}::int IS NULL OR s."counterId" = ${f.counterId}::int)
      AND (${f.userId}::int IS NULL OR s."userId" = ${f.userId}::int)
    GROUP BY m.id ORDER BY sales DESC`;
  const columns: Column[] = [
    { key: "medicine", label: "Medicine", type: "text" },
    { key: "generic", label: "Generic", type: "text" },
    { key: "qty", label: "Qty sold (smallest unit)", type: "int" },
    { key: "unit", label: "Unit", type: "text" },
    { key: "bills", label: "Bills", type: "int" },
    { key: "sales", label: "Sales (after discounts)", type: "money" },
  ];
  return { title: "Sales by medicine", subtitle: rangeText(p), columns, rows, totals: totalsFor(rows, columns) };
}

async function billList(db: DbOrTx, p: ReportParams): Promise<ReportResult> {
  const f = saleFilters(p);
  const rows = await db.$queryRaw<Row[]>`
    SELECT s."billNo" AS bill, s."createdAt" AS time, c.name AS counter, u."fullName" AS "user", COALESCE(cu.name, '') AS customer,
      s."totalPaisa" AS total, s."cashPaisa" AS cash, s."cardPaisa" AS card, s."creditPaisa" AS credit,
      COALESCE((SELECT SUM(r."totalPaisa") FROM "SalesReturn" r WHERE r."saleId" = s.id),0)::int AS returned
    FROM "Sale" s JOIN "Counter" c ON c.id = s."counterId" JOIN "User" u ON u.id = s."userId" LEFT JOIN "Customer" cu ON cu.id = s."customerId"
    WHERE s."createdAt" >= ${f.gte} AND s."createdAt" < ${f.lt}
      AND (${f.counterId}::int IS NULL OR s."counterId" = ${f.counterId}::int)
      AND (${f.userId}::int IS NULL OR s."userId" = ${f.userId}::int)
    ORDER BY s.id`;
  rows.forEach((r) => (r.time = formatDateTime(r.time as unknown as Date)));
  const columns: Column[] = [
    { key: "bill", label: "Bill no", type: "text" },
    { key: "time", label: "Date and time", type: "text" },
    { key: "counter", label: "Counter", type: "text" },
    { key: "user", label: "User", type: "text" },
    { key: "customer", label: "Customer", type: "text" },
    { key: "total", label: "Total", type: "money" },
    { key: "cash", label: "Cash", type: "money" },
    { key: "card", label: "Card", type: "money" },
    { key: "credit", label: "Udhaar", type: "money" },
    { key: "returned", label: "Returned", type: "money" },
  ];
  return { title: "Bill list", subtitle: rangeText(p), columns, rows, totals: totalsFor(rows, columns) };
}

// ─────────────── Profit (Admin only) ───────────────

async function profitByMedicine(db: DbOrTx, p: ReportParams): Promise<ReportResult> {
  const f = saleFilters(p);
  // Revenue and cost of what was sold in the range, minus what was returned in the range.
  const rows = await db.$queryRaw<Row[]>`
    WITH sold AS (
      SELECT l."medicineId", SUM(l."netPaisa")::numeric AS revenue, SUM(l."quantityBase") AS qty,
        SUM((SELECT SUM(a."quantityBase" * a."unitCostPaisa") FROM "SaleLineBatch" a WHERE a."saleLineId" = l.id)) AS cost
      FROM "SaleLine" l JOIN "Sale" s ON s.id = l."saleId"
      WHERE s."createdAt" >= ${f.gte} AND s."createdAt" < ${f.lt}
      GROUP BY l."medicineId"
    ), ret AS (
      SELECT l."medicineId", SUM(rl."amountPaisa")::numeric AS revenue, SUM(rl."quantityBase") AS qty, SUM(rl."quantityBase" * a."unitCostPaisa") AS cost
      FROM "SalesReturnLine" rl JOIN "SalesReturn" r ON r.id = rl."salesReturnId"
      JOIN "SaleLineBatch" a ON a.id = rl."saleLineBatchId" JOIN "SaleLine" l ON l.id = a."saleLineId"
      WHERE r."createdAt" >= ${f.gte} AND r."createdAt" < ${f.lt}
      GROUP BY l."medicineId"
    )
    SELECT m."brandName" || CASE WHEN m.strength <> '' THEN ' ' || m.strength ELSE '' END AS medicine,
      (COALESCE(sold.qty,0) - COALESCE(ret.qty,0))::int AS qty,
      ROUND(COALESCE(sold.revenue,0) - COALESCE(ret.revenue,0))::int AS revenue,
      ROUND(COALESCE(sold.cost,0) - COALESCE(ret.cost,0))::int AS cost
    FROM "Medicine" m LEFT JOIN sold ON sold."medicineId" = m.id LEFT JOIN ret ON ret."medicineId" = m.id
    WHERE sold."medicineId" IS NOT NULL OR ret."medicineId" IS NOT NULL
    ORDER BY (COALESCE(sold.revenue,0) - COALESCE(ret.revenue,0) - COALESCE(sold.cost,0) + COALESCE(ret.cost,0)) DESC`;
  rows.forEach((r) => {
    r.profit = Number(r.revenue) - Number(r.cost);
    r.margin = Number(r.revenue) > 0 ? `${((Number(r.profit) / Number(r.revenue)) * 100).toFixed(1)}%` : "";
  });
  const columns: Column[] = [
    { key: "medicine", label: "Medicine", type: "text" },
    { key: "qty", label: "Net qty sold", type: "int" },
    { key: "revenue", label: "Sales", type: "money" },
    { key: "cost", label: "Cost (batch price)", type: "money" },
    { key: "profit", label: "Profit", type: "money" },
    { key: "margin", label: "Margin", type: "text" },
  ];
  const totals = totalsFor(rows, columns);
  totals.margin = Number(totals.revenue) > 0 ? `${((Number(totals.profit) / Number(totals.revenue)) * 100).toFixed(1)}%` : "";
  return { title: "Profit by medicine", subtitle: `${rangeText(p)}. Profit = sale price after discounts minus batch cost.`, columns, rows, totals };
}

async function profitByDay(db: DbOrTx, p: ReportParams): Promise<ReportResult> {
  const f = saleFilters(p);
  const rows = await db.$queryRaw<Row[]>`
    WITH sold AS (
      SELECT to_char(s."createdAt" AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day, SUM(l."netPaisa")::numeric AS revenue,
        SUM((SELECT SUM(a."quantityBase" * a."unitCostPaisa") FROM "SaleLineBatch" a WHERE a."saleLineId" = l.id)) AS cost
      FROM "SaleLine" l JOIN "Sale" s ON s.id = l."saleId"
      WHERE s."createdAt" >= ${f.gte} AND s."createdAt" < ${f.lt} GROUP BY 1
    ), ret AS (
      SELECT to_char(r."createdAt" AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day, SUM(rl."amountPaisa")::numeric AS revenue, SUM(rl."quantityBase" * a."unitCostPaisa") AS cost
      FROM "SalesReturnLine" rl JOIN "SalesReturn" r ON r.id = rl."salesReturnId" JOIN "SaleLineBatch" a ON a.id = rl."saleLineBatchId"
      WHERE r."createdAt" >= ${f.gte} AND r."createdAt" < ${f.lt} GROUP BY 1
    ), days AS (SELECT day FROM sold UNION SELECT day FROM ret)
    SELECT d.day, ROUND(COALESCE(sold.revenue,0) - COALESCE(ret.revenue,0))::int AS revenue, ROUND(COALESCE(sold.cost,0) - COALESCE(ret.cost,0))::int AS cost
    FROM days d LEFT JOIN sold ON sold.day = d.day LEFT JOIN ret ON ret.day = d.day ORDER BY d.day`;
  rows.forEach((r) => (r.profit = Number(r.revenue) - Number(r.cost)));
  const columns: Column[] = [
    { key: "day", label: "Date", type: "date" },
    { key: "revenue", label: "Net sales", type: "money" },
    { key: "cost", label: "Cost", type: "money" },
    { key: "profit", label: "Profit", type: "money" },
  ];
  return { title: "Profit by day", subtitle: rangeText(p), columns, rows, totals: totalsFor(rows, columns) };
}

// ─────────────── Stock ───────────────

async function currentStock(db: DbOrTx): Promise<ReportResult> {
  const list = await stockValuation(db);
  const rows: Row[] = list.map((s) => ({
    medicine: s.medicine,
    generic: s.genericName,
    category: s.category,
    stock: s.quantityText || "0",
    qty: s.quantity,
    value: s.valuePaisa,
    status: [s.low ? "Low" : "", s.nearExpiry ? "Near expiry" : "", s.expiredQuantity ? "Has expired stock" : ""].filter(Boolean).join(", "),
  }));
  const columns: Column[] = [
    { key: "medicine", label: "Medicine", type: "text" },
    { key: "generic", label: "Generic", type: "text" },
    { key: "category", label: "Category", type: "text" },
    { key: "stock", label: "Stock", type: "text" },
    { key: "qty", label: "Qty (smallest unit)", type: "int" },
    { key: "value", label: "Value at cost", type: "money" },
    { key: "status", label: "Status", type: "text" },
  ];
  return { title: "Current stock and value", subtitle: `As of ${todayKey()}`, columns, rows, totals: { medicine: "Total", value: sumCol(rows, "value"), qty: sumCol(rows, "qty") } };
}

async function lowStock(db: DbOrTx): Promise<ReportResult> {
  const { lowStock } = await stockAlerts(db);
  const meds = await db.medicine.findMany({ where: { id: { in: lowStock.map((l) => l.id) } }, include: { units: true } });
  const { describeQuantity } = await import("@/lib/domain/units");
  const rows: Row[] = lowStock.map((l) => {
    const units = meds.find((m) => m.id === l.id)!.units;
    return { medicine: `${l.brandName} ${l.strength}`.trim(), stock: describeQuantity(l.sellable, units) || "0", reorderLevel: describeQuantity(l.reorderLevel, units) };
  });
  return {
    title: "Low stock",
    subtitle: "Medicines at or below their reorder level (expired stock not counted)",
    columns: [
      { key: "medicine", label: "Medicine", type: "text" },
      { key: "stock", label: "Sellable stock", type: "text" },
      { key: "reorderLevel", label: "Reorder level", type: "text" },
    ],
    rows,
  };
}

async function expiryReport(db: DbOrTx, which: "near" | "expired"): Promise<ReportResult> {
  const a = await stockAlerts(db);
  const list = which === "near" ? a.nearExpiry : a.expired;
  const rows: Row[] = list.map((b) => ({ medicine: b.medicine, batch: b.batchNo, expiry: b.expiryDate, stock: b.quantityText, value: b.valuePaisa }));
  const columns: Column[] = [
    { key: "medicine", label: "Medicine", type: "text" },
    { key: "batch", label: "Batch", type: "text" },
    { key: "expiry", label: "Expiry", type: "date" },
    { key: "stock", label: "Stock", type: "text" },
    { key: "value", label: "Value at cost", type: "money" },
  ];
  return {
    title: which === "near" ? "Near-expiry stock" : "Expired stock",
    subtitle: which === "near" ? `Expiring within ${a.nearExpiryDays} days` : "Past expiry: cannot be sold. Return to supplier or adjust out.",
    columns,
    rows,
    totals: { medicine: "Total", value: sumCol(rows, "value") },
  };
}

// ─────────────── Suppliers and customers ───────────────

async function purchasesReport(db: DbOrTx, p: ReportParams): Promise<ReportResult> {
  const rows = await db.$queryRaw<Row[]>`
    SELECT pu."invoiceDate" AS date, su.name AS supplier, pu."invoiceNo" AS invoice, pu."totalPaisa" AS total,
      COALESCE((SELECT SUM(r."totalPaisa") FROM "PurchaseReturn" r WHERE r."purchaseId" = pu.id),0)::int AS returned
    FROM "Purchase" pu JOIN "Supplier" su ON su.id = pu."supplierId"
    WHERE pu."invoiceDate" >= ${dateKeyToDate(p.from)}::date AND pu."invoiceDate" <= ${dateKeyToDate(p.to)}::date
    ORDER BY pu."invoiceDate", pu.id`;
  rows.forEach((r) => (r.date = (r.date as unknown as Date).toISOString().slice(0, 10)));
  const columns: Column[] = [
    { key: "date", label: "Invoice date", type: "date" },
    { key: "supplier", label: "Supplier", type: "text" },
    { key: "invoice", label: "Invoice no", type: "text" },
    { key: "total", label: "Amount", type: "money" },
    { key: "returned", label: "Returned", type: "money" },
  ];
  return { title: "Purchases", subtitle: rangeText(p), columns, rows, totals: totalsFor(rows, columns) };
}

async function purchaseReturnsReport(db: DbOrTx, p: ReportParams): Promise<ReportResult> {
  const { gte, lt } = dayRangeToInstants(p.from, p.to);
  const rows = await db.$queryRaw<Row[]>`
    SELECT r."returnNo" AS "returnNo", r."createdAt" AS time, su.name AS supplier, COALESCE(pu."invoiceNo", '') AS invoice, r."totalPaisa" AS total, r.note
    FROM "PurchaseReturn" r JOIN "Supplier" su ON su.id = r."supplierId" LEFT JOIN "Purchase" pu ON pu.id = r."purchaseId"
    WHERE r."createdAt" >= ${gte} AND r."createdAt" < ${lt} ORDER BY r.id`;
  rows.forEach((r) => (r.time = formatDateTime(r.time as unknown as Date)));
  const columns: Column[] = [
    { key: "returnNo", label: "Return no", type: "text" },
    { key: "time", label: "Date", type: "text" },
    { key: "supplier", label: "Supplier", type: "text" },
    { key: "invoice", label: "Against invoice", type: "text" },
    { key: "total", label: "Amount", type: "money" },
    { key: "note", label: "Note", type: "text" },
  ];
  return { title: "Purchase returns", subtitle: rangeText(p), columns, rows, totals: totalsFor(rows, columns) };
}

async function supplierBalancesReport(db: DbOrTx): Promise<ReportResult> {
  const list = await supplierBalances(db);
  const rows: Row[] = list.map((s) => ({ supplier: s.name, contact: s.contactPerson, phone: s.phone, balance: s.balancePaisa }));
  const columns: Column[] = [
    { key: "supplier", label: "Supplier", type: "text" },
    { key: "contact", label: "Contact", type: "text" },
    { key: "phone", label: "Phone", type: "text" },
    { key: "balance", label: "We owe", type: "money" },
  ];
  return { title: "Supplier balances", subtitle: `As of ${todayKey()}`, columns, rows, totals: totalsFor(rows, columns) };
}

async function creditSalesReport(db: DbOrTx, p: ReportParams): Promise<ReportResult> {
  const f = saleFilters(p);
  const rows = await db.$queryRaw<Row[]>`
    SELECT s."billNo" AS bill, s."createdAt" AS time, cu.name AS customer, cu.phone, s."totalPaisa" AS total, s."creditPaisa" AS credit
    FROM "Sale" s JOIN "Customer" cu ON cu.id = s."customerId"
    WHERE s."creditPaisa" > 0 AND s."createdAt" >= ${f.gte} AND s."createdAt" < ${f.lt} ORDER BY s.id`;
  rows.forEach((r) => (r.time = formatDateTime(r.time as unknown as Date)));
  const columns: Column[] = [
    { key: "bill", label: "Bill no", type: "text" },
    { key: "time", label: "Date", type: "text" },
    { key: "customer", label: "Customer", type: "text" },
    { key: "phone", label: "Phone", type: "text" },
    { key: "total", label: "Bill total", type: "money" },
    { key: "credit", label: "On udhaar", type: "money" },
  ];
  return { title: "Credit (udhaar) sales", subtitle: rangeText(p), columns, rows, totals: totalsFor(rows, columns) };
}

async function outstandingReport(db: DbOrTx): Promise<ReportResult> {
  const list = await outstandingCustomers(db);
  const rows: Row[] = list.map((c) => ({
    customer: c.name,
    phone: c.phone,
    balance: c.balance,
    limit: c.creditLimitPaisa,
    lastPayment: c.lastPaymentAt ? formatDateTime(c.lastPaymentAt) : "Never",
    lastCredit: c.lastCreditAt ? formatDateTime(c.lastCreditAt) : "",
  }));
  const columns: Column[] = [
    { key: "customer", label: "Customer", type: "text" },
    { key: "phone", label: "Phone", type: "text" },
    { key: "balance", label: "Owes", type: "money" },
    { key: "limit", label: "Credit limit", type: "money" },
    { key: "lastPayment", label: "Last payment", type: "text" },
    { key: "lastCredit", label: "Last credit sale", type: "text" },
  ];
  return { title: "Outstanding customer balances", subtitle: `As of ${todayKey()}`, columns, rows, totals: { customer: "Total", balance: sumCol(rows, "balance") } };
}

export const REPORTS: ReportDef[] = [
  { key: "sales-by-day", title: "Sales by day", group: "Sales", permission: "reports.sales", usesDates: true, usesCounterUser: true, run: salesByDay },
  { key: "bills", title: "Bill list", group: "Sales", permission: "reports.sales", usesDates: true, usesCounterUser: true, run: billList },
  { key: "sales-by-user", title: "Sales by user", group: "Sales", permission: "reports.sales", usesDates: true, usesCounterUser: true, run: (db, p) => salesBy(db, p, "user") },
  { key: "sales-by-counter", title: "Sales by counter", group: "Sales", permission: "reports.sales", usesDates: true, usesCounterUser: true, run: (db, p) => salesBy(db, p, "counter") },
  { key: "sales-by-payment", title: "Sales by payment type", group: "Sales", permission: "reports.sales", usesDates: true, usesCounterUser: true, run: (db, p) => salesBy(db, p, "payment") },
  { key: "sales-by-medicine", title: "Sales by medicine", group: "Sales", permission: "reports.sales", usesDates: true, usesCounterUser: true, run: salesByMedicine },
  { key: "profit-by-medicine", title: "Profit by medicine", group: "Profit", permission: "reports.profit", usesDates: true, run: profitByMedicine },
  { key: "profit-by-day", title: "Profit by day", group: "Profit", permission: "reports.profit", usesDates: true, run: profitByDay },
  { key: "stock", title: "Current stock and value", group: "Stock", permission: "reports.stock", usesDates: false, run: (db) => currentStock(db) },
  { key: "low-stock", title: "Low stock", group: "Stock", permission: "reports.stock", usesDates: false, run: (db) => lowStock(db) },
  { key: "near-expiry", title: "Near-expiry stock", group: "Stock", permission: "reports.stock", usesDates: false, run: (db) => expiryReport(db, "near") },
  { key: "expired", title: "Expired stock", group: "Stock", permission: "reports.stock", usesDates: false, run: (db) => expiryReport(db, "expired") },
  { key: "purchases", title: "Purchases", group: "Suppliers", permission: "reports.suppliers", usesDates: true, run: purchasesReport },
  { key: "purchase-returns", title: "Purchase returns", group: "Suppliers", permission: "reports.suppliers", usesDates: true, run: purchaseReturnsReport },
  { key: "supplier-balances", title: "Supplier balances", group: "Suppliers", permission: "reports.suppliers", usesDates: false, run: (db) => supplierBalancesReport(db) },
  { key: "credit-sales", title: "Credit (udhaar) sales", group: "Customers", permission: "reports.customers", usesDates: true, run: creditSalesReport },
  { key: "outstanding", title: "Outstanding balances", group: "Customers", permission: "reports.customers", usesDates: false, run: (db) => outstandingReport(db) },
];

export function defaultRange(): { from: string; to: string } {
  const to = todayKey();
  return { from: to, to };
}

/** Dashboard numbers (FR-REP-01). */
export async function dashboardStats(db: DbOrTx) {
  const today = todayKey();
  const { gte, lt } = dayRangeToInstants(today, today);
  const [sales, returns, alerts, outstanding, recent, byCounter] = await Promise.all([
    db.sale.aggregate({ where: { createdAt: { gte, lt } }, _sum: { totalPaisa: true, cashPaisa: true, cardPaisa: true, creditPaisa: true }, _count: true }),
    db.salesReturn.aggregate({ where: { createdAt: { gte, lt } }, _sum: { totalPaisa: true } }),
    stockAlerts(db),
    db.customerLedgerEntry.aggregate({ _sum: { amountPaisa: true } }),
    db.sale.findMany({ take: 8, orderBy: { id: "desc" }, include: { counter: true, user: true, customer: true } }),
    db.sale.groupBy({ by: ["counterId"], where: { createdAt: { gte, lt } }, _sum: { totalPaisa: true }, _count: true }),
  ]);
  const counters = await db.counter.findMany();
  const last7 = await salesByDay(db, { from: addDays(today, -6), to: today });
  const settings = await getSettings(db);
  return {
    today,
    salesPaisa: sales._sum.totalPaisa ?? 0,
    returnsPaisa: returns._sum.totalPaisa ?? 0,
    bills: sales._count,
    cashPaisa: sales._sum.cashPaisa ?? 0,
    cardPaisa: sales._sum.cardPaisa ?? 0,
    creditPaisa: sales._sum.creditPaisa ?? 0,
    lowStockCount: alerts.lowStock.length,
    nearExpiryCount: alerts.nearExpiry.length,
    expiredCount: alerts.expired.length,
    outstandingCreditPaisa: outstanding._sum.amountPaisa ?? 0,
    recent,
    byCounter: byCounter.map((b) => ({ counter: counters.find((c) => c.id === b.counterId)?.name ?? "", bills: b._count, totalPaisa: b._sum.totalPaisa ?? 0 })),
    last7: last7.rows.map((r) => ({ day: String(r.day), net: Number(r.net) })),
    lastBackupAt: settings.lastBackupAt,
    lastCloudBackupAt: settings.lastCloudBackupAt,
    alerts,
  };
}
