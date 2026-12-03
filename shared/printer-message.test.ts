/**
 * Checks the printer's WhatsApp message (shared/printer-message.ts, docs/adr/032)
 * for one Matte and one Glossy order, as the owner's spec's test list asks.
 * Run: npx tsx shared/printer-message.test.ts
 */

import assert from "node:assert/strict";
import { PRINTER_WHATSAPP, printerMessage, printerPaper, printerWhatsAppUrl } from "./printer-message";

const matte = printerMessage({ customer: "Ayesha  Khan ", orderNumber: "TK-021226-104", placedAt: "2026-12-02T09:00:00Z", finish: "matte" });
assert.equal(
  matte,
  ["Customer Name: Ayesha Khan", "File Name: Ayesha Khan - 02 DEC 2026 - TK-021226-104", "Paper category: Luster Matte", "Order ID: TK-021226-104", "Cover: White"].join("\n"),
);
const glossy = printerMessage({ customer: "Ali & Sara", orderNumber: "TK-031226-100", placedAt: "2026-12-03T05:00:00Z", finish: "glossy" });
assert.equal(glossy.split("\n").length, 5, "exactly five lines");
assert.equal(glossy.split("\n")[2], "Paper category: Hot Glossy");
assert.equal(glossy.split("\n")[0], "Customer Name: Ali & Sara", "the name as the customer wrote it");
assert.equal(glossy.split("\n")[1], "File Name: Ali Sara - 03 DEC 2026 - TK-031226-100", "the ZIP's name, which never has & or #");
assert.equal(printerPaper(undefined), "Luster Matte");
assert.equal(printerPaper("satin"), "Luster Matte");
assert.equal(PRINTER_WHATSAPP, "923452787714");

const url = printerWhatsAppUrl(matte);
assert.ok(url.startsWith("https://wa.me/923452787714?text="));
assert.equal(decodeURIComponent(url.split("?text=")[1]!), matte, "line breaks kept");
assert.ok(url.includes("%0A"));

console.log("printer message: all checks passed");
