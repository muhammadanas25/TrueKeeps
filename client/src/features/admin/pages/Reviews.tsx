/**
 * Reviews (staff) — approve what customers send from /review before it shows
 * on the website (owner, 2026-11-30: "we need to approve review for it to be
 * shown on website or not", with a Judge.me reviews list as the example;
 * docs/adr/031).
 *
 * One list, newest first, filtered by state:
 *  - Waiting: just arrived, shown nowhere. The tab opens here.
 *  - Published: on /review (the carousel, and the video and photo sections
 *    when it has them).
 *  - Hidden: taken down; it can be published again.
 * Each review shows its stars, words, name (or Anonymous), its photos and
 * videos (staff can open them while it waits), and:
 *  - a Published / Waiting / Hidden menu, like Judge.me's
 *  - "Show on home page" (owner: "maybe we wanna show later on same reviews on
 *    front page, so add a check for that"). Only a published review can be
 *    ticked; hiding one clears it. The home page doesn't show them yet: this
 *    marks which ones it will (GET /api/reviews?home=1).
 *  - Delete, for spam, after a confirm: it removes the files too.
 * "Older messages" keeps the private notes sent from the old review form
 * (docs/adr/015) readable.
 */

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Home, Image as ImageIcon, Play, Star, Trash2 } from "lucide-react";
import { REVIEW_STATUS_LABEL, REVIEW_STATUSES, type ReviewMediaKind, type ReviewStatus } from "@shared/reviews";
import { ratingLabel, topicLabel } from "@shared/feedback";
import { adminFetch, useAdminQuery } from "../api";
import { ago, when } from "../format";
import { ErrorNote, Loading, Pill, Seg } from "../parts";

type AdminReview = {
  id: string;
  name: string;
  givenName: string | null;
  anonymous: boolean;
  rating: number;
  body: string;
  createdAt: string;
  status: ReviewStatus;
  onHome: boolean;
  orderNumber: string | null;
  reviewedBy: string | null;
  publishedAt: string | null;
  media: Array<{ kind: ReviewMediaKind; url: string; thumbUrl: string }>;
};

type OldMessage = {
  id: string;
  topic: string;
  rating: string | null;
  message: string;
  name: string | null;
  contact: string | null;
  orderNumber: string | null;
  createdAt: string;
};

type Tab = ReviewStatus | "all" | "old";

const TONE: Record<ReviewStatus, "warn" | "ok" | "muted"> = { pending: "warn", published: "ok", hidden: "muted" };

function Stars({ n }: { n: number }) {
  return (
    <span style={{ display: "inline-flex", gap: 1, color: "#CA3A58" }} role="img" aria-label={`${n} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} size={15} fill={i <= n ? "currentColor" : "none"} aria-hidden />
      ))}
    </span>
  );
}

function ReviewRow({ r, onChanged }: { r: AdminReview; onChanged: (msg: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // the tick shows at once; it goes back if the server says no
  const [home, setHome] = useState(r.onHome);
  useEffect(() => setHome(r.onHome), [r.onHome]);
  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      onChanged(done);
    } catch (e) {
      setErr((e as Error).message);
      setHome(r.onHome);
    } finally {
      setBusy(false);
    }
  };
  const patch = (body: { status?: ReviewStatus; onHome?: boolean }, done: string) => act(() => adminFetch(`/api/admin/reviews/${r.id}`, { method: "PATCH", body }), done);

  return (
    <li className="oc-card" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 16, alignItems: "start" }}>
      <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        <div className="oc-row" style={{ gap: 8, alignItems: "center" }}>
          <b style={{ color: "#2A1E5C" }}>{r.name}</b>
          <Pill tone={TONE[r.status]}>{REVIEW_STATUS_LABEL[r.status]}</Pill>
          {r.onHome ? (
            <Pill tone="info">
              <Home size={12} aria-hidden /> Home page
            </Pill>
          ) : null}
          <span className="oc-small" title={when(r.createdAt)}>
            {ago(r.createdAt)}
          </span>
          {r.orderNumber ? <span className="oc-mono">{r.orderNumber}</span> : null}
        </div>
        <Stars n={r.rating} />
        <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: 1.55 }}>{r.body}</p>
        {r.media.length ? (
          <div className="oc-row" style={{ gap: 8 }}>
            {r.media.map((m, k) => (
              <a
                key={k}
                href={m.url}
                target="_blank"
                rel="noreferrer"
                title={m.kind === "video" ? "Open the video" : "Open the photo"}
                style={{ position: "relative", width: 72, height: 72, borderRadius: 10, overflow: "hidden", background: "#2A1E5C", display: "grid", placeItems: "center", color: "#fff" }}
              >
                {m.kind === "image" ? (
                  <img src={m.thumbUrl} alt={`Photo ${k + 1}`} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                ) : (
                  <>
                    <video src={`${m.url}#t=0.1`} muted playsInline preload="metadata" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
                    <Play size={20} fill="#fff" style={{ position: "relative" }} aria-label="Video" />
                  </>
                )}
              </a>
            ))}
          </div>
        ) : null}
        {r.reviewedBy ? (
          <span className="oc-small">
            {REVIEW_STATUS_LABEL[r.status]} by {r.reviewedBy}
            {r.publishedAt ? ` · first published ${ago(r.publishedAt)}` : ""}
          </span>
        ) : null}
        {err ? <p className="oc-note bad">{err}</p> : null}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10, alignItems: "stretch", minWidth: 190 }}>
        <label className="oc-sr" htmlFor={`st-${r.id}`}>
          Show on the website
        </label>
        <select
          id={`st-${r.id}`}
          className="oc-input"
          value={r.status}
          disabled={busy}
          onChange={(e) => {
            const s = e.target.value as ReviewStatus;
            void patch({ status: s }, s === "published" ? "Published. It shows on the review page now." : s === "hidden" ? "Hidden from the website." : "Back to waiting.");
          }}
        >
          {REVIEW_STATUSES.map((s) => (
            <option key={s} value={s}>
              {REVIEW_STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <label className="oc-check" style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14, opacity: r.status === "published" ? 1 : 0.55 }} title={r.status === "published" ? "" : "Publish it first"}>
          <input
            type="checkbox"
            checked={home}
            disabled={busy || r.status !== "published"}
            onChange={(e) => {
              const on = e.target.checked;
              setHome(on);
              void patch({ onHome: on }, on ? "Marked for the home page." : "Taken off the home page.").then(() => undefined);
            }}
          />
          Show on home page
        </label>
        <button
          type="button"
          className="oc-btn sm"
          disabled={busy}
          onClick={() => {
            if (window.confirm("Delete this review and its photos and videos? This can't be undone.")) void act(() => adminFetch(`/api/admin/reviews/${r.id}`, { method: "DELETE" }), "Review deleted.");
          }}
        >
          <Trash2 size={14} aria-hidden /> Delete
        </button>
      </div>
    </li>
  );
}

