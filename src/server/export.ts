/**
 * Turns any report into Excel, PDF or CSV (FR-REP-07). Reports share one shape, so one
 * exporter covers all of them, and a new report gets exports for free.
 */
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { formatAmount, toRupees } from "@/lib/domain/money";
import { formatDateKey, formatDateTime } from "@/lib/domain/dates";
import type { Column, ReportResult, Row } from "./services/reports";

function cellText(c: Column, v: Row[string]): string {
  if (v == null || v === "") return "";
  if (c.type === "money") return formatAmount(Number(v));
  if (c.type === "int") return Number(v).toLocaleString("en-PK");
  if (c.type === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return formatDateKey(v);
  return String(v);
}

export async function reportToXlsx(r: ReportResult, pharmacyName: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = pharmacyName;
  const ws = wb.addWorksheet(r.title.slice(0, 31));
  ws.addRow([pharmacyName]).font = { bold: true, size: 14 };
  ws.addRow([r.title]).font = { bold: true, size: 12 };
  ws.addRow([r.subtitle]);
  ws.addRow([`Printed ${formatDateTime(new Date())}`]).font = { italic: true, size: 9 };
  ws.addRow([]);
  const header = ws.addRow(r.columns.map((c) => (c.type === "money" ? `${c.label} (Rs)` : c.label)));
  header.font = { bold: true };
  header.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
    cell.border = { bottom: { style: "thin" } };
  });
  const asValue = (c: Column, v: Row[string]) => (v == null ? null : c.type === "money" ? toRupees(Number(v)) : c.type === "int" ? Number(v) : v);
  for (const row of r.rows) ws.addRow(r.columns.map((c) => asValue(c, row[c.key])));
  if (r.totals) ws.addRow(r.columns.map((c) => asValue(c, r.totals![c.key] ?? null))).font = { bold: true };
  r.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    if (c.type === "money") col.numFmt = "#,##0.00";
    const longest = Math.max(c.label.length + 5, ...r.rows.slice(0, 500).map((row) => cellText(c, row[c.key]).length));
    col.width = Math.min(45, Math.max(10, longest + 2));
  });
  ws.views = [{ state: "frozen", ySplit: 6 }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function reportToCsv(r: ReportResult): string {
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = [r.columns.map((c) => esc(c.type === "money" ? `${c.label} (Rs)` : c.label)).join(",")];
  const val = (c: Column, v: Row[string]) => (v == null ? "" : c.type === "money" ? toRupees(Number(v)).toFixed(2) : String(v));
  for (const row of r.rows) lines.push(r.columns.map((c) => esc(val(c, row[c.key]))).join(","));
  if (r.totals) lines.push(r.columns.map((c) => esc(val(c, r.totals![c.key] ?? null))).join(","));
  return "\uFEFF" + lines.join("\r\n"); // BOM so Excel opens it as UTF-8
}

export function reportToPdf(r: ReportResult, pharmacyName: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const wide = r.columns.length > 6;
    const doc = new PDFDocument({ size: "A4", layout: wide ? "landscape" : "portrait", margin: 36, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    doc.font("Helvetica-Bold").fontSize(14).text(pharmacyName);
    doc.fontSize(12).text(r.title);
    doc.font("Helvetica").fontSize(9).fillColor("#475569").text(`${r.subtitle}   ·   Printed ${formatDateTime(new Date())}`);
    doc.fillColor("black").moveDown(0.6);

    // Column widths in proportion to their content, with sensible minimums.
    const sample = [...r.rows.slice(0, 200), ...(r.totals ? [r.totals] : [])];
    const weights = r.columns.map((c) => Math.max(c.label.length, ...sample.map((row) => cellText(c, row[c.key]).length), 4));
    const totalW = weights.reduce((a, b) => a + b, 0);
    const widths = weights.map((w) => (w / totalW) * width);
    const fontSize = r.columns.length > 8 ? 7.5 : 8.5;

    const drawRow = (cells: string[], bold = false, fill?: string) => {
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(fontSize);
      const h = Math.max(...cells.map((t, i) => doc.heightOfString(t, { width: widths[i] - 6 }))) + 6;
      if (doc.y + h > doc.page.height - doc.page.margins.bottom - 20) {
        doc.addPage();
        drawHeader();
        doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(fontSize);
      }
      const y = doc.y;
      if (fill) doc.rect(left, y, width, h).fill(fill).fillColor("black");
      let x = left;
      cells.forEach((t, i) => {
        const align = r.columns[i].type === "money" || r.columns[i].type === "int" ? "right" : "left";
        doc.text(t, x + 3, y + 3, { width: widths[i] - 6, align });
        x += widths[i];
      });
      doc.moveTo(left, y + h).lineTo(left + width, y + h).strokeColor("#E2E8F0").lineWidth(0.5).stroke();
      doc.x = left;
      doc.y = y + h;
    };
    const drawHeader = () => drawRow(r.columns.map((c) => (c.type === "money" ? `${c.label} (Rs)` : c.label)), true, "#E2E8F0");

    drawHeader();
    if (r.rows.length === 0) {
      doc.moveDown().font("Helvetica-Oblique").fontSize(10).text("No records for this period.", left);
    }
    for (const row of r.rows) drawRow(r.columns.map((c) => cellText(c, row[c.key])));
    if (r.totals) drawRow(r.columns.map((c) => cellText(c, r.totals![c.key] ?? null)), true, "#F1F5F9");

    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      doc.font("Helvetica").fontSize(8).fillColor("#64748B");
      doc.text(`Page ${i + 1} of ${range.count}`, left, doc.page.height - doc.page.margins.bottom - 4, { width, align: "right", lineBreak: false });
    }
    doc.end();
  });
}
