/**
 * The WhatsApp message that goes to the printer with an order's ZIP (owner's
 * "Print File & Send to Printer" spec, 2026-12-02, docs/adr/032).
 *
 * What: exactly five lines, in this order:
 *
 *   Customer Name: Ayesha Khan
 *   File Name: Ayesha Khan - 02 DEC 2026 - TK-021226-104
 *   Paper category: Luster Matte
 *   Order ID: TK-021226-104
 *   Cover: White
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
import { printFileBase } from "./order-number";

/** The printer's WhatsApp number, international form without "+" (wa.me wants it so): +92 345 2787714. */
export const PRINTER_WHATSAPP = "923452787714";

/** The same number as people read it. */
export const PRINTER_WHATSAPP_DISPLAY = "+92 345 2787714";

/** Our paper finish in the printer's words. */
export const PRINTER_PAPER: Record<FinishId, string> = { matte: "Luster Matte", glossy: "Hot Glossy" };

/** The printer's name for a stored finish; anything unknown reads as the default, Matte. */
export const printerPaper = (finish: string | null | undefined): string =>
  PRINTER_PAPER[FINISH_IDS.includes(finish as FinishId) ? (finish as FinishId) : DEFAULT_FINISH];

/** The five-line message for one order. */
export function printerMessage(o: { customer: string | null | undefined; orderNumber: string; placedAt: Date | string; finish: string | null | undefined }): string {
  const name = (o.customer ?? "").replace(/\s+/g, " ").trim() || "Customer";
  return [
    `Customer Name: ${name}`,
    `File Name: ${printFileBase(o)}`,
    `Paper category: ${printerPaper(o.finish)}`,
    `Order ID: ${o.orderNumber}`,
    "Cover: White",
  ].join("\n");
}

/** A wa.me link that opens a chat with the printer, the message typed in. */
export const printerWhatsAppUrl = (message: string): string => `https://wa.me/${PRINTER_WHATSAPP}?text=${encodeURIComponent(message)}`;
