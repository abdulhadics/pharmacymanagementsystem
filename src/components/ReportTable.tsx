import { formatAmount } from "@/lib/domain/money";
import { formatDateKey } from "@/lib/domain/dates";
import type { Column, Row } from "@/server/services/reports";

function cell(c: Column, v: Row[string]) {
  if (v == null || v === "") return "";
  if (c.type === "money") return formatAmount(Number(v));
  if (c.type === "int") return Number(v).toLocaleString("en-PK");
  if (c.type === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return formatDateKey(v);
  return String(v);
}

export default function ReportTable({ columns, rows, totals }: { columns: Column[]; rows: Row[]; totals?: Row }) {
  return (
    <div className="overflow-x-auto">
      <table className="table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} className={c.type === "money" || c.type === "int" ? "num" : ""}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="py-6 text-center text-slate-500">No records.</td>
            </tr>
          )}
          {rows.map((r, i) => (
            <tr key={i}>
              {columns.map((c) => (
                <td key={c.key} className={c.type === "money" || c.type === "int" ? "num" : ""}>
                  {cell(c, r[c.key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {totals && rows.length > 0 && (
          <tfoot>
            <tr className="font-semibold">
              {columns.map((c) => (
                <td key={c.key} className={`border-t-2 border-slate-300 px-2 py-1.5 ${c.type === "money" || c.type === "int" ? "num" : ""}`}>
                  {cell(c, totals[c.key] ?? null)}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
