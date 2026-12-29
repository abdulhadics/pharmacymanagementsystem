/**
 * Import of the medicine list and opening stock from Excel or CSV (FR-INV-09).
 *
 * The file is checked row by row first ("dry run"), and every problem is reported with its row
 * number. Admin then imports the valid rows; bad rows can be fixed in Excel and imported again.
 * A row for a medicine that already exists (same brand name and strength) only adds its stock as
 * a new batch, so one medicine with three batches can be three rows.
 */
import ExcelJS from "exceljs";
import type { Db } from "../db";
import { UserError } from "../errors";
import { assertCan, audit, type Actor } from "./common";
import { saveMedicine } from "./medicines";
import { addToBatch } from "./stock";
import { parseRupees } from "@/lib/domain/money";
import { parseExpiry, todayKey } from "@/lib/domain/dates";
import { validateUnits, type UnitDef } from "@/lib/domain/units";

export const IMPORT_COLUMNS = [
  { key: "brand_name", label: "Brand Name", required: true, example: "Panadol" },
  { key: "generic_name", label: "Generic Name", example: "Paracetamol" },
  { key: "strength", label: "Strength", example: "500mg" },
  { key: "form", label: "Form", example: "Tablet" },
  { key: "manufacturer", label: "Manufacturer", example: "GSK" },
  { key: "category", label: "Category", example: "Analgesic" },
  { key: "barcode", label: "Barcode", example: "8961101001234" },
  { key: "base_unit", label: "Smallest Unit", example: "Tablet" },
  { key: "strip_size", label: "Units per Strip", example: "10" },
  { key: "box_size", label: "Units per Box", example: "200" },
  { key: "strip_price", label: "Strip Price", example: "35" },
  { key: "box_price", label: "Box Price", example: "700" },
  { key: "unit_price", label: "Loose Unit Price", example: "" },
  { key: "allow_loose", label: "Loose Sale (Y/N)", example: "Y" },
  { key: "reorder_level", label: "Reorder Level (units)", example: "100" },
  { key: "batch_no", label: "Batch No", example: "PN2401" },
  { key: "expiry", label: "Expiry (MM/YYYY)", example: "08/2027" },
  { key: "quantity", label: "Opening Qty (units)", example: "400" },
  { key: "unit_cost", label: "Cost per Unit", example: "2.80" },
] as const;

type Key = (typeof IMPORT_COLUMNS)[number]["key"];
export type ImportRow = Partial<Record<Key, string>>;

export interface ParsedRow {
  row: number; // spreadsheet row number, for error messages
  ok: boolean;
  errors: string[];
  medicine?: {
    brandName: string;
    genericName: string;
    strength: string;
    form: string;
    manufacturer: string;
    category: string;
    barcode: string | null;
    allowLooseSale: boolean;
    reorderLevel: number;
    units: UnitDef[];
  };
  stock?: { batchNo: string; expiry: string; quantity: number; unitCostPaisa: number };
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const headerAliases: Record<string, Key> = {};
for (const c of IMPORT_COLUMNS) {
  headerAliases[norm(c.key)] = c.key;
  headerAliases[norm(c.label)] = c.key;
}
Object.assign(headerAliases, {
  name: "brand_name", brand: "brand_name", medicine: "brand_name", medicinename: "brand_name", product: "brand_name",
  generic: "generic_name", formula: "generic_name", company: "manufacturer", mfg: "manufacturer",
  unit: "base_unit", stripsize: "strip_size", packsize: "box_size", boxsize: "box_size", batch: "batch_no", batchno: "batch_no",
  exp: "expiry", expirydate: "expiry", qty: "quantity", stock: "quantity", openingqty: "quantity", cost: "unit_cost", tp: "unit_cost",
  saleprice: "unit_price", mrp: "box_price", retailprice: "box_price",
} satisfies Record<string, Key>);

/** Reads an .xlsx or .csv file into rows keyed by our column names. */
export async function readSpreadsheet(buffer: Buffer, fileName: string): Promise<{ rows: ImportRow[]; unknownHeaders: string[] }> {
  let table: string[][];
  if (/\.csv$/i.test(fileName)) {
    table = parseCsv(buffer.toString("utf8").replace(/^\uFEFF/, ""));
  } else if (/\.xlsx$/i.test(fileName)) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as never);
    const ws = wb.worksheets[0];
    if (!ws) throw new UserError("The Excel file has no sheets");
    table = [];
    ws.eachRow({ includeEmpty: true }, (row) => {
      const cells: string[] = [];
      for (let i = 1; i <= ws.columnCount; i++) {
        const v = row.getCell(i).value as unknown;
        cells.push(cellToString(v));
      }
      table.push(cells);
    });
  } else {
    throw new UserError("Please upload an .xlsx or .csv file");
  }
  const headerIndex = table.findIndex((r) => r.some((c) => headerAliases[norm(c)] === "brand_name"));
  if (headerIndex < 0) throw new UserError('Could not find the header row. It needs a "Brand Name" column.');
  const headers = table[headerIndex].map((h) => headerAliases[norm(h)] ?? null);
  const unknownHeaders = table[headerIndex].filter((h, i) => h.trim() && !headers[i]);
  const rows: ImportRow[] = [];
  for (let r = headerIndex + 1; r < table.length; r++) {
    const obj: ImportRow & { __row?: string } = { __row: String(r + 1) } as never;
    let any = false;
    headers.forEach((k, i) => {
      if (!k) return;
      const v = (table[r][i] ?? "").trim();
      if (v) any = true;
      obj[k] = v;
    });
    if (any) rows.push(obj);
  }
  return { rows, unknownHeaders };
}

