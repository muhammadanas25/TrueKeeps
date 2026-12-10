/**
 * The WhatsApp message that goes to the printer with an order's ZIP (owner's
 * "Print File & Send to Printer" spec, 2026-12-02, docs/adr/032).
 *
 * What: the owner's template with [Brackets] filled in from the order. The
 * default (2026-12-10: the spec's five lines plus sheets and copies, because
 * the printer needs the count to check the ZIP is complete):
 *
 *   Customer Name: Ayesha Khan
 *   File Name: Ayesha Khan - 02 DEC 2026 - TK-021226-104
 *   Paper category: Luster Matte
 *   Order ID: TK-021226-104
 *   Sheets: 8
 *   Copies: 1
 *   Cover: White
 *
 * The owner edits it in Admin › Notifications › Customer messages ›
 * "Message to printer" (app_settings "printer_message"); the order page
 * fills it in.
 *
 * "File Name" is the ZIP's name without ".zip" (order-number.ts
 * printFileBase), so the printer can match the message to the file. The paper
 * goes by the printer's own names: our Matte is their "Luster Matte" and our
 * Glossy their "Hot Glossy". The website keeps saying Matte and Glossy.
 *
 * Where it goes: the printer's WhatsApp number, given in the spec, through
 * wa.me with the text filled in (line breaks kept). Admin › Order shows it
 * as "Send message", after "Send ZIP".
 */

import { DEFAULT_FINISH, FINISH_IDS, type FinishId } from "./pricing";
import { z } from "zod";
import { printDate, printFileBase } from "./order-number";

/** The printer's WhatsApp number, international form without "+" (wa.me wants it so): +92 345 2787714. */
export const PRINTER_WHATSAPP = "923452787714";

/** The same number as people read it. */
export const PRINTER_WHATSAPP_DISPLAY = "+92 345 2787714";

/** Our paper finish in the printer's words. */
export const PRINTER_PAPER: Record<FinishId, string> = { matte: "Luster Matte", glossy: "Hot Glossy" };

/** The printer's name for a stored finish; anything unknown reads as the default, Matte. */
export const printerPaper = (finish: string | null | undefined): string =>
  PRINTER_PAPER[FINISH_IDS.includes(finish as FinishId) ? (finish as FinishId) : DEFAULT_FINISH];

/** The setting the owner's printer template is stored under. */
export const PRINTER_TEMPLATE_SETTING = "printer_message";

/** The default template (owner's spec, 2026-12-02, plus sheets and copies, 2026-12-10). */
export const DEFAULT_PRINTER_TEMPLATE = [
  "Customer Name: [Customer Name]",
  "File Name: [File Name]",
  "Paper category: [Paper]",
  "Order ID: [Order ID]",
  "Sheets: [Sheets]",
  "Copies: [Copies]",
  "Cover: White",
].join("\n");

/** What the editor's "Insert" buttons offer, in this order. */
export const PRINTER_PLACEHOLDERS = ["[Customer Name]", "[File Name]", "[Paper]", "[Order ID]", "[Sheets]", "[Pages]", "[Copies]", "[Binding]", "[Order date]"] as const;

export const printerTemplateSchema = z.object({ template: z.string().trim().min(1, "Write the message").max(2000) });

/** The saved template, or the default when nothing usable is saved. */
export const printerTemplateFrom = (saved: unknown): string =>
  typeof saved === "string" && saved.trim() ? saved : DEFAULT_PRINTER_TEMPLATE;

/** Pages print two to a sheet; the ZIP has one picture per sheet (server/print/jpegs.ts). */
export const printerSheets = (pages: number): number => Math.ceil(Math.max(0, pages) / 2);

export interface PrinterOrder {
  customer: string | null | undefined;
  orderNumber: string;
  placedAt: Date | string;
  finish: string | null | undefined;
  /** the book's pages, title page included (orders.page_count) */
  pageCount?: number;
  /** the ZIP's own sheet count when the print file is built (preferred over pages ÷ 2) */
  sheets?: number;
  qty?: number;
  binding?: string | null;
}

/** The message for one order: the template (default if none) with every [Bracket] filled in. */
export function printerMessage(o: PrinterOrder, template: string = DEFAULT_PRINTER_TEMPLATE): string {
  const name = (o.customer ?? "").replace(/\s+/g, " ").trim() || "Customer";
  const binding = (o.binding ?? "hardcover").trim();
  const map: Record<string, string> = {
    "[Customer Name]": name,
    "[File Name]": printFileBase(o),
    "[Paper]": printerPaper(o.finish),
    "[Order ID]": o.orderNumber,
    "[Sheets]": o.sheets ? String(o.sheets) : o.pageCount ? String(printerSheets(o.pageCount)) : "[Sheets]",
    "[Pages]": o.pageCount ? String(o.pageCount) : "[Pages]",
    "[Copies]": String(o.qty ?? 1),
    "[Binding]": binding.charAt(0).toUpperCase() + binding.slice(1),
    "[Order date]": printDate(o.placedAt),
  };
  return template.replace(/\[(Customer Name|File Name|Paper|Order ID|Sheets|Pages|Copies|Binding|Order date)\]/g, (m) => map[m] ?? m);
}

/** A wa.me link that opens a chat with the printer, the message typed in. */
export const printerWhatsAppUrl = (message: string): string => `https://wa.me/${PRINTER_WHATSAPP}?text=${encodeURIComponent(message)}`;
