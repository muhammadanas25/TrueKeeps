/**
 * Staff editing a customer's ordered book (ADR 038; design canvas "Photo QA
 * and re-approval flow", board 3). Route: /admin/edit/:orderId.
 *
 * What: the customer's own editor (EditorV2) on a draft of the order's book.
 * The draft starts as the order's book with each new photo from the customer
 * already in the spot it replaces, framing kept (server buildDraft). Staff
 * check the whole book, fix what needs it, then "Send for approval": the
 * customer sees the update and approves it before anything prints.
 *
 * Around the editor:
 *  - "Needs a look": the spots the customer was asked about, each marked
 *    Fixed or Prints blurry from the live book, plus any other spot that
 *    prints blurry now; tapping one opens the editor there.
 *  - Saves by itself (the draft, never the order's book).
 *  - Discard throws the draft away; the order's book is untouched.
 *
 * Outside the admin Shell on purpose: the editor is a full-screen app. The
 * server's /api/admin gate is what decides who may use it.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { Loader2, Send, Trash2 } from "lucide-react";
import type { BuilderDocument } from "@shared/document";
import { isKept, spotLabel, type PhotoSpot, type SpotReplies } from "@shared/photo-request";
import { EditorV2 } from "../builder/editor-v2/EditorV2";
import { openEditorAt } from "../builder/editor-v2/start";
import { DEFAULT_STATE, type BuilderState } from "../builder/state";
import { fromDocument, toDocument, type SyncStatus } from "../builder/sync";
import { COPY, coverPhotoIdFor } from "../builder/data";
import { PageLookContext, type PageLook } from "../builder/looks";
import { NoUploadsProvider } from "../builder/upload/UploadContext";
import { blurrySpots, spotName } from "../builder/print";
import { adminFetch } from "./api";
import "../builder/builder.css";
import "../builder/upload/upload.css";
import "./staff-editor.css";

interface DraftResponse {
  draft: BuilderDocument;
  state: string;
  spots: PhotoSpot[];
  replies: SpotReplies;
  orderNumber: string;
}

const SAVE_AFTER_MS = 1200;

export default function StaffEditorPage({ id }: { id: string }) {
  const [, go] = useLocation();
  const [meta, setMeta] = useState<Omit<DraftResponse, "draft"> | null>(null);
  const [state, setState] = useState<BuilderState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [save, setSave] = useState<SyncStatus>("idle");
  const [busy, setBusy] = useState(false);
  const [needs, setNeeds] = useState(false);
  // a jump from "Needs a look" opens the editor afresh on that page
  const [mount, setMount] = useState(0);
  const loaded = useRef(false);
  const back = `/admin/orders/${id}`;

  useEffect(() => {
    adminFetch<DraftResponse>(`/api/admin/ops/orders/${id}/photos/draft`, { method: "POST", body: {} })
      .then(({ draft, ...m }) => {
        setMeta(m);
        setState({ ...DEFAULT_STATE, ...fromDocument(draft), screen: "customize" } as BuilderState);
      })
      .catch((e: Error) => setError(e.message));
  }, [id]);

  const readOnly = meta?.state === "review";

  // save the draft a moment after each change (never the order's own book)
  useEffect(() => {
    if (!state || readOnly) return;
    if (!loaded.current) {
      loaded.current = true;
      return;
    }
    setSave("saving");
    const t = window.setTimeout(() => {
      adminFetch(`/api/admin/ops/orders/${id}/photos/draft`, { method: "PUT", body: { document: toDocument(state) } })
        .then(() => setSave("saved"))
        .catch(() => setSave("error"));
    }, SAVE_AFTER_MS);
    return () => window.clearTimeout(t);
  }, [state, id, readOnly]);

  const set = (patch: Partial<BuilderState>) => setState((s) => (s ? { ...s, ...patch } : s));

  const coverPhotoId = state ? coverPhotoIdFor(state) : null;
  const look = useMemo<PageLook | null>(
    () =>
      state
        ? { fontId: state.fontId, edge: state.edge, subtitle: state.subtitle, captionsHidden: state.captionsHidden, coverPhotoId, coverPattern: state.coverPattern, coverFrame: state.coverFrame, photoFilter: state.photoFilter }
        : null,
    [state, coverPhotoId],
  );

  // "Needs a look": the asked-about spots, Fixed or not, then any other spot that prints blurry now
  const check = useMemo(() => {
    if (!state || !meta) return [];
    const live = blurrySpots(state.pages, state.photos, { photoId: coverPhotoId, style: state.coverStyle, frame: state.coverFrame });
    const same = (s: { where: "cover" | number; slot: number }) => live.find((l) => l.where === s.where && (l.where === "cover" || l.slotIndex === s.slot));
    const asked = meta.spots.map((s) => {
      const r = meta.replies[s.key];
      return { label: spotLabel(s), where: s.where, blurry: Boolean(same(s)), note: !r ? "No reply" : isKept(r) ? "Customer kept it" : "New photo" };
    });
    const others = live
      .filter((l) => !meta.spots.some((s) => s.where === l.where && (l.where === "cover" || s.slot === l.slotIndex)))
      .map((l) => ({ label: spotName(l), where: l.where, blurry: true, note: "Not asked about" }));
    return [...asked, ...others];
  }, [state, meta, coverPhotoId]);
  const stillBlurry = check.filter((c) => c.blurry).length;

  const jump = (where: "cover" | number) => {
    openEditorAt(where === "cover" ? null : where);
    setNeeds(false);
    setMount((k) => k + 1);
  };

  const send = async () => {
    if (!state) return;
    const ask = stillBlurry
      ? `${stillBlurry} spot${stillBlurry > 1 ? "s" : ""} will still print blurry. Send the album to the customer for approval anyway?`
      : "Send the updated album to the customer for approval? They get an email with the link.";
    if (!window.confirm(ask)) return;
    setBusy(true);
    try {
      await adminFetch(`/api/admin/ops/orders/${id}/photos/draft`, { method: "PUT", body: { document: toDocument(state) } });
      await adminFetch(`/api/admin/ops/orders/${id}/photos/send`, { method: "POST", body: {} });
      go(back);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const discard = async () => {
    if (!window.confirm(readOnly ? "Take this version back from the customer and throw it away?" : "Throw away these changes? The order's book stays as it is.")) return;
    setBusy(true);
    try {
      await adminFetch(`/api/admin/ops/orders/${id}/photos/draft`, { method: "DELETE" });
      go(back);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  if (error)
    return (
      <div className="se-msg">
        <p>{error}</p>
        <Link href={back}>Back to the order</Link>
      </div>
    );
  if (!state || !meta || !look)
    return (
      <div className="se-msg">
        <Loader2 className="tke-spin" size={20} /> Opening the book…
      </div>
    );

  const bar = (
    <div className="se-bar">
      <span className="se-tag" title={`Order ${meta.orderNumber}, new version`}>
        Staff · {meta.orderNumber}
      </span>
      <div className="se-needs">
        <button type="button" className={"tke-btn ghost" + (stillBlurry ? " se-warn" : "")} onClick={() => setNeeds(!needs)} aria-expanded={needs}>
          {stillBlurry ? `${stillBlurry} still blurry` : "Print check"}
        </button>
        {needs ? (
          <div className="se-pop" role="dialog" aria-label="Needs a look">
            <b>Needs a look</b>
            {check.map((c, i) => (
              <button key={i} type="button" onClick={() => jump(c.where)}>
                <span>
                  {c.label}
                  <small>{c.note}</small>
                </span>
                <span className={c.blurry ? "bad" : "ok"}>{c.blurry ? "Prints blurry" : "Fixed"}</span>
              </button>
            ))}
            <p>The customer sees every change before printing.</p>
          </div>
        ) : null}
      </div>
      <button type="button" className="tke-iconbtn" onClick={() => void discard()} disabled={busy} aria-label="Discard" title={readOnly ? "Take back and discard" : "Discard changes"}>
        <Trash2 size={17} />
      </button>
      {readOnly ? (
        <span className="se-sent">Sent for approval</span>
      ) : (
        <button type="button" className="tke-btn" onClick={() => void send()} disabled={busy || save === "saving"}>
          <Send size={15} /> Send for approval
        </button>
      )}
    </div>
  );

  return (
    <PageLookContext.Provider value={look}>
      <NoUploadsProvider>
        <div className="bb-shell">
          <EditorV2
            key={mount}
            state={state}
            set={readOnly ? () => undefined : set}
            copy={COPY[state.voice] ?? COPY.warm}
            saveStatus={readOnly ? "idle" : save}
            onBack={() => go(back)}
            onPreview={() => go(back)}
            onOrder={() => void send()}
            onSwitchClassic={() => undefined}
            staffBar={bar}
          />
        </div>
      </NoUploadsProvider>
    </PageLookContext.Provider>
  );
}