function cellToString(v: unknown): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (o.richText) return o.richText.map((t) => t.text).join("");
    if (o.text) return String(o.text);
    if (o.result !== undefined) return cellToString(o.result);
    return "";
  }
  return String(v);
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function int(v: string | undefined, label: string, errors: string[]): number | null {
  if (!v) return null;
  const n = Number(v.replace(/,/g, ""));
  if (!Number.isInteger(n) || n < 0) {
    errors.push(`${label} "${v}" must be a whole number`);
    return null;
  }
  return n;
}

function money(v: string | undefined, label: string, errors: string[]): number | null {
  if (!v) return null;
  try {
    return parseRupees(v);
  } catch {
    // Costs like 2.8333 are allowed for "cost per unit": keep fractions of a paisa.
    const n = Number(v.replace(/,/g, ""));
    if (Number.isFinite(n) && n >= 0) return n * 100;
    errors.push(`${label} "${v}" is not a valid amount`);
    return null;
  }
}

/** Checks one row and turns it into a medicine definition plus optional opening stock. */
export function parseImportRow(r: ImportRow, rowNumber: number, today = todayKey()): ParsedRow {
  const errors: string[] = [];
  const brand = (r.brand_name ?? "").trim();
  if (!brand) errors.push("Brand Name is required");
  const base = (r.base_unit || "Tablet").trim();
  const strip = int(r.strip_size, "Units per Strip", errors);
  const box = int(r.box_size, "Units per Box", errors);
  const stripPrice = money(r.strip_price, "Strip Price", errors);
  const boxPrice = money(r.box_price, "Box Price", errors);
  const unitPriceV = money(r.unit_price, "Loose Unit Price", errors);
  const units: UnitDef[] = [{ name: base, factor: 1, salePricePaisa: unitPriceV != null ? Math.round(unitPriceV) : null }];
  if (strip && strip > 1) units.push({ name: "Strip", factor: strip, salePricePaisa: stripPrice != null ? Math.round(stripPrice) : null });
  if (box && box > 1 && box !== strip) units.push({ name: "Box", factor: box, salePricePaisa: boxPrice != null ? Math.round(boxPrice) : null });
  if (stripPrice != null && !(strip && strip > 1)) errors.push("Strip Price given but Units per Strip is missing");
  if (boxPrice != null && !(box && box > 1)) errors.push("Box Price given but Units per Box is missing");
  if (units.length === 1 && units[0].salePricePaisa == null) errors.push("Give a price (Loose Unit Price, Strip Price or Box Price)");
  else errors.push(...validateUnits(units));

  const allow = (r.allow_loose ?? "Y").trim().toUpperCase();
  if (!["Y", "N", "YES", "NO", ""].includes(allow)) errors.push(`Loose Sale must be Y or N, not "${r.allow_loose}"`);
  const reorder = int(r.reorder_level, "Reorder Level", errors) ?? 0;

  let stock: ParsedRow["stock"];
  const hasStock = r.quantity || r.batch_no || r.expiry;
  if (hasStock) {
    const qty = int(r.quantity, "Opening Qty", errors);
    if (!qty) errors.push("Opening Qty is required when a batch is given");
    if (!r.batch_no) errors.push("Batch No is required when stock is given");
    let expiry = "";
    if (!r.expiry) errors.push("Expiry is required when stock is given");
    else {
      try {
        expiry = parseExpiry(r.expiry);
        if (expiry < today) errors.push(`Batch ${r.batch_no} is already expired (${r.expiry})`);
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    const cost = money(r.unit_cost, "Cost per Unit", errors) ?? 0;
    if (qty && r.batch_no && expiry) stock = { batchNo: r.batch_no, expiry, quantity: qty, unitCostPaisa: cost };
  }

  const ok = errors.length === 0;
  return {
    row: rowNumber,
    ok,
    errors,
    medicine: ok
      ? {
          brandName: brand,
          genericName: r.generic_name ?? "",
          strength: r.strength ?? "",
          form: r.form ?? "",
          manufacturer: r.manufacturer ?? "",
          category: r.category ?? "",
          barcode: r.barcode || null,
          allowLooseSale: !["N", "NO"].includes(allow),
          reorderLevel: reorder,
          units,
        }
      : undefined,
    stock: ok ? stock : undefined,
  };
}

export async function previewImport(buffer: Buffer, fileName: string) {
  const { rows, unknownHeaders } = await readSpreadsheet(buffer, fileName);
  const today = todayKey();
  const parsed = rows.map((r) => parseImportRow(r, Number((r as { __row?: string }).__row), today));
  // Same barcode twice in the file
  const seen = new Map<string, number>();
  for (const p of parsed) {
    const code = p.medicine?.barcode;
    if (!code) continue;
    if (seen.has(code)) {
      p.ok = false;
      p.errors.push(`Barcode ${code} also used on row ${seen.get(code)}`);
    } else seen.set(code, p.row);
  }
  return { parsed, unknownHeaders, total: parsed.length, valid: parsed.filter((p) => p.ok).length };
}

/** Imports the valid rows. Each row is its own transaction, so one bad row cannot spoil the rest. */
export async function runImport(db: Db, actor: Actor, buffer: Buffer, fileName: string) {
  assertCan(actor, "import.run");
  const preview = await previewImport(buffer, fileName);
  let created = 0;
  let batches = 0;
  const failed: { row: number; errors: string[] }[] = preview.parsed.filter((p) => !p.ok).map((p) => ({ row: p.row, errors: p.errors }));
  for (const p of preview.parsed.filter((x) => x.ok)) {
    try {
      const m = p.medicine!;
      let med = await db.medicine.findFirst({ where: { brandName: { equals: m.brandName, mode: "insensitive" }, strength: { equals: m.strength, mode: "insensitive" } } });
      if (!med) {
        med = await saveMedicine(db, actor, null, m);
        created++;
      }
      if (p.stock) {
        const s = p.stock;
        const medId = med.id;
        await db.$transaction((tx) =>
          addToBatch(tx, actor, { medicineId: medId, batchNo: s.batchNo, expiryDate: s.expiry, quantityBase: s.quantity, unitCostPaisa: s.unitCostPaisa, type: "OPENING", note: `Import ${fileName}` }),
        );
        batches++;
      }
    } catch (e) {
      failed.push({ row: p.row, errors: [(e as Error).message] });
    }
  }
  await audit(db, actor, "IMPORT", "Medicine", "", { fileName, created, batches, failed: failed.length });
  return { created, batches, failed: failed.sort((a, b) => a.row - b.row) };
}

/** A ready-to-fill Excel template with one example row. */
export async function importTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Medicines");
  ws.addRow(IMPORT_COLUMNS.map((c) => c.label)).font = { bold: true };
  ws.addRow(IMPORT_COLUMNS.map((c) => c.example));
  ws.addRow(["Panadol", "Paracetamol", "500mg", "Tablet", "GSK", "Analgesic", "", "Tablet", "10", "200", "35", "700", "", "Y", "100", "PN2402", "11/2027", "200", "2.80"]);
  ws.addRow(["Brufen Syrup", "Ibuprofen", "100mg/5ml", "Syrup", "Abbott", "Analgesic", "", "Bottle", "", "", "", "", "185", "Y", "10", "BS901", "03/2027", "24", "150"]);
  ws.columns.forEach((c) => (c.width = 18));
  const notes = wb.addWorksheet("How to fill");
  [
    "One row per medicine batch. A medicine with 3 batches can be 3 rows (same Brand Name and Strength).",
    "Smallest Unit: what stock is counted in (Tablet, Capsule, Bottle, Tube, Vial...).",
    "Units per Strip / Units per Box: how many smallest units are in one strip / one box. Leave empty if not sold that way.",
    "Prices are in rupees. Loose Unit Price is optional: if empty it is worked out from the strip or box price.",
    "Opening Qty and Reorder Level are in the smallest unit (tablets), not boxes.",
    "Cost per Unit is the purchase cost of ONE smallest unit in rupees (box cost / units per box).",
    "Expiry can be MM/YYYY (08/2027) or a full date. Month/year means the end of that month.",
  ].forEach((t) => notes.addRow([t]));
  notes.getColumn(1).width = 120;
  return Buffer.from(await wb.xlsx.writeBuffer());
}
