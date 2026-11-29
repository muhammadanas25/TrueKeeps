/**
 * ReviewPage — /review: leave a review, and read the ones we've published
 * (owner, 2026-11-30; design "Truekeeps-Review-Page", 01 desktop / 02
 * mobile / 03 dev notes; docs/adr/031).
 *
 * Page order (dev notes):
 *  1. Section switch: "Write a review" / "See reviews". Desktop: a thin bar
 *     pinned under the site header, shown once the hero has scrolled away.
 *     Mobile: full width inside the hero, not pinned. Both light up the
 *     section being read.
 *  2. Hero + the form (#leave). The QR on the parcel lands here.
 *  3. "In their own words" (#reviews): every published review, in a swipe
 *     carousel (native scroll-snap). Instagram links land here.
 *  4. "Watch them open their album": published videos, tap to play.
 *  5. "Albums in their homes": published photos, tap to see bigger.
 *  6. Closing band with "Make my book".
 *
 * Real reviews only (dev notes: "Never ship placeholder or sample reviews"):
 * sections 3 to 5 are built from GET /api/reviews, which returns published
 * reviews only, and a section with nothing to show isn't drawn. With nothing
 * published, "See reviews" disappears too.
 *
 * Sending (shared/reviews.ts, server/routes/reviews.ts):
 *  1. Check the fields here with the same limits the server uses.
 *  2. Big JPEG/PNG/WebP photos are shrunk in the browser first (3000 px,
 *     quality 0.9): a review photo is seen on a screen, and a phone upload
 *     of 8 MB takes a minute on a slow line. HEIC and videos go as they are.
 *  3. Ask for signed upload links, PUT each file straight to storage, then
 *     send the review with the file keys. It arrives "waiting": the team
 *     publishes it in Admin › Reviews before it shows anywhere.
 */

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Eye, MessageCircle, Pencil, Play, Star, Upload, X } from "lucide-react";
import {
  maxBytesFor,
  mb,
  mediaKindOf,
  REVIEW_BODY_MAX,
  REVIEW_BODY_MIN,
  REVIEW_MAX_FILES,
  REVIEW_NAME_MAX,
  type PublicReview,
  type ReviewMediaKind,
} from "@shared/reviews";
import { SUPPORT_WHATSAPP } from "@shared/payments";
import { BUILDER_PATH, Footer, Nav } from "../landing/sections";
import flower from "../landing/assets/flower-bullet.svg";
import "../landing/landing.css";
import "./reviews.css";

/**
 * The WhatsApp number for big videos. The dev notes say "[WhatsApp number]
 * (not final yet)"; until it is, this is the support number the rest of the
 * site uses. One place to change.
 */
const REVIEW_WHATSAPP = SUPPORT_WHATSAPP;

/* ── small pieces ──────────────────────────────────────────────── */

