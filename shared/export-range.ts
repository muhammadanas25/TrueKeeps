/**
 * The date range for the orders CSV (Admin › Orders › Export CSV; owner,
 * 2026-12-10: "keep option to select custom dates then print order csv").
 *
 * What: two calendar days, "From" and "To", both included, read as
 * Pakistan dates (UTC+5, no daylight saving), the same clock the order
 * numbers use. So From 1 Dec to 10 Dec covers 1 Dec 00:00 PKT up to (not
 * including) 11 Dec 00:00 PKT.
 *
 * Why shared: the order page's date pickers check the range before the
 * download starts, and the server checks it again; both read the same rule.
 */

const DAY = 86_400_000;
const PKT_OFFSET_MS = 5 * 3_600_000;

/** At most this many days in one file: two years. */
export const MAX_EXPORT_DAYS = 731;

/** The default range on the export menu: the last 90 days, today included. */
export const DEFAULT_EXPORT_DAYS = 90;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "2026-12-10" → that day's midnight in Pakistan, as a UTC instant; null when not a real date. */
export function pktDayStart(day: string): Date | null {
  const m = DATE_RE.exec(day);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const utc = Date.UTC(y, mo - 1, d);
  const back = new Date(utc);
  // rejects 2026-02-30 and the like, which Date.UTC would roll over
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return new Date(utc - PKT_OFFSET_MS);
}

/** Today's date in Pakistan, "YYYY-MM-DD", `daysBack` days earlier when given. */
export function pktDay(now: Date = new Date(), daysBack = 0): string {
  return new Date(now.getTime() + PKT_OFFSET_MS - daysBack * DAY).toISOString().slice(0, 10);
}

export type ExportRange = { ok: true; from: Date; to: Date; days: number } | { ok: false; error: string };

/**
 * Check a From/To pair. `to` in the result is exclusive (the midnight after
 * the To day), ready for `created_at >= from AND created_at < to`.
 */
export function exportRange(fromDay: string, toDay: string): ExportRange {
  const from = pktDayStart(fromDay);
  const toStart = pktDayStart(toDay);
  if (!from || !toStart) return { ok: false, error: "Pick both dates" };
  if (toStart < from) return { ok: false, error: "The To date is before the From date" };
  const days = Math.round((toStart.getTime() - from.getTime()) / DAY) + 1;
  if (days > MAX_EXPORT_DAYS) return { ok: false, error: "Pick at most two years at a time" };
  return { ok: true, from, to: new Date(toStart.getTime() + DAY), days };
}
