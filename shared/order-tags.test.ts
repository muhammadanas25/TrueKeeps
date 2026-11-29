/**
 * Checks the staff tag rules (shared/order-tags.ts). Run: npx tsx shared/order-tags.test.ts
 */
import assert from "node:assert/strict";
import { applyTagChange, bulkTagsSchema, cleanTags, normalizeTag } from "./order-tags";

assert.equal(normalizeTag("  Call   FIRST "), "call first");
assert.equal(normalizeTag("Rush!!"), "rush");
assert.equal(normalizeTag("فوری"), "فوری", "Urdu letters are kept");
assert.equal(normalizeTag("<b>"), "b");
assert.equal(normalizeTag("!!!"), null);
assert.equal(normalizeTag("x".repeat(40))!.length, 24);
assert.deepEqual(cleanTags(["Rush", "rush ", "VIP", ""]), ["rush", "vip"]);
assert.equal(cleanTags(Array.from({ length: 15 }, (_, i) => `t${i}`)).length, 10);
assert.deepEqual(applyTagChange(["rush", "vip"], ["Reprint"], ["RUSH"]), ["vip", "reprint"]);
assert.deepEqual(applyTagChange(["rush"], ["rush"]), ["rush"], "adding a tag twice keeps one");
assert.ok(!bulkTagsSchema.safeParse({ ids: ["a"] }).success, "a bulk change must add or remove something");
console.log("order-tags: all checks passed");