function Stars({ n, size = 16 }: { n: number; size?: number }) {
  return (
    <span className="rv-stars" role="img" aria-label={`${n} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} size={size} strokeWidth={1.8} fill={i <= n ? "currentColor" : "none"} aria-hidden="true" />
      ))}
    </span>
  );
}

function Flower({ size = 20 }: { size?: number }) {
  return <img src={flower} alt="" width={size} height={size} aria-hidden="true" />;
}

/** "Write a review" / "See reviews", with the section being read lit up. */
function SectionSwitch({ active, hasReviews, className = "" }: { active: "leave" | "reviews"; hasReviews: boolean; className?: string }) {
  const go = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    document.getElementById(id)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    history.replaceState(null, "", `#${id}`);
  };
  return (
    <nav className={`rv-switch ${className}`} aria-label="Reviews">
      <a href="#leave" className={active === "leave" ? "on" : ""} aria-current={active === "leave" ? "true" : undefined} onClick={go("leave")}>
        <Pencil size={16} aria-hidden="true" /> Write a review
      </a>
      {hasReviews ? (
        <a href="#reviews" className={active === "reviews" ? "on" : ""} aria-current={active === "reviews" ? "true" : undefined} onClick={go("reviews")}>
          <Eye size={16} aria-hidden="true" /> See reviews
        </a>
      ) : null}
    </nav>
  );
}

/** A full-screen look at one photo or video. Escape or the cross closes it. */
function Viewer({ item, onClose }: { item: { kind: ReviewMediaKind; url: string; name: string }; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);
  return (
    <div className="rv-viewer" role="dialog" aria-modal="true" aria-label={`${item.kind === "video" ? "Video" : "Photo"} from ${item.name}`} onClick={onClose}>
      <button ref={close} type="button" className="rv-viewer-x" aria-label="Close" onClick={onClose}>
        <X size={22} />
      </button>
      <div onClick={(e) => e.stopPropagation()}>
        {/* a tap opened it, so playing with sound is the customer's choice; it never autoplays on the page */}
        {item.kind === "video" ? <video src={item.url} controls autoPlay playsInline /> : <img src={item.url} alt={`Photo from ${item.name}`} />}
      </div>
    </div>
  );
}

/* ── the form ──────────────────────────────────────────────────── */

type Picked = { id: string; file: File; kind: ReviewMediaKind; preview: string };

/** Shrink a big photo for the screen (step 2 above). Returns the file unchanged when it can't or needn't. */
async function shrinkPhoto(file: File): Promise<File> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size < 2.5 * 1024 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
    const scale = Math.min(1, 3000 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.9));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || "Something went wrong. Please try again.");
  return data as T;
}

