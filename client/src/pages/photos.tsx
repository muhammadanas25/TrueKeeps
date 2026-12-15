/**
 * /photos/:token — the customer's page for sharper photos and approving the
 * updated album (ADR 038; design canvas "Photo QA and re-approval flow",
 * boards 2 and 4).
 *
 * What, by the request's state:
 *  - waiting: "Send sharper copies". Each spot we asked about, with Replace
 *    (or Change) and "Keep it". "Send to TrueKeeps" when done, "Send on
 *    WhatsApp instead", and "Keep all my photos as they are" (one confirm:
 *    the order goes on as it was ordered).
 *  - received: thanks; we're updating the album.
 *  - review: "Your album is updated". The book to swipe through, which spots
 *    changed, the new delivery date, "Approve and print".
 *  - approved / kept / as_is: done.
 *
 * Why a private link and no sign-in: the link arrives by WhatsApp or email
 * and is opened on a phone; asking for a sign-in there loses people. The
 * token is 32 random bytes and the page shows nothing but this album.
 * Staff open the same page to upload photos sent to them on WhatsApp.
 *
 * Uploads: the original file, as it is (no resizing: this page exists to get
 * the full-size original), straight to the media store, then registered.
 */
import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, CheckCircle2, ImagePlus, Loader2, RefreshCw } from "lucide-react";
import { WhatsAppIcon } from "@/components/WhatsAppIcon";
import { TKLogo } from "@/features/landing/primitives";
import type { BuilderDocument } from "@shared/document";
import { DEFAULT_STATE, type BuilderState } from "@/features/builder/state";
import { fromDocument } from "@/features/builder/sync";
import { coverPhotoIdFor, occasionById } from "@/features/builder/data";
import { bookTheme } from "@/features/builder/palette";
import { BackCoverFace, CoverFace } from "@/features/builder/book";
import { PageRibbon } from "@/features/builder/PageRibbon";
import { PageLookContext, type PageLook } from "@/features/builder/looks";
import { spineOf } from "@/features/builder/screens/BookScreen";
import "@/features/builder/builder.css";
import "@/features/builder/flow.css";
// the cover styles (Minimal, Photo cover) live here
import "@/features/builder/upload/upload.css";
import "@/features/orders/photos.css";

interface Spot {
  key: string;
  label: string;
  dpi: number;
  photo: { url?: string; w?: number; h?: number };
  reply: { kept: true } | { url?: string; w?: number; h?: number; name?: string } | null;
}
interface View {
  orderNumber: string;
  title: string;
  firstName: string;
  state: "waiting" | "received" | "review" | "approved" | "kept" | "as_is";
  spots: Spot[];
  book: BuilderDocument | null;
  changes: Array<{ label: string; updated: boolean }>;
  deliverBy: string | null;
  whatsapp: string;
}

const kept = (r: Spot["reply"]): r is { kept: true } => Boolean(r && "kept" in r);

async function call<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers: body !== undefined ? { "Content-Type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? "Something went wrong. Please try again.");
  return data;
}

/** The photo's size as shown, when the browser can read it (not HEIC everywhere). */
async function sizeOf(file: File): Promise<{ width?: number; height?: number }> {
  try {
    const bmp = await createImageBitmap(file);
    const out = { width: bmp.width, height: bmp.height };
    bmp.close();
    return out;
  } catch {
    return {};
  }
}

/** PUT with progress, so a big original on a slow connection shows it is moving. */
function put(url: string, file: File, headers: Record<string, string>, onPct: (n: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => e.lengthComputable && onPct(Math.round((e.loaded / e.total) * 100));
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve() : reject(new Error("The upload didn't go through. Please try again.")));
    x.onerror = () => reject(new Error("The connection dropped. Please try again."));
    x.send(file);
  });
}

const TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
const typeOf = (f: File) => (f.type || (/\.(heic|heif)$/i.test(f.name) ? "image/heic" : ""));

const longDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Karachi" });

