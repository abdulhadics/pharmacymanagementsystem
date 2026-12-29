/**
 * Date helpers. The shop works in one time zone (Asia/Karachi by default), and "today",
 * expiry checks and daily reports must use that zone even if the server's clock is UTC.
 * Expiry dates are calendar dates (no time), handled as "YYYY-MM-DD" strings.
 */

export const APP_TIMEZONE = process.env.APP_TIMEZONE || "Asia/Karachi";

/** "YYYY-MM-DD" for a moment in the shop's time zone. */
export function toDateKey(date: Date, timeZone = APP_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function todayKey(now = new Date()): string {
  return toDateKey(now);
}

/** A "YYYY-MM-DD" string as a UTC-midnight Date, the way Postgres DATE columns come back. */
export function dateKeyToDate(key: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) throw new Error(`Bad date "${key}"`);
  return new Date(`${key}T00:00:00.000Z`);
}

/** A DATE column value (UTC midnight) back to "YYYY-MM-DD". */
export function dateToKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(key: string, days: number): string {
  const d = dateKeyToDate(key);
  d.setUTCDate(d.getUTCDate() + days);
  return dateToKey(d);
}

/**
 * Medicine packs print expiry as month/year ("08/2027"). Such a medicine can be used until
 * the END of that month, so "2027-08" becomes 2027-08-31.
 */
export function parseExpiry(input: string): string {
  const s = input.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return s;
  m = s.match(/^(\d{1,2})[/-](\d{4})$/) ?? null; // 08/2027
  let year: number, month: number;
  if (m) {
    month = Number(m[1]);
    year = Number(m[2]);
  } else {
    m = s.match(/^(\d{4})[/-](\d{1,2})$/); // 2027-08
    if (!m) {
      const short = s.match(/^(\d{1,2})[/-](\d{2})$/); // 08/27
      if (!short) throw new Error(`"${input}" is not a valid expiry (use MM/YYYY or YYYY-MM-DD)`);
      month = Number(short[1]);
      year = 2000 + Number(short[2]);
    } else {
      year = Number(m[1]);
      month = Number(m[2]);
    }
  }
  if (month < 1 || month > 12) throw new Error(`"${input}" has an invalid month`);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
}

/** A batch is expired once the shop's date is AFTER its expiry date (FR-INV-07). */
export function isExpired(expiryKey: string, today: string): boolean {
  return expiryKey < today;
}

/** Near-expiry: not yet expired, but expires within `windowDays` (FR-INV-06). */
export function isNearExpiry(expiryKey: string, today: string, windowDays: number): boolean {
  return !isExpired(expiryKey, today) && expiryKey <= addDays(today, windowDays);
}

/** Start and end (exclusive) of a shop-local day range as UTC instants, for timestamp queries. */
export function dayRangeToInstants(fromKey: string, toKey: string): { gte: Date; lt: Date } {
  return { gte: localMidnight(fromKey), lt: localMidnight(addDays(toKey, 1)) };
}

/** The UTC instant at which the given shop-local date begins. */
export function localMidnight(key: string, timeZone = APP_TIMEZONE): Date {
  // Find the zone's offset at that date by formatting a guess and correcting.
  const guess = new Date(`${key}T00:00:00.000Z`);
  const offsetMinutes = zoneOffsetMinutes(guess, timeZone);
  return new Date(guess.getTime() - offsetMinutes * 60_000);
}

function zoneOffsetMinutes(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUTC = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUTC - date.getTime()) / 60_000);
}

export function formatDateTime(date: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: APP_TIMEZONE,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

export function formatDateKey(key: string): string {
  const d = dateKeyToDate(key);
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" }).format(d);
}

/** "2027-08-31" -> "08/2027", the way it is printed on packs. */
export function formatExpiry(key: string): string {
  return `${key.slice(5, 7)}/${key.slice(0, 4)}`;
}
