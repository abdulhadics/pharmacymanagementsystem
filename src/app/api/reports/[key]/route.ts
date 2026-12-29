import { NextResponse } from "next/server";
import { prisma } from "@/server/db";
import { requireActor } from "@/server/session";
import { REPORTS } from "@/server/services/reports";
import { readReportParams } from "@/server/report-params";
import { reportToCsv, reportToPdf, reportToXlsx } from "@/server/export";
import { getSettings, audit } from "@/server/services/common";
import { can } from "@/lib/permissions";
import { messageOf } from "@/server/errors";

export const dynamic = "force-dynamic";

/** Download any report as PDF, Excel or CSV (FR-REP-07). */
export async function GET(req: Request, ctx: { params: Promise<{ key: string }> }) {
  try {
    const { key } = await ctx.params;
    const def = REPORTS.find((r) => r.key === key);
    if (!def) return NextResponse.json({ error: "Unknown report" }, { status: 404 });
    const user = await requireActor();
    if (!can(user.role, def.permission)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
    const url = new URL(req.url);
    const p = readReportParams((k) => url.searchParams.get(k));
    const format = url.searchParams.get("format") ?? "xlsx";
    const result = await def.run(prisma, p);
    const settings = await getSettings(prisma);
    const base = `${def.key}_${p.from}${p.to !== p.from ? `_to_${p.to}` : ""}`;
    await audit(prisma, user, "REPORT_EXPORTED", "Report", def.key, { format, from: p.from, to: p.to });
    if (format === "pdf") {
      const buf = await reportToPdf(result, settings.pharmacyName);
      return new Response(new Uint8Array(buf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${base}.pdf"` } });
    }
    if (format === "csv") {
      return new Response(reportToCsv(result), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${base}.csv"` } });
    }
    const buf = await reportToXlsx(result, settings.pharmacyName);
    return new Response(new Uint8Array(buf), {
      headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${base}.xlsx"` },
    });
  } catch (e) {
    return NextResponse.json({ error: messageOf(e) }, { status: 500 });
  }
}
