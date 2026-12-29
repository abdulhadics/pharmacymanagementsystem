import { formatAmount } from "@/lib/domain/money";
import { formatDateTime } from "@/lib/domain/dates";
import type { StatementRow, LedgerEntryLike } from "@/lib/domain/ledger";

type Entry = LedgerEntryLike & { note: string };

const LABELS: Record<string, string> = {
  OPENING_BALANCE: "Opening balance",
  CREDIT_SALE: "Credit sale",
  SALE_RETURN: "Return",
  PAYMENT: "Payment",
  REVERSAL: "Reversal",
  PURCHASE: "Purchase",
  PURCHASE_RETURN: "Purchase return",
};

/** Running-balance statement used for both customers (FR-CUS-04) and suppliers (FR-PUR-05). */
export default function Statement<T extends Entry>({ rows, debitLabel, creditLabel, action }: { rows: StatementRow<T>[]; debitLabel: string; creditLabel: string; action?: (row: StatementRow<T>) => React.ReactNode }) {
  return (
    <table className="table">
      <thead><tr><th>Date</th><th>Type</th><th>Details</th><th className="num">{debitLabel}</th><th className="num">{creditLabel}</th><th className="num">Balance</th>{action && <th></th>}</tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.entry.id} className={r.reversed ? "text-slate-400 line-through" : ""}>
            <td className="text-xs">{formatDateTime(r.entry.createdAt)}</td>
            <td>{LABELS[r.entry.type] ?? r.entry.type}</td>
            <td className="text-xs">{r.entry.note}</td>
            <td className="num">{r.debitPaisa ? formatAmount(r.debitPaisa) : ""}</td>
            <td className="num">{r.creditPaisa ? formatAmount(r.creditPaisa) : ""}</td>
            <td className="num font-medium">{formatAmount(r.balancePaisa)}</td>
            {action && <td>{action(r)}</td>}
          </tr>
        ))}
        {rows.length === 0 && <tr><td colSpan={7} className="py-4 text-center text-slate-500">No entries.</td></tr>}
      </tbody>
    </table>
  );
}