function OldMessages() {
  const list = useAdminQuery<OldMessage[]>(["admin", "feedback"], "/api/admin/feedback");
  if (list.isLoading) return <Loading />;
  if (list.error) return <ErrorNote error={list.error} />;
  if (!list.data?.length) return <p className="oc-empty">No older messages.</p>;
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 12 }}>
      {list.data.map((f) => (
        <li key={f.id} className="oc-card" style={{ display: "grid", gap: 6 }}>
          <div className="oc-row" style={{ gap: 8 }}>
            <b>{topicLabel(f.topic)}</b>
            {f.rating ? <Pill tone="muted">{ratingLabel(f.rating)}</Pill> : null}
            <span className="oc-small">{ago(f.createdAt)}</span>
            {f.orderNumber ? <span className="oc-mono">{f.orderNumber}</span> : null}
          </div>
          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{f.message}</p>
          {f.name || f.contact ? (
            <span className="oc-small">
              {[f.name, f.contact].filter(Boolean).join(" · ")}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function ReviewsPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("pending");
  const [msg, setMsg] = useState<string | null>(null);
  const all = useAdminQuery<AdminReview[]>(["admin", "reviews"], "/api/admin/reviews");
  const rows = (all.data ?? []).filter((r) => tab === "all" || r.status === tab);
  const count = (s: ReviewStatus) => (all.data ?? []).filter((r) => r.status === s).length;

  const changed = async (text: string) => {
    setMsg(text);
    await qc.invalidateQueries({ queryKey: ["admin", "reviews"] });
  };

  return (
    <>
      <div className="oc-head">
        <h1>Reviews</h1>
        <a className="oc-btn sm" href="/review#reviews" target="_blank" rel="noreferrer">
          <ImageIcon size={14} aria-hidden /> Open the review page
        </a>
      </div>
      <p className="oc-sub" style={{ marginTop: -8 }}>
        New reviews wait here. They show on the website only after you publish them.
      </p>
      <Seg
        label="Show"
        value={tab}
        onChange={(t) => {
          setTab(t);
          setMsg(null);
        }}
        options={[
          ["pending", `Waiting (${count("pending")})`],
          ["published", `Published (${count("published")})`],
          ["hidden", `Hidden (${count("hidden")})`],
          ["all", "All"],
          ["old", "Older messages"],
        ]}
      />
      {msg ? (
        <p className="oc-note" role="status" style={{ marginTop: 12 }}>
          {msg}
        </p>
      ) : null}
      <div style={{ marginTop: 16 }}>
        {tab === "old" ? (
          <OldMessages />
        ) : all.isLoading ? (
          <Loading />
        ) : all.error ? (
          <ErrorNote error={all.error} />
        ) : rows.length ? (
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 12 }}>
            {rows.map((r) => (
              <ReviewRow key={r.id} r={r} onChanged={changed} />
            ))}
          </ul>
        ) : (
          <p className="oc-empty">{tab === "pending" ? "Nothing waiting. New reviews appear here." : "No reviews here yet."}</p>
        )}
      </div>
    </>
  );
}
