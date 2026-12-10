/**
 * Checks the printer's WhatsApp message (shared/printer-message.ts, docs/adr/032)
 * for one Matte and one Glossy order, as the owner's spec's test list asks.
 * Run: npx tsx shared/printer-message.test.ts
 */

import assert from "node:assert/strict";
import { DEFAULT_PRINTER_TEMPLATE, PRINTER_WHATSAPP, printerMessage, printerPaper, printerTemplateFrom, printerWhatsAppUrl } from "./printer-message";

const matte = printerMessage({ customer: "Ayesha  Khan ", orderNumber: "TK-021226-104", placedAt: "2026-12-02T09:00:00Z", finish: "matte", pageCount: 15, qty: 2 });
assert.equal(
  matte,
  [
    "Customer Name: Ayesha Khan",
    "File Name: Ayesha Khan - 02 DEC 2026 - TK-021226-104",
    "Paper category: Luster Matte",
    "Order ID: TK-021226-104",
    "Sheets: 8",
    "Copies: 2",
    "Cover: White",
  ].join("\n"),
);
const glossy = printerMessage({ customer: "Ali & Sara", orderNumber: "TK-031226-100", placedAt: "2026-12-03T05:00:00Z", finish: "glossy", pageCount: 10 });
assert.equal(glossy.split("\n").length, 7, "the default's seven lines");
assert.equal(glossy.split("\n")[4], "Sheets: 5");
assert.equal(glossy.split("\n")[2], "Paper category: Hot Glossy");
assert.equal(glossy.split("\n")[0], "Customer Name: Ali & Sara", "the name as the customer wrote it");
assert.equal(glossy.split("\n")[1], "File Name: Ali Sara - 03 DEC 2026 - TK-031226-100", "the ZIP's name, which never has & or #");
assert.equal(printerPaper(undefined), "Luster Matte");
assert.equal(printerPaper("satin"), "Luster Matte");
assert.equal(PRINTER_WHATSAPP, "923452787714");

// the owner's own template: every bracket filled, other text kept as typed
const own = printerMessage(
  { customer: "Sara", orderNumber: "TK-101226-100", placedAt: "2026-12-10T05:00:00Z", finish: "glossy", pageCount: 26, qty: 1, binding: "hardcover" },
  "[Customer Name] | [Paper] | [Sheets] sheets ([Pages] pages) | [Binding] | [Order date] | [Unknown]",
);
assert.equal(own, "Sara | Hot Glossy | 13 sheets (26 pages) | Hardcover | 10 DEC 2026 | [Unknown]");
assert.ok(printerMessage({ customer: "A", orderNumber: "TK-1", placedAt: "2026-12-10", finish: "matte" }).includes("Sheets: [Sheets]"), "no page count: left as a bracket, never a wrong number");
assert.equal(printerTemplateFrom(null), DEFAULT_PRINTER_TEMPLATE);
assert.equal(printerTemplateFrom("  "), DEFAULT_PRINTER_TEMPLATE);
assert.equal(printerTemplateFrom("Hi [Order ID]"), "Hi [Order ID]");

const url = printerWhatsAppUrl(matte);
assert.ok(url.startsWith("https://wa.me/923452787714?text="));
assert.equal(decodeURIComponent(url.split("?text=")[1]!), matte, "line breaks kept");
assert.ok(url.includes("%0A"));

console.log("printer message: all checks passed");
