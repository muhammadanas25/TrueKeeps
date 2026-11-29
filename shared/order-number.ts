/**
 * Order numbers: the date in Pakistan, then that day's count (docs/adr/029).
 *
 *   TK-301126-100   = the first order on 30 November 2026
 *   TK-301126-101   = the second order that day
 *
 * What / why (owner, 2026-11-30): staff read the number out on WhatsApp and
 * want to see at a glance when an order came in and roughly how many came
 * that day. The count starts at 100 each day, so a customer who gets "100"
 * can't tell it is our first order of the day (and the format always has
 * three digits until a day passes 899 orders, after which it simply grows).
 *
 * Approach:
 *  - the date is Pakistan time (UTC+5, no daylight saving), not the server's
 *    UTC clock, so an order at 2 am on 1 December is dated 1 December
 *  - dashes, never slashes: the number appears in links, in the print ZIP's
 *    file name and in bank-transfer references, where "/" breaks things
 *  - the count comes from one database row per day, bumped atomically
 *    (storage.nextOrderSerial), so two checkouts in the same second never
 *    get the same number. A checkout that is never paid still uses its
 *    number, so the paid orders of a day can have gaps (100, 101, 103)
 *  - orders placed before this change keep their old random numbers
 *    (TK-7F3K9Q); both shapes stay valid everywhere
 */

/** The first number each day. */
export const ORDER_SERIAL_START = 100;

/** Pakistan Standard Time is UTC+5 all year. */
const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;

/**
 * The day an order belongs to, in Pakistan time.
 * `key` (2026-11-30) is the counter's row; `label` (301126) goes in the number.
 */
export function orderDay(now: Date = new Date()): { key: string; label: string } {
  const pk = new Date(now.getTime() + PKT_OFFSET_MS);
  const y = pk.getUTCFullYear();
  const m = String(pk.getUTCMonth() + 1).padStart(2, "0");
  const d = String(pk.getUTCDate()).padStart(2, "0");
  return { key: `${y}-${m}-${d}`, label: `${d}${m}${String(y).slice(-2)}` };
}

/** "TK-301126-100" from the day's label and its serial. */
export function formatOrderNumber(label: string, serial: number): string {
  return `TK-${label}-${serial}`;
}

/** Matches both the dated numbers and the older random ones (TK-7F3K9Q). */
export const ORDER_NUMBER_RE = /TK-(?:\d{6}-\d{3,}|[A-Z0-9]{4,})/;

/**
 * The name a print file downloads as (owner, 2026-11-30: "customer_name_orderid.zip"):
 *
 *   Ayesha_Khan_TK-301126-100.zip            the sheet JPEGs, version 1
 *   Ayesha_Khan_TK-301126-100_v2.zip         a rebuild
 *   Ayesha_Khan_TK-301126-100_interior.pdf   the PDFs say which one they are
 *
 * The name is cut down to plain letters and digits (accents dropped, other
 * scripts removed) because the printer's computer and the R2 download header
 * both want a plain ASCII file name; with nothing left it says "customer".
 */
export function printFileName(o: { customer: string | null | undefined; orderNumber: string; kind: string; version: number; ext: string }): string {
  const name =
    (o.customer ?? "")
      .normalize("NFKD")
      .replace(/[^A-Za-z0-9 ]+/g, "")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .join("_")
      .slice(0, 40)
      .replace(/_+$/, "") || "customer";
  const parts = [name, o.orderNumber.replace(/[^A-Za-z0-9-]/g, "")];
  if (o.kind !== "jpegs") parts.push(o.kind);
  if (o.version > 1) parts.push(`v${o.version}`);
  return `${parts.join("_")}${o.ext}`;
}
