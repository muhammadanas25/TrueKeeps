/**
 * Checks the dated order numbers and print file names (shared/order-number.ts,
 * docs/adr/029). Run: npx tsx shared/order-number.test.ts
 */

import assert from "node:assert/strict";
import { formatOrderNumber, ORDER_NUMBER_RE, orderDay, printDate, printFileBase, printFileName } from "./order-number";

// Pakistan date, not UTC: 21:30 UTC on 30 Nov is 02:30 on 1 Dec in Karachi
assert.deepEqual(orderDay(new Date("2026-11-30T21:30:00Z")), { key: "2026-12-01", label: "011226" });
assert.deepEqual(orderDay(new Date("2026-11-30T18:59:59Z")), { key: "2026-11-30", label: "301126" });
assert.deepEqual(orderDay(new Date("2026-11-30T19:00:00Z")), { key: "2026-12-01", label: "011226" });
// new year in Karachi five hours before Greenwich
assert.deepEqual(orderDay(new Date("2026-12-31T19:00:00Z")), { key: "2027-01-01", label: "010127" });

assert.equal(formatOrderNumber("301126", 100), "TK-301126-100");
assert.equal(formatOrderNumber("301126", 1000), "TK-301126-1000");
for (const n of ["TK-301126-100", "TK-301126-1000", "TK-7F3K9Q"]) assert.ok(new RegExp(`^${ORDER_NUMBER_RE.source}$`).test(n), n);
assert.equal("/orders/TK-301126-100/x".match(ORDER_NUMBER_RE)?.[0], "TK-301126-100");

// print file names (owner's print file spec, 2026-12-02, docs/adr/032)
const placed = "2026-11-30T10:00:00Z";
const f = (customer: string | null, kind = "jpegs", version = 1, ext = ".zip", placedAt: string = placed) =>
  printFileName({ customer, orderNumber: "TK-301126-100", placedAt, kind, version, ext });
assert.equal(f("Ayesha Khan"), "Ayesha Khan - 30 NOV 2026 - TK-301126-100.zip");
assert.equal(f("  Ayesha   Khan "), "Ayesha Khan - 30 NOV 2026 - TK-301126-100.zip");
assert.equal(f("Zoë O'Brien-Malik"), "Zoe O'Brien-Malik - 30 NOV 2026 - TK-301126-100.zip");
assert.equal(f("Ali & Sara #1"), "Ali Sara 1 - 30 NOV 2026 - TK-301126-100.zip", "never # or &");
assert.equal(f("عائشہ"), "Customer - 30 NOV 2026 - TK-301126-100.zip");
assert.equal(f(null), "Customer - 30 NOV 2026 - TK-301126-100.zip");
assert.equal(f("Ayesha Khan", "jpegs", 2), "Ayesha Khan - 30 NOV 2026 - TK-301126-100.zip", "the printer's ZIP has no version");
assert.equal(f("Ayesha Khan", "interior", 1, ".pdf"), "Ayesha Khan - 30 NOV 2026 - TK-301126-100 - interior.pdf");
assert.equal(f("Ayesha Khan", "cover", 3, ".pdf"), "Ayesha Khan - 30 NOV 2026 - TK-301126-100 - cover v3.pdf");
// the date is the day it was placed in Pakistan, two-digit day, month in capitals
assert.equal(printDate("2026-12-02T20:30:00Z"), "03 DEC 2026");
assert.equal(printDate(new Date("2027-01-05T03:00:00Z")), "05 JAN 2027");
assert.equal(printFileBase({ customer: "Ayesha Khan", orderNumber: "TK-021226-104", placedAt: "2026-12-02T09:00:00Z" }), "Ayesha Khan - 02 DEC 2026 - TK-021226-104");
assert.ok(f("A".repeat(80)).length < 75);
assert.doesNotMatch(f("Ali & Sara #1"), /[#&]/);

console.log("order-number: all checks passed");
