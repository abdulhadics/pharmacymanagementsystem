import { addDays, todayKey } from "@/lib/domain/dates";
import type { ReportParams } from "./services/reports";

const isDate = (s?: string | null) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Reads report filters from the URL with safe defaults (today). */
export function readReportParams(get: (k: string) => string | null | undefined): ReportParams {
  const today = todayKey();
  const preset = get("preset");
  let from = isDate(get("from")) ? get("from")! : today;
  let to = isDate(get("to")) ? get("to")! : from;
  if (preset === "7d") [from, to] = [addDays(today, -6), today];
  if (preset === "30d") [from, to] = [addDays(today, -29), today];
  if (preset === "month") [from, to] = [today.slice(0, 8) + "01", today];
  if (to < from) [from, to] = [to, from];
  const counterId = Number(get("counterId")) || undefined;
  const userId = Number(get("userId")) || undefined;
  return { from, to, counterId, userId };
}
