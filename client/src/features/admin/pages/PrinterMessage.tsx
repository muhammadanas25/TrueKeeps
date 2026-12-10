/**
 * Admin › Notifications › Customer messages › Message to printer (owner
 * only; 2026-12-10, owner: "include number of sheets in message to printer
 * and keep it editable in dashboard").
 *
 * What: the WhatsApp text that goes to the printer with an order's ZIP
 * ("Send message" on the order page). [Brackets] are filled in per order
 * (shared/printer-message.ts printerMessage); the preview fills them with a
 * sample order the same way. "Back to the original" restores the default.
 *
 * Same layout as the customer messages above it, so the page reads as one
 * editor: words on the left, the filled-in preview on the right.
 */

import { useEffect, useRef, useState } from "react";
import { PRINTER_PLACEHOLDERS, printerMessage } from "@shared/printer-message";
import { adminFetch, useAdminQuery } from "../api";
import { ErrorNote, Loading } from "../parts";

/** The preview's sample order: 26 pages is 13 sheets. */
const SAMPLE = { customer: "Ayesha Khan", orderNumber: "TK-101226-104", placedAt: "2026-12-10T09:00:00Z", finish: "glossy", pageCount: 26, qty: 1, binding: "hardcover" };

export function PrinterMessage() {
  const q = useAdminQuery<{ template: string; default: string }>(["printer-template"], "/api/admin/ops/messages/printer");
  const [draft, setDraft] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (q.data && draft === null) setDraft(q.data.template);
  }, [q.data, draft]);

  if (q.error) return <ErrorNote error={q.error} />;
  if (!q.data || draft === null) return <Loading />;
  const changed = draft !== q.data.template;
  const set = (v: string) => {
    setDraft(v);
    setMsg(null);
  };

  /** Put a [Bracket] where the cursor is. */
  const insert = (ph: string) => {
    const el = area.current;
    const at = el ? el.selectionStart : draft.length;
    const end = el ? el.selectionEnd : at;
    set(draft.slice(0, at) + ph + draft.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + ph.length, at + ph.length);
    });
  };

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await adminFetch<{ template: string }>("/api/admin/ops/messages/printer", { method: "PUT", body: { template: draft } });
      setDraft(r.template);
      await q.refetch();
      setMsg({ ok: true, text: "Saved. Every order's \"Send message\" now uses these words." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="oc-grid" style={{ ["--min" as string]: "360px", alignItems: "start", marginTop: 16 }}>
      <section className="oc-card" aria-labelledby="pm-ed" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h2 id="pm-ed">Message to printer</h2>
        <span className="oc-small">Sent on WhatsApp with the ZIP, from "Send message" on the order page.</span>
        <label className="oc-field">
          Message
          <textarea ref={area} rows={9} value={draft} onChange={(e) => set(e.target.value)} maxLength={2000} style={{ lineHeight: "21px" }} />
        </label>
        <div className="oc-row" style={{ gap: 6 }}>
          <span className="oc-small" style={{ fontWeight: 700 }}>
            Insert:
          </span>
          {PRINTER_PLACEHOLDERS.map((p) => (
            <button key={p} type="button" className="oc-btn sm" onClick={() => insert(p)}>
              {p}
            </button>
          ))}
        </div>
        <div className="oc-row">
          <button type="button" className="oc-btn primary" disabled={busy || !changed || !draft.trim()} onClick={() => void save()}>
            Save
          </button>
          <button type="button" className="oc-btn link" onClick={() => set(q.data!.default)}>
            Back to the original
          </button>
          {msg ? (
            <span className="oc-small" role="status" style={{ color: msg.ok ? "#2C847D" : "#9E1F3B", fontWeight: 600 }}>
              {msg.text}
            </span>
          ) : changed ? (
            <span className="oc-small">Not saved yet</span>
          ) : null}
        </div>
      </section>
      <section className="oc-card" aria-labelledby="pm-pv" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <h2 id="pm-pv">Preview with a sample order</h2>
        <span className="oc-small">TK-101226-104 · Ayesha Khan · Glossy · 26 pages</span>
        <div className="oc-msg-preview">
          <div className="oc-msg-text">{printerMessage(SAMPLE, draft)}</div>
        </div>
        <span className="oc-small">
          [File Name] is the ZIP's name without .zip. [Paper] is the printer's name for the finish: Luster Matte or Hot Glossy. [Sheets] is the number of sheet pictures in
          the ZIP (two pages each, covers not counted). [Pages] counts the title page. [Order date] is the day the order was placed.
        </span>
      </section>
    </div>
  );
}
