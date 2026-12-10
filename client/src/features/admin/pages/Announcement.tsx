/**
 * Announcement bar (staff: owner and Ops) — write the strip above the
 * website's top bar (owner, 2026-12-10: "an announcement which needs to be
 * handled through the dashboard"; canvas board 3; docs/adr/035).
 *
 * One form, saved with one button:
 *  - Show the bar: on or off for the whole bar.
 *  - Each message shows for N seconds (3 to 20), when there are several.
 *  - The messages in order: the words (up to 90 letters, one line on a
 *    phone), an optional link (a page of this site starting with /, or an
 *    https:// address), its own on/off, move up / down, delete.
 *  - A live preview of the bar as it will look, from what's typed now.
 * The website picks a saved change up within a minute (GET /api/announcement
 * is cached that long). The rules are shared/announcement.ts, which the
 * server checks again on save.
 */

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Plus, Trash2 } from "lucide-react";
import {
  ANNOUNCEMENT_MAX_MESSAGES,
  ANNOUNCEMENT_SECONDS,
  ANNOUNCEMENT_TEXT_MAX,
  isSafeAnnouncementLink,
  type Announcement,
  type AnnouncementMessage,
} from "@shared/announcement";
import { adminFetch, useAdminQuery } from "../api";
import { ErrorNote, Loading } from "../parts";

const newMessage = (): AnnouncementMessage => ({ id: crypto.randomUUID().slice(0, 12), text: "", href: null, on: true });

