/**
 * Checks the dated order numbers and print file names (shared/order-number.ts,
 * docs/adr/029). Run: npx tsx shared/order-number.test.ts
 */

import assert from "node:assert/strict";
import { formatOrderNumber, ORDER_NUMBER_RE, orderDay, printFileName } from "./order-number";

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

const f = (customer: string | null, kind = "jpegs", version = 1, ext = ".zip") => printFileName({ customer, orderNumber: "TK-301126-100", kind, version, ext });
assert.equal(f("Ayesha Khan"), "Ayesha_Khan_TK-301126-100.zip");
assert.equal(f("  Ayesha   Khan "), "Ayesha_Khan_TK-301126-100.zip");
assert.equal(f("Zoë O'Brien-Malik"), "Zoe_OBrienMalik_TK-301126-100.zip");
assert.equal(f("عائشہ"), "customer_TK-301126-100.zip");
assert.equal(f(null), "customer_TK-301126-100.zip");
assert.equal(f("Ayesha Khan", "jpegs", 2), "Ayesha_Khan_TK-301126-100_v2.zip");
assert.equal(f("Ayesha Khan", "interior", 1, ".pdf"), "Ayesha_Khan_TK-301126-100_interior.pdf");
assert.ok(f("A".repeat(80)).length < 60);
assert.match(f("Ayesha Khan"), /^[\w.-]+$/, "survives the R2 header's own clean-up unchanged");

console.log("order-number: all checks passed");