export default function PhotoRequestPage({ token }: { token: string }) {
  const qc = useQueryClient();
  const key = ["photos", token];
  const q = useQuery<View>({ queryKey: key, queryFn: () => call<View>(`/api/photos/${token}`), retry: false, refetchOnWindowFocus: true });
  const [busy, setBusy] = useState<string | null>(null);
  const [pct, setPct] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [small, setSmall] = useState<Set<string>>(() => new Set());
  const pick = useRef<HTMLInputElement>(null);
  const pickFor = useRef<string | null>(null);
  const v = q.data;

  const run = async (what: string, fn: () => Promise<View>) => {
    setBusy(what);
    setError(null);
    try {
      qc.setQueryData(key, await fn());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      setPct(0);
    }
  };

  const upload = (spot: Spot, file: File) =>
    run(spot.key, async () => {
      const contentType = typeOf(file);
      if (!TYPES.includes(contentType)) throw new Error("Please choose a photo (JPG, PNG, HEIC or WebP).");
      const dims = await sizeOf(file);
      // tell them now if the new one is no bigger than the old: it would print just as blurry
      const old = Math.min(spot.photo.w ?? 0, spot.photo.h ?? 0);
      const now = dims.width && dims.height ? Math.min(dims.width, dims.height) : 0;
      setSmall((s) => {
        const n = new Set(s);
        if (old && now && now < old * 1.4) n.add(spot.key);
        else n.delete(spot.key);
        return n;
      });
      const signed = await call<{ key: string; uploadUrl: string; headers: Record<string, string> }>(`/api/photos/${token}/presign`, "POST", {
        filename: file.name || "photo.jpg",
        contentType,
        sizeBytes: file.size,
      });
      await put(signed.uploadUrl, file, signed.headers ?? { "Content-Type": contentType }, setPct);
      return call<View>(`/api/photos/${token}/spots/${spot.key}`, "POST", { key: signed.key, filename: file.name || "photo.jpg", ...dims });
    });

  const keep = (spot: Spot, yes: boolean) => run(spot.key, () => call<View>(`/api/photos/${token}/spots/${spot.key}/keep`, "POST", { keep: yes }));

  if (q.isLoading)
    return (
      <Frame>
        <p className="ph-center">
          <Loader2 className="tke-spin" size={20} /> Opening your album…
        </p>
      </Frame>
    );
  if (!v)
    return (
      <Frame>
        <h1>This link has expired</h1>
        <p className="ph-lead">{(q.error as Error | null)?.message ?? "Message us on WhatsApp and we'll help."}</p>
      </Frame>
    );

  /* ── the updated album, to approve ── */
  if (v.state === "review" && v.book) return <Approve v={v} busy={busy} error={error} onApprove={() => void run("approve", () => call<View>(`/api/photos/${token}/approve`, "POST", {}))} />;

  /* ── done ── */
  // staff adding photos for the customer ("Upload photos for them", ?add): the
  // replace list stays open after the customer has sent theirs, or before any ask
  const adding = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("add");
  if (v.state !== "waiting" && !(v.state === "received" && adding)) {
    const words =
      v.state === "received"
        ? ["Thank you! We got your photos.", "We're putting them in your album and will send it to you to check before we print."]
        : v.state === "approved"
          ? ["Thank you! Your album is approved.", "We're printing it now. We'll message you when it ships."]
          : ["Thank you!", "We're printing your album with your photos as they are."];
    return (
      <Frame order={v.orderNumber}>
        <CheckCircle2 size={34} className="ph-ok" aria-hidden />
        <h1>{words[0]}</h1>
        <p className="ph-lead">{words[1]}</p>
        <a className="ph-wa" href={v.whatsapp} target="_blank" rel="noopener noreferrer">
          <WhatsAppIcon size={16} /> Questions? WhatsApp us
        </a>
      </Frame>
    );
  }

  /* ── send sharper copies ── */
  const answered = v.spots.filter((s) => s.reply).length;
  const replaced = v.spots.filter((s) => s.reply && !kept(s.reply)).length;
  const sendAll = () => {
    const left = v.spots.length - answered;
    if (left && !window.confirm(`${left} ${left === 1 ? "photo wasn't" : "photos weren't"} replaced. We'll print ${left === 1 ? "it" : "them"} as ${left === 1 ? "it is" : "they are"}. Send now?`)) return;
    void run("send", () => call<View>(`/api/photos/${token}/send`, "POST", {}));
  };
  const keepAll = () => {
    if (!window.confirm("Keep all your photos as they are? We'll print your album as you ordered it. Some photos may look blurry.")) return;
    void run("keep-all", () => call<View>(`/api/photos/${token}/keep-all`, "POST", {}));
  };

  return (
    <Frame order={v.orderNumber}>
      <h1>Send sharper copies</h1>
      <p className="ph-lead">These photos are too small to print sharp. Please use the original photos, not WhatsApp copies.</p>
      <input
        ref={pick}
        type="file"
        accept="image/*,.heic,.heif"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          const s = v.spots.find((x) => x.key === pickFor.current);
          e.target.value = "";
          if (f && s) void upload(s, f);
        }}
      />
      <ul className="ph-spots">
        {v.spots.map((s) => {
          const r = s.reply;
          const isNew = r && !kept(r);
          const going = busy === s.key;
          return (
            <li key={s.key} className={isNew ? "new" : kept(r) ? "kept" : ""}>
              <span className="ph-thumb">
                {isNew && r.url ? <img src={r.url} alt="" /> : s.photo.url ? <img src={s.photo.url} alt="" /> : null}
              </span>
              <span className="ph-what">
                <b>{s.label}</b>
                {going ? (
                  <span className="ph-pill">{pct ? `Sending ${pct}%` : "Sending…"}</span>
                ) : isNew ? (
                  <span className="ph-pill ok">
                    <CheckCircle2 size={12} aria-hidden /> Replaced
                  </span>
                ) : kept(r) ? (
                  <span className="ph-pill">Keeping as it is</span>
                ) : (
                  <span className="ph-pill warn">Too small</span>
                )}
                {isNew && small.has(s.key) ? <small className="ph-small">This one is small too. The original from your camera prints sharpest.</small> : null}
              </span>
              <span className="ph-acts">
                <button
                  type="button"
                  className={isNew ? "bb-btn bb-btn-secondary" : "bb-btn bb-btn-primary"}
                  disabled={Boolean(busy)}
                  onClick={() => {
                    pickFor.current = s.key;
                    pick.current?.click();
                  }}
                >
                  {going ? <Loader2 className="tke-spin" size={15} /> : isNew ? <RefreshCw size={15} /> : <ImagePlus size={15} />} {isNew ? "Change" : "Replace"}
                </button>
                {!isNew ? (
                  <button type="button" className="ph-link" disabled={Boolean(busy)} onClick={() => void keep(s, !kept(r))}>
                    {kept(r) ? "Undo" : "Keep it"}
                  </button>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="ph-note">No original? Tap Keep it and we'll print it as it is.</p>
      {error ? (
        <p className="ph-err" role="alert">
          <AlertTriangle size={15} /> {error}
        </p>
      ) : null}
      {v.state === "received" ? (
        <p className="ph-note">
          <b>Adding photos for the customer.</b> Each new photo goes straight into the album being edited. Close this page when you're done.
        </p>
      ) : (
      <div className="ph-foot">
        <button type="button" className="bb-btn bb-btn-primary bb-btn-lg" disabled={Boolean(busy) || !answered} onClick={sendAll}>
          {busy === "send" ? <Loader2 className="tke-spin" size={17} /> : null} Send to TrueKeeps <ArrowRight size={17} />
        </button>
        <a className="ph-wa" href={v.whatsapp} target="_blank" rel="noopener noreferrer">
          <WhatsAppIcon size={16} /> Send on WhatsApp instead
        </a>
        {!replaced ? (
          <button type="button" className="ph-link" disabled={Boolean(busy)} onClick={keepAll}>
            Keep all my photos as they are
          </button>
        ) : null}
      </div>
      )}
    </Frame>
  );
}

/** The page's frame: the logo, and the order number when there is one. */
function Frame({ order, children }: { order?: string; children: React.ReactNode }) {
  return (
    <div className="ph-page">
      <header className="ph-top">
        <TKLogo size={18} />
        {order ? <span>Order {order}</span> : null}
      </header>
      <main className="ph-main">{children}</main>
    </div>
  );
}

/** "Your album is updated": the book to swipe through, what changed, Approve and print. */
function Approve({ v, busy, error, onApprove }: { v: View; busy: string | null; error: string | null; onApprove: () => void }) {
  const state = useMemo(() => ({ ...DEFAULT_STATE, ...fromDocument(v.book!) }) as BuilderState, [v.book]);
  const [index, setIndex] = useState(0);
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
  return (
    <PageLookContext.Provider value={look}>
      <div className="ph-page ph-approve">
        <header className="ph-top dark">
          <TKLogo size={18} theme="dark" />
          <span>Order {v.orderNumber}</span>
        </header>
        <div className="ph-stage">
          <PageRibbon
            pages={state.pages}
            photos={state.photos}
            theme={theme}
            title={title}
            occasion={occ}
            cover={<CoverFace theme={theme} coverStyle={state.coverStyle} title={title} occasion={occ} photos={state.photos} />}
            back={<BackCoverFace theme={theme} coverStyle={state.coverStyle} />}
            spine={spineOf(state)}
            index={index}
            onIndex={setIndex}
            label="Your updated album, cover first"
          />
        </div>
        <main className="ph-main ph-sheet">
          <h1>Your album is updated</h1>
          <p className="ph-lead">We put in your sharper photos. Swipe through and check them.</p>
          <ul className="ph-changes">
            {v.changes.map((c) => (
              <li key={c.label}>
                <b>{c.label}</b>
                <span className={c.updated ? "ok" : ""}>{c.updated ? "Updated" : "Kept as it was"}</span>
              </li>
            ))}
          </ul>
          {v.deliverBy ? (
            <p className="ph-note">
              New delivery date: <b>{longDay(v.deliverBy)}</b>, once you approve.
            </p>
          ) : null}
          {error ? (
            <p className="ph-err" role="alert">
              <AlertTriangle size={15} /> {error}
            </p>
          ) : null}
          <div className="ph-foot">
            <button type="button" className="bb-btn bb-btn-primary bb-btn-lg" disabled={Boolean(busy)} onClick={onApprove}>
              {busy === "approve" ? <Loader2 className="tke-spin" size={17} /> : null} Approve and print <ArrowRight size={17} />
            </button>
            <a className="ph-wa" href={v.whatsapp} target="_blank" rel="noopener noreferrer">
              <WhatsAppIcon size={16} /> Something's wrong? WhatsApp us
            </a>
          </div>
        </main>
      </div>
    </PageLookContext.Provider>
  );
}