export function AnnouncementPage() {
  const qc = useQueryClient();
  const saved = useAdminQuery<Announcement>(["admin", "announcement"], "/api/admin/announcement");
  const [a, setA] = useState<Announcement | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [peek, setPeek] = useState(0);

  useEffect(() => {
    if (saved.data && !a) setA(saved.data);
  }, [saved.data, a]);

  if (saved.isLoading || !a) return saved.error ? <ErrorNote error={saved.error} /> : <Loading />;

  const set = (patch: Partial<Announcement>) => {
    setA({ ...a, ...patch });
    setMsg(null);
  };
  const setMessage = (k: number, patch: Partial<AnnouncementMessage>) => set({ messages: a.messages.map((m, j) => (j === k ? { ...m, ...patch } : m)) });
  const move = (k: number, d: -1 | 1) => {
    const list = [...a.messages];
    [list[k], list[k + d]] = [list[k + d], list[k]];
    set({ messages: list });
  };

  const showing = a.enabled ? a.messages.filter((m) => m.on && m.text.trim()) : [];
  const shown = showing.length ? showing[peek % showing.length] : null;
  const problems = a.messages
    .map((m, k) => (!m.text.trim() ? `Message ${k + 1} is empty.` : m.href && !isSafeAnnouncementLink(m.href.trim()) ? `Message ${k + 1}: a link starts with / or https://` : null))
    .filter(Boolean) as string[];

  const save = async () => {
    if (problems.length) return setMsg({ ok: false, text: problems[0] });
    setBusy(true);
    setMsg(null);
    try {
      const body: Announcement = { ...a, messages: a.messages.map((m) => ({ ...m, text: m.text.trim(), href: m.href?.trim() || null })) };
      const next = await adminFetch<Announcement>("/api/admin/announcement", { method: "PUT", body });
      setA(next);
      await qc.invalidateQueries({ queryKey: ["admin", "announcement"] });
      setMsg({ ok: true, text: "Saved. The website shows it within a minute." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="oc-head">
        <h1>Announcement bar</h1>
        <button className="oc-btn primary" disabled={busy} onClick={() => void save()}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
      <p className="oc-sub" style={{ marginTop: -8 }}>
        The thin strip above the top bar, on every page of the website (not in the album builder).
      </p>
      {msg ? (
        <p className={"oc-note" + (msg.ok ? "" : " bad")} role="status">
          {msg.text}
        </p>
      ) : null}

      <section className="oc-card" style={{ display: "grid", gap: 14 }}>
        <div className="oc-row" style={{ gap: 24, alignItems: "center" }}>
          <label className="oc-check" style={{ display: "flex", gap: 10, alignItems: "center", fontWeight: 700 }}>
            <input type="checkbox" checked={a.enabled} onChange={(e) => set({ enabled: e.target.checked })} style={{ width: 20, height: 20 }} />
            Show the bar
          </label>
          <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14 }}>
            Each message shows for
            <input
              className="oc-input"
              type="number"
              min={ANNOUNCEMENT_SECONDS.min}
              max={ANNOUNCEMENT_SECONDS.max}
              value={a.seconds}
              onChange={(e) => set({ seconds: Math.min(ANNOUNCEMENT_SECONDS.max, Math.max(ANNOUNCEMENT_SECONDS.min, Number(e.target.value) || ANNOUNCEMENT_SECONDS.default)) })}
              style={{ width: 70 }}
            />
            seconds
          </label>
        </div>
        <div>
          <span className="oc-small" style={{ fontWeight: 700, letterSpacing: "0.06em" }}>
            PREVIEW
          </span>
          <div
            style={{ marginTop: 8, minHeight: 38, borderRadius: 8, background: "#CA3A58", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", gap: 20, fontSize: 14, padding: "0 8px", opacity: shown ? 1 : 0.55 }}
          >
            {showing.length > 1 ? (
              <button type="button" aria-label="Previous in preview" onClick={() => setPeek((p) => p + showing.length - 1)} style={{ border: 0, background: "none", color: "#fff", cursor: "pointer", display: "grid" }}>
                <ChevronLeft size={16} />
              </button>
            ) : null}
            <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", textDecoration: shown?.href ? "underline" : "none", textUnderlineOffset: 4 }}>
              {shown ? shown.text : a.enabled ? "No message is on" : "The bar is off: nothing shows on the website"}
            </span>
            {showing.length > 1 ? (
              <button type="button" aria-label="Next in preview" onClick={() => setPeek((p) => p + 1)} style={{ border: 0, background: "none", color: "#fff", cursor: "pointer", display: "grid" }}>
                <ChevronRight size={16} />
              </button>
            ) : null}
          </div>
        </div>
      </section>

      <section className="oc-card" style={{ display: "grid", gap: 12, marginTop: 16 }}>
        <h2 style={{ margin: 0, fontSize: 17 }}>Messages, in the order they show</h2>
        {a.messages.length ? null : <p className="oc-empty">No messages yet. Add one below.</p>}
        {a.messages.map((m, k) => (
          <div
            key={m.id}
            style={{ display: "grid", gridTemplateColumns: "36px minmax(0, 1fr) minmax(0, 220px) 52px 40px", gap: 10, alignItems: "end", padding: "10px 12px", border: "1px solid #ECE8E2", borderRadius: 12, opacity: m.on ? 1 : 0.6 }}
          >
            <div style={{ display: "flex", flexDirection: "column" }}>
              <button type="button" className="oc-btn sm" aria-label={`Move message ${k + 1} up`} disabled={k === 0} onClick={() => move(k, -1)} style={{ padding: 2, minHeight: 0 }}>
                <ArrowUp size={14} />
              </button>
              <button type="button" className="oc-btn sm" aria-label={`Move message ${k + 1} down`} disabled={k === a.messages.length - 1} onClick={() => move(k, 1)} style={{ padding: 2, minHeight: 0, marginTop: 4 }}>
                <ArrowDown size={14} />
              </button>
            </div>
            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 700 }}>
              <span>
                Message {k + 1}
                <span className="oc-small" style={{ fontWeight: 400 }}>
                  {" "}
                  · {ANNOUNCEMENT_TEXT_MAX - m.text.length} left
                </span>
              </span>
              <input className="oc-input" value={m.text} maxLength={ANNOUNCEMENT_TEXT_MAX} placeholder="What should the bar say?" onChange={(e) => setMessage(k, { text: e.target.value })} />
            </label>
            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 700 }}>
              Link (optional)
              <input className="oc-input" value={m.href ?? ""} placeholder="/photo-books" onChange={(e) => setMessage(k, { href: e.target.value || null })} />
            </label>
            <label style={{ display: "grid", gap: 4, fontSize: 12, fontWeight: 700, justifyItems: "center" }}>
              On
              <input type="checkbox" checked={m.on} onChange={(e) => setMessage(k, { on: e.target.checked })} style={{ width: 20, height: 20, marginBottom: 8 }} />
            </label>
            <button type="button" className="oc-btn sm" aria-label={`Delete message ${k + 1}`} onClick={() => set({ messages: a.messages.filter((_, j) => j !== k) })} style={{ color: "#9E1F3B" }}>
              <Trash2 size={15} />
            </button>
          </div>
        ))}
        <div className="oc-row" style={{ alignItems: "center", gap: 12 }}>
          <button type="button" className="oc-btn sm" disabled={a.messages.length >= ANNOUNCEMENT_MAX_MESSAGES} onClick={() => set({ messages: [...a.messages, newMessage()] })}>
            <Plus size={14} aria-hidden /> Add a message
          </button>
          <span className="oc-small">Up to {ANNOUNCEMENT_TEXT_MAX} letters each, so it fits one line on a phone.</span>
        </div>
      </section>
    </>
  );
}
