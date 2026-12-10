/**
 * Checks the orders CSV date range (shared/export-range.ts).
 * Run: npx tsx shared/export-range.test.ts
 */

import assert from "node:assert/strict";
import { exportRange, MAX_EXPORT_DAYS, pktDay, pktDayStart } from "./export-range";

// a Pakistan day starts at 19:00 UTC the evening before
assert.equal(pktDayStart("2026-12-10")?.toISOString(), "2026-12-09T19:00:00.000Z");
assert.equal(pktDayStart("2026-02-30"), null, "no rolled-over dates");
assert.equal(pktDayStart("10-12-2026"), null);
assert.equal(pktDayStart(""), null);

// both days included: 1 to 10 December is ten days, ending at 11 Dec 00:00 PKT
const r = exportRange("2026-12-01", "2026-12-10");
assert.ok(r.ok);
if (r.ok) {
  assert.equal(r.days, 10);
  assert.equal(r.from.toISOString(), "2026-11-30T19:00:00.000Z");
  assert.equal(r.to.toISOString(), "2026-12-10T19:00:00.000Z");
}
const one = exportRange("2026-12-10", "2026-12-10");
assert.ok(one.ok && one.days === 1, "a single day");

assert.deepEqual(exportRange("2026-12-10", "2026-12-01"), { ok: false, error: "The To date is before the From date" });
assert.equal(exportRange("2026-12-01", "").ok, false);
assert.equal(exportRange("2024-01-01", "2026-12-10").ok, false, `more than ${MAX_EXPORT_DAYS} days`);

// 1 am in Pakistan on 11 Dec is still 10 Dec in UTC: the date must be Pakistan's
assert.equal(pktDay(new Date("2026-12-10T20:00:00Z")), "2026-12-11");
assert.equal(pktDay(new Date("2026-12-10T20:00:00Z"), 89), "2026-09-13");

console.log("export-range: all checks passed");
