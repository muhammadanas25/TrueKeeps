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

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** "03 DEC 2026": the day an order was placed, in Pakistan time, as the printer's file names write it. */
export function printDate(placedAt: Date | string): string {
  const pk = new Date(new Date(placedAt).getTime() + PKT_OFFSET_MS);
  return `${String(pk.getUTCDate()).padStart(2, "0")} ${MONTHS[pk.getUTCMonth()]} ${pk.getUTCFullYear()}`;
}

/** The customer's name as file names carry it: plain letters, digits, spaces, ' . and -, at most 40 characters. */
function fileSafeName(customer: string | null | undefined): string {
  return (
    (customer ?? "")
      .normalize("NFKD")
      .replace(/[^A-Za-z0-9 '.-]+/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 40)
      .trim() || "Customer"
  );
}

/**
 * The print ZIP's name without ".zip", which the printer message also quotes
 * as its "File Name" (owner's print file spec, 2026-12-02, docs/adr/032):
 *
 *   Ayesha Khan - 30 NOV 2026 - TK-301126-100
 *
 * The customer's name, the day the order was placed (Pakistan time, month in
 * capitals) and the full order number, with one space either side of each
 * dash. The name is cut down to plain letters and digits (accents dropped,
 * other scripts removed, never # or &), because the printer's computer wants
 * a plain file name; with nothing left it says "Customer".
 */
export function printFileBase(o: { customer: string | null | undefined; orderNumber: string; placedAt: Date | string }): string {
  return `${fileSafeName(o.customer)} - ${printDate(o.placedAt)} - ${o.orderNumber.replace(/[^A-Za-z0-9-]/g, "")}`;
}

/**
 * The name a print file downloads as. The ZIP for the printer is exactly
 * printFileBase + ".zip", whatever its version (the printer only ever gets
 * the latest). The PDFs, kept for the team, say which one they are and which
 * rebuild: "Ayesha Khan - 30 NOV 2026 - TK-301126-100 - interior v2.pdf".
 */
export function printFileName(o: { customer: string | null | undefined; orderNumber: string; placedAt: Date | string; kind: string; version: number; ext: string }): string {
  const base = printFileBase(o);
  if (o.kind === "jpegs") return `${base}${o.ext}`;
  return `${base} - ${o.kind}${o.version > 1 ? ` v${o.version}` : ""}${o.ext}`;
}
