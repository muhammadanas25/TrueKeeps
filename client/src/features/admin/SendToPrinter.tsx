/**
 * "Send ZIP" and "Send message": the two buttons that send an order to the
 * printer on WhatsApp, on a phone or a computer (owner's "Print File & Send to
 * Printer" spec, 2026-12-02, docs/adr/032). Shown in this order, ZIP first.
 *
 * Send ZIP: the share sheet with the ZIP itself (Web Share, navigator.share
 * with the file), where the team picks WhatsApp and the printer's chat. The
 * page needs the file's bytes for that, so it fetches them from the server
 * (GET …/print/:version/jpegs/file, same site, audited), then shares. A
 * browser holds the right to open the share sheet only for a few seconds
 * after a tap; a big ZIP can take longer to arrive, so if the share is
 * refused for that reason the button turns into "Share ZIP now" and the next
 * tap shares the file already fetched. Browsers that can't share a ZIP
 * (Chrome on Android and most computers accept only pictures, video, audio,
 * text and PDF) get the ordinary download instead, named as the printer
 * wants, to attach in WhatsApp by hand.
 *
 * Send message: wa.me with the printer's number and the five-line message
 * (shared/printer-message.ts), which opens WhatsApp on a phone and WhatsApp
 * Web or the desktop app on a computer, the text typed in, line breaks kept.
 */

import { useState } from "react";
import { WhatsAppIcon } from "@/components/WhatsAppIcon";
import { Send } from "lucide-react";
import { PRINTER_WHATSAPP_DISPLAY, printerWhatsAppUrl } from "@shared/printer-message";

/** Can this browser put a ZIP in the share sheet? Asked with an empty file, so nothing is fetched to find out. */
function canShareZip(): boolean {
  try {
    return typeof navigator.canShare === "function" && navigator.canShare({ files: [new File([""], "x.zip", { type: "application/zip" })] });
  } catch {
    return false;
  }
}

type Phase = { kind: "idle" } | { kind: "fetching"; pct: number | null } | { kind: "ready"; file: File } | { kind: "note"; tone: "ok" | "bad"; text: string };

export function SendToPrinter({
  orderId,
  version,
  fileName,
  message,
  onDownload,
  size = "lg",
  blurry = 0,
}: {
  /** spots that will print blurry (the order's print check): Send ZIP asks once before sending */
  blurry?: number;
  orderId: string;
  version: number;
  /** the ZIP's download name, "Ayesha Khan - 02 DEC 2026 - TK-021226-104.zip" */
  fileName: string;
  /** the five-line printer message */
  message: string;
  /** the ordinary download (a signed link), for browsers that can't share a ZIP */
  onDownload: () => void;
  size?: "lg" | "sm";
}) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });

  const share = async (file: File) => {
    try {
      await navigator.share({ files: [file], title: fileName });
      setPhase({ kind: "note", tone: "ok", text: "ZIP shared. Now send the message." });
    } catch (e) {
      const name = (e as DOMException).name;
      if (name === "AbortError") setPhase({ kind: "ready", file }); // closed the sheet: keep the file for another go
      else if (name === "NotAllowedError") setPhase({ kind: "ready", file }); // the tap's moment passed while fetching
      else setPhase({ kind: "note", tone: "bad", text: `Couldn't share: ${(e as Error).message}` });
    }
  };

  const fetchZip = async (): Promise<File> => {
    const res = await fetch(`/api/admin/ops/orders/${orderId}/print/${version}/jpegs/file`, { credentials: "include" });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error ?? `Request failed (${res.status})`);
    }
    const total = Number(res.headers.get("Content-Length")) || 0;
    const chunks: BlobPart[] = [];
    if (res.body) {
      const reader = res.body.getReader();
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
        setPhase({ kind: "fetching", pct: total ? Math.round((got / total) * 100) : null });
      }
    } else chunks.push(await res.blob());
    return new File(chunks, fileName, { type: "application/zip" });
  };

  const sendZip = async () => {
    if (phase.kind === "ready") return share(phase.file);
    // ADR 036: one question, not a block. Staff may have the customer's OK to print as is.
    if (blurry && !window.confirm(`${blurry} ${blurry === 1 ? "spot" : "spots"} will print blurry. Send anyway?`)) return;
    if (!canShareZip()) {
      onDownload();
      setPhase({
        kind: "note",
        tone: "ok",
        text: `This browser can't hand a ZIP to WhatsApp, so it is downloading as "${fileName}". Attach it in the printer's chat (${PRINTER_WHATSAPP_DISPLAY}).`,
      });
      return;
    }
    setPhase({ kind: "fetching", pct: 0 });
    try {
      await share(await fetchZip());
    } catch (e) {
      setPhase({ kind: "note", tone: "bad", text: (e as Error).message });
    }
  };

  const fetching = phase.kind === "fetching";
  return (
    <>
      <button type="button" className={`oc-btn ${size}`} disabled={fetching} onClick={() => void sendZip()}>
        <Send size={size === "lg" ? 16 : 14} aria-hidden />{" "}
        {fetching ? `Getting the ZIP${phase.pct ? ` ${phase.pct}%` : ""}…` : phase.kind === "ready" ? "Share ZIP now" : "Send ZIP"}
      </button>
      <a className={`oc-btn ${size}`} href={printerWhatsAppUrl(message)} target="_blank" rel="noopener noreferrer">
        <WhatsAppIcon size={size === "lg" ? 16 : 14} /> Send message
      </a>
      {phase.kind === "ready" ? (
        <p className="oc-small" role="status" style={{ flexBasis: "100%", margin: 0 }}>
          The ZIP is here. Tap "Share ZIP now", pick WhatsApp, then the printer ({PRINTER_WHATSAPP_DISPLAY}).
        </p>
      ) : null}
      {phase.kind === "note" ? (
        <p className={`oc-note ${phase.tone}`} role="status" style={{ flexBasis: "100%", margin: 0 }}>
          {phase.text}
        </p>
      ) : null}
    </>
  );
}
