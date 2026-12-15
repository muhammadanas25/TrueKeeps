/**
 * "See their version": the order's book and the customer's own copy, side by
 * side, one page at a time (ADR 042; design canvas board "Admin: See her
 * version").
 *
 * What: chips for the cover and each changed page (the first one open), a
 * "Show every page" switch, and the same page of both books drawn by the
 * builder's own renderer, so it looks exactly as the customer sees it. The
 * changed side is outlined. Keep as ordered / Use their version sit at the
 * bottom, the same actions as the card.
 *
 * Approach: each book gets its own PageLookContext (fonts, edge, cover photo,
 * filters differ between the copies), built the same way the customer's
 * approval page builds it (pages/photos.tsx Approve). Loaded lazily by
 * CustomerCopyCard, so the builder's code and CSS come only when opened.
 */
import { useEffect, useMemo, useState } from "react";
import { Loader2, X } from "lucide-react";
import type { BuilderDocument } from "@shared/document";
import { changedPages, sameBook } from "@shared/book-diff";
import { DEFAULT_STATE, type BuilderState } from "../builder/state";
import { fromDocument } from "../builder/sync";
import { coverPhotoIdFor, occasionById } from "../builder/data";
import { bookTheme } from "../builder/palette";
import { CoverFace, PageFace } from "../builder/book";
import { PageLookContext, type PageLook } from "../builder/looks";
import { useAdminQuery } from "./api";
import "../builder/builder.css";

type Books = { ordered: BuilderDocument; theirs: BuilderDocument; orderNumber: string };
/** "cover", or a page's index */
type Spot = "cover" | number;

/** The cover fields; differ in any and the cover changed (matches shared/book-diff.ts). */
const COVER_KEYS = ["title", "subtitle", "coverStyle", "coverPattern", "coverFrame", "coverPhotoId"] as const;

/** One page of one book, as the customer sees it. */
function Face({ doc, at, size }: { doc: BuilderDocument; at: Spot; size: number }) {
  const state = useMemo(() => ({ ...DEFAULT_STATE, ...fromDocument(doc) }) as BuilderState, [doc]);
  const theme = bookTheme(state.themeId, state.pageColor);
  const occ = occasionById(state.occasion);
  const title = state.title.trim() || occ.suggestedTitle;
  const look: PageLook = {
    fontId: state.fontId,
    edge: state.edge,
    subtitle: state.subtitle,
    captionsHidden: state.captionsHidden,
    coverPhotoId: coverPhotoIdFor(state),
    coverPattern: state.coverPattern,
    coverFrame: state.coverFrame,
    photoFilter: state.photoFilter,
  };
  const page = at === "cover" ? null : state.pages[at];
  return (
    <PageLookContext.Provider value={look}>
      <div className="oc-cmp-page" style={{ width: size }}>
        {at === "cover" ? (
          <CoverFace theme={theme} coverStyle={state.coverStyle} title={title} occasion={occ} photos={state.photos} />
        ) : page ? (
          <PageFace page={page} photos={state.photos} theme={theme} title={title} occasion={occ} />
        ) : (
          <div className="oc-cmp-none">Not in this book</div>
        )}
      </div>
    </PageLookContext.Provider>
  );
}

export default function CustomerCopyCompare({
  orderId,
  name,
  busy,
  onClose,
  onUse,
  onKeep,
}: {
  orderId: string;
  name: string;
  busy: boolean;
  onClose: () => void;
  onUse: () => void;
  onKeep: () => void;
}) {
  const q = useAdminQuery<Books>(["customer-copy", orderId], `/api/admin/ops/orders/${orderId}/customer-copy`);
  const [every, setEvery] = useState(false);
  const [at, setAt] = useState<Spot | null>(null);

  // Escape closes, like every dialog
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const spots = useMemo(() => {
    if (!q.data) return [] as Array<{ at: Spot; label: string; changed: boolean }>;
    const { ordered, theirs } = q.data;
    const b = ordered as unknown as Record<string, unknown>;
    const a = theirs as unknown as Record<string, unknown>;
    const coverChanged = COVER_KEYS.some((k) => JSON.stringify(b[k] ?? null) !== JSON.stringify(a[k] ?? null));
    const changed = new Set(changedPages(ordered, theirs));
    const n = Math.max(ordered.pages.length, theirs.pages.length);
    const all: Array<{ at: Spot; label: string; changed: boolean }> = [{ at: "cover", label: "Cover", changed: coverChanged }];
    for (let i = 0; i < n; i++) all.push({ at: i, label: `Page ${i + 1}`, changed: changed.has(i) });
    return all;
  }, [q.data]);
  const shown = every ? spots : spots.filter((s) => s.changed);
  const current = at ?? shown[0]?.at ?? "cover";

  return (
    <div className="oc-copy-veil" role="dialog" aria-modal="true" aria-labelledby="cc-cmp" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="oc-cmp">
        <div className="oc-card-head">
          <h2 id="cc-cmp">{name}'s version, page by page</h2>
          <button type="button" className="oc-iconbtn" onClick={onClose} aria-label="Close">
            <X size={18} aria-hidden />
          </button>
        </div>
        {q.error ? <p className="oc-note bad">{(q.error as Error).message}</p> : null}
        {!q.data && !q.error ? (
          <p className="oc-sub" role="status">
            <Loader2 className="tke-spin" size={16} /> Opening both books…
          </p>
        ) : null}
        {q.data ? (
          <>
            <div className="oc-row" role="tablist" aria-label="Pages">
              {shown.map((s) => (
                <button
                  key={String(s.at)}
                  type="button"
                  role="tab"
                  aria-selected={s.at === current}
                  className={"oc-cmp-chip" + (s.at === current ? " on" : "") + (s.changed ? " changed" : "")}
                  onClick={() => setAt(s.at)}
                >
                  {s.label}
                  {s.changed ? " · changed" : ""}
                </button>
              ))}
              <button type="button" className="oc-btn link" onClick={() => setEvery(!every)}>
                {every ? "Only changed pages" : "Show every page"}
              </button>
            </div>
            {sameBook(q.data.ordered, q.data.theirs) ? <p className="oc-note ok">The order already has this version.</p> : null}
            <div className="oc-cmp-pair">
              <figure>
                <figcaption>On the order</figcaption>
                <div className="oc-cmp-stage">
                  <Face doc={q.data.ordered} at={current} size={360} />
                </div>
              </figure>
              <figure className={spots.find((s) => s.at === current)?.changed ? "changed" : ""}>
                <figcaption>{name}'s version</figcaption>
                <div className="oc-cmp-stage">
                  <Face doc={q.data.theirs} at={current} size={360} />
                </div>
              </figure>
            </div>
          </>
        ) : null}
        <div className="oc-row oc-cmp-foot">
          <button type="button" className="oc-btn link" onClick={onKeep} disabled={busy}>
            Keep as ordered
          </button>
          <button type="button" className="oc-btn primary" onClick={onUse} disabled={busy || !q.data}>
            Use their version
          </button>
        </div>
      </div>
    </div>
  );
}