function ReviewForm({ onSent }: { onSent: () => void }) {
  const params = useMemo(() => new URLSearchParams(location.search), []);
  const [name, setName] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<Picked[]>([]);
  const [website, setWebsite] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => () => files.forEach((f) => URL.revokeObjectURL(f.preview)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const next = [...files];
    let problem = "";
    for (const file of Array.from(list)) {
      const kind = mediaKindOf(file.type);
      if (!kind) problem = "Please add photos (JPEG, PNG, HEIC) or videos (MP4, MOV).";
      else if (file.size > maxBytesFor(kind)) problem = kind === "video" ? `That video is over ${mb(maxBytesFor(kind))}. Send it on WhatsApp instead.` : `Photos can be up to ${mb(maxBytesFor(kind))} each.`;
      else if (next.length >= REVIEW_MAX_FILES) problem = `You can add up to ${REVIEW_MAX_FILES} photos or videos.`;
      else next.push({ id: crypto.randomUUID(), file, kind, preview: URL.createObjectURL(file) });
    }
    setFiles(next);
    setErrors((e) => ({ ...e, files: problem }));
    if (fileInput.current) fileInput.current.value = "";
  };

  const remove = (id: string) => {
    setFiles((list) => {
      const gone = list.find((f) => f.id === id);
      if (gone) URL.revokeObjectURL(gone.preview);
      return list.filter((f) => f.id !== id);
    });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!anonymous && !name.trim()) errs.name = "Add your name, or tick Stay anonymous";
    if (!rating) errs.rating = "Tap a star";
    if (body.trim().length < REVIEW_BODY_MIN) errs.body = "Write a few words about your album";
    setErrors(errs);
    if (Object.keys(errs).length) {
      document.querySelector<HTMLElement>(`[data-field="${Object.keys(errs)[0]}"]`)?.focus();
      return;
    }
    setBusy(true);
    try {
      let keys: string[] = [];
      if (files.length) {
        setStatus("Getting your files ready…");
        const ready = await Promise.all(files.map((f) => (f.kind === "image" ? shrinkPhoto(f.file) : Promise.resolve(f.file))));
        const { uploads } = await postJson<{ uploads: Array<{ key: string; uploadUrl: string; method: string; headers: Record<string, string> }> }>("/api/reviews/uploads", {
          files: ready.map((f) => ({ contentType: f.type, bytes: f.size })),
        });
        for (let i = 0; i < ready.length; i++) {
          setStatus(ready.length > 1 ? `Sending file ${i + 1} of ${ready.length}…` : "Sending your file…");
          const u = uploads[i];
          const res = await fetch(u.uploadUrl, { method: u.method, headers: u.headers, body: ready[i], credentials: u.uploadUrl.startsWith("/") ? "include" : "omit" });
          if (!res.ok) throw new Error("A file didn't upload. Check your connection and try again, or send it on WhatsApp.");
        }
        keys = uploads.map((u) => u.key);
      }
      setStatus("Sending your review…");
      await postJson("/api/reviews", {
        name: anonymous ? undefined : name.trim(),
        anonymous,
        rating,
        body: body.trim(),
        media: keys,
        orderNumber: params.get("order") ?? undefined,
        from: params.get("from") ?? undefined,
        website,
      });
      onSent();
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : "Something went wrong. Please try again." });
    } finally {
      setBusy(false);
      setStatus(null);
    }
  };

  const waText = `Hi Truekeeps, here is my review${params.get("order") ? ` for order ${params.get("order")}` : ""}. My video is attached.`;
  const shown = hover || rating;

  return (
    <form className="rv-card rv-form" onSubmit={submit} noValidate aria-labelledby="rv-form-h">
      <h2 id="rv-form-h" className="rv-desk">
        Leave your review
      </h2>

      <label className="rv-field">
        <span>Your name</span>
        <input
          data-field="name"
          type="text"
          value={anonymous ? "" : name}
          disabled={anonymous}
          maxLength={REVIEW_NAME_MAX}
          placeholder="e.g. Sana"
          autoComplete="given-name"
          aria-invalid={Boolean(errors.name)}
          aria-describedby={errors.name ? "rv-e-name" : undefined}
          onChange={(e) => setName(e.target.value)}
        />
        {errors.name ? (
          <em id="rv-e-name" className="rv-err">
            {errors.name}
          </em>
        ) : null}
      </label>
      <label className="rv-check">
        <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} /> Stay anonymous
      </label>

      <fieldset className="rv-field rv-rating" data-field="rating" tabIndex={-1}>
        <legend>Your rating</legend>
        <div className="rv-rate" role="radiogroup" aria-label="Your rating" onMouseLeave={() => setHover(0)}>
          {[1, 2, 3, 4, 5].map((i) => (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={rating === i}
              aria-label={`${i} star${i > 1 ? "s" : ""}`}
              className={i <= shown ? "on" : ""}
              onMouseEnter={() => setHover(i)}
              onClick={() => setRating(i)}
            >
              <Star size={30} strokeWidth={1.6} fill={i <= shown ? "currentColor" : "none"} aria-hidden="true" />
            </button>
          ))}
          <span className="rv-hint">{rating ? `${rating} of 5` : "Tap a star"}</span>
        </div>
        {errors.rating ? <em className="rv-err">{errors.rating}</em> : null}
      </fieldset>

      <label className="rv-field">
        <span>Your review</span>
        <textarea
          data-field="body"
          rows={4}
          value={body}
          maxLength={REVIEW_BODY_MAX}
          placeholder="What did you love about your album?"
          aria-invalid={Boolean(errors.body)}
          onChange={(e) => setBody(e.target.value)}
        />
        {errors.body ? <em className="rv-err">{errors.body}</em> : null}
      </label>

      <div className="rv-field">
        <span>
          Add photos or a video <small>(optional)</small>
        </span>
        <button type="button" className="rv-drop" onClick={() => fileInput.current?.click()} disabled={files.length >= REVIEW_MAX_FILES}>
          <span className="rv-drop-i">
            <Upload size={18} aria-hidden="true" />
          </span>
          <span>
            <b>Tap to upload</b>
            <small>Your album photos or your unboxing video</small>
          </span>
        </button>
        <input ref={fileInput} type="file" accept="image/*,video/mp4,video/quicktime,video/webm" multiple hidden onChange={(e) => addFiles(e.target.files)} />
        {files.length ? (
          <ul className="rv-files">
            {files.map((f) => (
              <li key={f.id}>
                {f.kind === "video" ? <video src={f.preview} muted playsInline preload="metadata" /> : <img src={f.preview} alt="" />}
                <button type="button" aria-label={`Remove ${f.file.name}`} onClick={() => remove(f.id)}>
                  <X size={14} />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {errors.files ? <em className="rv-err">{errors.files}</em> : null}
      </div>

      {/* honeypot: hidden from people, filled by bots (the server drops those) */}
      <input className="rv-hp" tabIndex={-1} autoComplete="off" aria-hidden="true" value={website} onChange={(e) => setWebsite(e.target.value)} name="website" />

      {errors.form ? (
        <p className="rv-err rv-form-err" role="alert">
          {errors.form}
        </p>
      ) : null}
      <button type="submit" className="rv-btn rv-btn-rose" disabled={busy}>
        {busy ? status ?? "Sending…" : "Send my review"}
      </button>

      <div className="rv-wa">
        <p>Big video? Send it on WhatsApp instead.</p>
        <a className="rv-btn rv-btn-line" href={`https://wa.me/${REVIEW_WHATSAPP.digits}?text=${encodeURIComponent(waText)}`} target="_blank" rel="noreferrer">
          <MessageCircle size={16} aria-hidden="true" /> Send on WhatsApp
        </a>
      </div>
      <p className="rv-small">WhatsApp: {REVIEW_WHATSAPP.display}. By sending a review, you agree we can show it on our website and Instagram.</p>
    </form>
  );
}

function Thanks({ onAnother }: { onAnother: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div ref={ref} className="rv-card rv-thanks" tabIndex={-1} role="status">
      <Flower size={40} />
      {/* owner, 2026-11-30: just the thanks, no word about checking it */}
      <h2>Thank you for your review!</h2>
      <button type="button" className="rv-btn rv-btn-line" onClick={onAnother}>
        Write another review
      </button>
    </div>
  );
}

/* ── the published reviews ─────────────────────────────────────── */

/** Scroll a rail to card `i`, centred. */
const scrollToCard = (rail: HTMLElement | null, i: number) => {
  const card = rail?.children[i] as HTMLElement | undefined;
  if (!rail || !card) return;
  rail.scrollTo({ left: card.offsetLeft - (rail.clientWidth - card.offsetWidth) / 2, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
};

/** Which card is nearest the middle of a rail, kept up to date as it scrolls. */
function useCentred(rail: React.RefObject<HTMLElement | null>, count: number) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const el = rail.current;
    if (!el) return;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const mid = el.scrollLeft + el.clientWidth / 2;
      let best = 0;
      let dist = Infinity;
      Array.from(el.children).forEach((c, k) => {
        const h = c as HTMLElement;
        const d = Math.abs(h.offsetLeft + h.offsetWidth / 2 - mid);
        if (d < dist) {
          dist = d;
          best = k;
        }
      });
      setI(best);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [rail, count]);
  return i;
}

function RailButtons({ onPrev, onNext, atStart, atEnd, label }: { onPrev: () => void; onNext: () => void; atStart: boolean; atEnd: boolean; label: string }) {
  return (
    <div className="rv-arrows">
      <button type="button" className="rv-round" onClick={onPrev} disabled={atStart} aria-label={`Previous ${label}`}>
        <ChevronLeft size={18} />
      </button>
      <button type="button" className="rv-round solid" onClick={onNext} disabled={atEnd} aria-label={`Next ${label}`}>
        <ChevronRight size={18} />
      </button>
    </div>
  );
}

function Testimonials({ reviews }: { reviews: PublicReview[] }) {
  const rail = useRef<HTMLDivElement>(null);
  const at = useCentred(rail, reviews.length);
  // start on the second card when there are three or more, as drawn (one each side)
  useEffect(() => {
    if (reviews.length >= 3) requestAnimationFrame(() => rail.current && scrollToCard(rail.current, 1));
  }, [reviews.length]);
  return (
    <section className="rv-sec" id="reviews" aria-labelledby="rv-t-h">
      <div className="lp-wrap rv-head">
        <h2 id="rv-t-h">In their own words</h2>
        <p>Real reviews from people who made an album with us.</p>
      </div>
      <div ref={rail} className="rv-rail rv-quotes" tabIndex={0} aria-label="Reviews, scroll sideways for more">
        {reviews.map((r, k) => (
          <figure key={r.id} className={"rv-card rv-quote" + (k < at ? " tilt-l" : k > at ? " tilt-r" : "")} aria-current={k === at ? "true" : undefined}>
            <span className="rv-avatar">
              <Flower size={22} />
            </span>
            <figcaption>{r.name}</figcaption>
            <div className="rv-quote-stars">
              <Stars n={r.rating} />
              <b>{r.rating.toFixed(1)}</b>
            </div>
            <blockquote>“{r.body}”</blockquote>
          </figure>
        ))}
      </div>
      {reviews.length > 1 ? (
        <div className="rv-rail-foot">
          <div className="rv-dots" aria-hidden="true">
            {reviews.map((r, k) => (
              <i key={r.id} className={k === at ? "on" : ""} />
            ))}
          </div>
          <p className="rv-swipe">Swipe to see more</p>
          <RailButtons label="review" atStart={at === 0} atEnd={at === reviews.length - 1} onPrev={() => scrollToCard(rail.current, at - 1)} onNext={() => scrollToCard(rail.current, at + 1)} />
        </div>
      ) : null}
    </section>
  );
}

function Videos({ items, onOpen }: { items: Array<{ r: PublicReview; url: string }>; onOpen: (url: string, name: string) => void }) {
  const rail = useRef<HTMLDivElement>(null);
  const move = (dir: 1 | -1) => rail.current?.scrollBy({ left: dir * rail.current.clientWidth * 0.8, behavior: "smooth" });
  return (
    <section className="rv-sec rv-white" aria-labelledby="rv-v-h">
      <div className="lp-wrap rv-head">
        <h2 id="rv-v-h">Watch them open their album</h2>
        <p>
          <span className="rv-desk">Unboxing videos sent by our customers. Tap to play.</span>
          <span className="rv-mob">Unboxing videos from our customers. Tap to play.</span>
        </p>
      </div>
      <div className="lp-wrap">
        <div ref={rail} className="rv-videos">
          {items.map(({ r, url }, k) => (
            <button key={`${r.id}-${k}`} type="button" className="rv-video" onClick={() => onOpen(url, r.name)} aria-label={`Play the video from ${r.name}`}>
              {/* the first frame as the picture; muted and never played here */}
              <video src={`${url}#t=0.1`} muted playsInline preload="metadata" aria-hidden="true" tabIndex={-1} />
              <span className="rv-play" aria-hidden="true">
                <Play size={18} fill="currentColor" />
              </span>
              <span className="rv-video-cap">
                <b>{r.name}</b>
                <Stars n={r.rating} size={12} />
              </span>
            </button>
          ))}
        </div>
        {items.length > 4 ? (
          <div className="rv-rail-foot rv-desk-flex">
            <RailButtons label="videos" atStart={false} atEnd={false} onPrev={() => move(-1)} onNext={() => move(1)} />
          </div>
        ) : null}
      </div>
    </section>
  );
}

function Pictures({ items, onOpen }: { items: Array<{ r: PublicReview; m: PublicReview["media"][number] }>; onOpen: (url: string, name: string) => void }) {
  const [shown, setShown] = useState(8);
  return (
    <section className="rv-sec" aria-labelledby="rv-p-h">
      <div className="lp-wrap rv-head">
        <h2 id="rv-p-h">Albums in their homes</h2>
        <p>
          <span className="rv-desk">Photos our customers took of their album. Tap any photo to see it bigger.</span>
          <span className="rv-mob">Photos our customers took of their album. Tap to see bigger.</span>
        </p>
      </div>
      <div className="lp-wrap">
        <div className="rv-pics">
          {items.slice(0, shown).map(({ r, m }) => (
            <article key={r.id} className="rv-pic">
              <button type="button" onClick={() => onOpen(m.url, r.name)} aria-label={`See the photo from ${r.name} bigger`}>
                <img src={m.thumbUrl} alt={`${r.name}'s album`} loading="lazy" width={m.w} height={m.h} />
              </button>
              <div className="rv-pic-txt">
                <div>
                  <b>{r.name}</b>
                  <Stars n={r.rating} size={13} />
                </div>
                <p>“{r.body}”</p>
              </div>
            </article>
          ))}
        </div>
        {items.length > shown ? (
          <div className="rv-more">
            <button type="button" className="rv-btn rv-btn-line" onClick={() => setShown((n) => n + 8)}>
              See more photos
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

/* ── the page ──────────────────────────────────────────────────── */

export default function ReviewPage() {
  const { data } = useQuery<PublicReview[]>({ queryKey: ["/api/reviews"], staleTime: 60_000 });
  const reviews = data ?? [];
  const videos = reviews.flatMap((r) => r.media.filter((m) => m.kind === "video").map((m) => ({ r, url: m.url })));
  const pictures = reviews.flatMap((r) => {
    const m = r.media.find((x) => x.kind === "image");
    return m ? [{ r, m }] : [];
  });
  const [sent, setSent] = useState(false);
  const [viewer, setViewer] = useState<{ kind: ReviewMediaKind; url: string; name: string } | null>(null);
  const [active, setActive] = useState<"leave" | "reviews">("leave");
  const [pastHero, setPastHero] = useState(false);
  const hero = useRef<HTMLElement>(null);

  // the pinned bar appears once the hero has gone; the switch lights the section in view
  useEffect(() => {
    const h = hero.current;
    if (!h) return;
    const io = new IntersectionObserver(([e]) => setPastHero(!e.isIntersecting), { rootMargin: "-80px 0px 0px 0px" });
    io.observe(h);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    const onScroll = () => {
      const t = document.getElementById("reviews");
      setActive(t && t.getBoundingClientRect().top < window.innerHeight * 0.5 ? "reviews" : "leave");
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [reviews.length]);
  // arriving at /review#reviews (Instagram) once the reviews have loaded
  useEffect(() => {
    if (location.hash === "#reviews" && reviews.length) document.getElementById("reviews")?.scrollIntoView({ block: "start" });
  }, [reviews.length]);
  useEffect(() => {
    document.title = "Reviews | TrueKeeps";
  }, []);

  const hasReviews = reviews.length > 0;
  return (
    <div className="lp rv-page">
      <Nav />
      <div className={"rv-bar" + (pastHero ? " show" : "")} aria-hidden={!pastHero}>
        <div className="lp-wrap">
          <b>Reviews</b>
          <SectionSwitch active={active} hasReviews={hasReviews} />
        </div>
      </div>

      <main>
        <section ref={hero} className="rv-hero" id="leave" aria-labelledby="rv-h">
          <div className="lp-wrap rv-hero-in">
            <div className="rv-hero-copy">
              <h1 id="rv-h">Got your album? Tell us how it feels.</h1>
              <p>Your review helps others make their album with us. It takes less than a minute.</p>
              <ul className="rv-bullets rv-desk">
                <li>
                  <Flower size={18} /> Write a few lines
                </li>
                <li>
                  <Flower size={18} /> Add a photo or your unboxing video
                </li>
                <li>
                  <Flower size={18} /> Use your name or stay anonymous
                </li>
              </ul>
              <SectionSwitch active={active} hasReviews={hasReviews} className="rv-mob-flex" />
            </div>
            {sent ? <Thanks onAnother={() => setSent(false)} /> : <ReviewForm onSent={() => setSent(true)} />}
          </div>
        </section>

        {hasReviews ? <Testimonials reviews={reviews} /> : null}
        {videos.length ? <Videos items={videos} onOpen={(url, name) => setViewer({ kind: "video", url, name })} /> : null}
        {pictures.length ? <Pictures items={pictures} onOpen={(url, name) => setViewer({ kind: "image", url, name })} /> : null}

        <section className="rv-close" aria-labelledby="rv-c-h">
          <div className="lp-wrap">
            <h2 id="rv-c-h">Your photos deserve more than a phone.</h2>
            <p>Make a printed album online, in minutes.</p>
            <a className="rv-btn rv-btn-rose" href={BUILDER_PATH}>
              Make my book
            </a>
          </div>
        </section>
      </main>
      <Footer />
      {viewer ? <Viewer item={viewer} onClose={() => setViewer(null)} /> : null}
    </div>
  );
}

