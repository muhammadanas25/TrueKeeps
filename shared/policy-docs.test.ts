/**
 * Checks for Aamir's policy documents (shared/policy-docs.ts, ADR 028).
 *
 *   - each of the three parses into the designed parts: headline with its
 *     brush phrase, lead, key points (6 for privacy, 4 for the others),
 *     sections, and a closing "Contact us"
 *   - no words are lost: every letter and digit in the Markdown reaches the
 *     page, apart from the handoff's own labels ("Last updated", "Page
 *     headline", "brush-stroke phrase", "At a glance (top band)")
 *   - tables keep their shape, and the inline runs split as expected
 *
 * Run:
 *   npx tsx shared/policy-docs.test.ts
 */

import assert from "node:assert/strict";
import { CANCELLATION_DOC, CANCELLATION_MD, inlineRuns, plainText, POLICY_FILLS, PRIVACY_DOC, PRIVACY_MD, REFUND_DOC, REFUND_MD, type DocBlock, type PolicyDoc } from "./policy-docs";

const alnum = (s: string) => s.replace(/[^A-Za-z0-9]/g, "");

/** Every word the page will show (inline Markdown kept raw, so link targets count too). */
function pageText(d: PolicyDoc): string {
  const blocks = (bs: DocBlock[]) =>
    bs.map((b) => (b.kind === "p" ? b.text : b.kind === "list" ? b.items.join(" ") : [...b.head, ...b.rows.flat()].join(" "))).join(" ");
  return [
    d.title,
    d.updated,
    d.headline.before + d.headline.brush + d.headline.after,
    d.lead,
    ...d.points.map((p) => p.title + " " + p.text),
    ...d.sections.map((s) => s.h + " " + blocks(s.blocks)),
    d.contact.h,
    blocks(d.contact.blocks),
  ].join(" ");
}

for (const [md, doc, points] of [
  [PRIVACY_MD, PRIVACY_DOC, 6],
  [CANCELLATION_MD, CANCELLATION_DOC, 4],
  [REFUND_MD, REFUND_DOC, 4],
] as const) {
  assert.equal(doc.points.length, points, doc.title);
  assert.equal(doc.contact.h, "Contact us");
  assert.equal(doc.updated, "29 November 2026");
  assert.ok(md.includes(doc.headline.before + doc.headline.brush + doc.headline.after), doc.title);
  // the handoff's own labels are the only words that don't reach the page
  const labels = "Last updated" + "Page headline" + "brush-stroke phrase" + doc.headline.brush + "At a glance (top band)";
  // confirmed placeholders are swapped in (POLICY_FILLS), so compare with the filled text
  const filled = Object.entries(POLICY_FILLS).reduce((t, [k, v]) => t.split(k).join(v), md as string);
  assert.equal(alnum(pageText(doc)).length, alnum(filled).length - alnum(labels).length, `${doc.title}: words lost or added`);
  for (const s of doc.sections) for (const b of s.blocks) if (b.kind === "table") b.rows.forEach((r) => assert.equal(r.length, b.head.length, s.h));
}

assert.equal(PRIVACY_DOC.headline.brush, "private");
assert.equal(CANCELLATION_DOC.headline.brush, "Tell us");
assert.equal(REFUND_DOC.headline.brush, "We reprint it");
assert.deepEqual(
  PRIVACY_DOC.sections.map((s) => s.h),
  ["Who we are", "What information we collect", "How we protect your photos", "How long we keep things", "Who we share with", "Messages we send", "Cookies and tracking", "Your choices and rights", "Changes to this policy"],
);

assert.deepEqual(inlineRuns("see our [Refund and Reprint Policy](/policies/refund-and-reprint))."), [
  { t: "text", v: "see our " },
  { t: "a", v: "Refund and Reprint Policy", href: "/policies/refund-and-reprint" },
  { t: "text", v: ")." },
]);
assert.equal(plainText("**Never sold** We never sell"), "Never sold We never sell");

console.log("policy-docs: ok");
