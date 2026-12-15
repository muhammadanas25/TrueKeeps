/**
 * Book builder — book rendering: photo tiles, page layouts, covers,
 * the closed mini book, and the 3-D flip book.
 *
 * Ported from the design-system prototype (`book_builder/book.jsx`) and
 * typed, with one product adaptation: `Ph` renders the REAL uploaded
 * photo (`photo.url`, a data URL) when present and falls back to the
 * brand-striped labelled placeholder otherwise — so the same page
 * components serve both the prototype look and real user books.
 *
 * The 3-D flip book (Book3D) works on one invariant:
 *   pos = 0 → closed (cover visible on the right)
 *   pos = k → spread k−1 open
 * A turn renders a single animating "sheet" (front/back faces) between
 * two static page stacks, commits `pos` on transition end, and has
 * timer fallbacks so a missed transitionend can never wedge the book.
 */

import { memo, useEffect, useId, useRef, useState, type CSSProperties, type MutableRefObject, type ReactNode } from "react";
import { GripVertical, ImageOff } from "lucide-react";
import { PATTERN_COVER_UNITS, PATTERN_PLATE, patternById } from "@shared/patterns";
import {
  DEFAULT_FRAMING,
  LINE_MAX,
  TITLE_MAX,
  captionable,
  LAYOUT_SLOTS,
  placement,
  signatureFor,
  themeById,
  type BookPage,
  type BookTheme,
  type BuilderPhoto,
  type CoverStyleId,
  type Occasion,
  type PageFrame,
  type PageLayoutId,
  type Placement,
  type Spread,
} from "./data";
import { clampTilt, slotAspect, tiltCover } from "./print";
import { contrastRatio, deriveTheme } from "./palette";
import { LOGO_PATHS, LOGO_VIEWBOX } from "@shared/logo";
import { BACK_LOGO_W_IN, BACK_MARGIN_IN, BACK_QR_IN, BACK_TRIM_IN, LOGO_INDIGO, QR_PATHS, QR_TILE_PAD_IN, QR_VIEWBOX } from "@shared/back-cover";
import { lookClasses, usePageLook } from "./looks";
import { CoverWords } from "./CoverWords";
import { MINIMAL_PHOTO } from "@shared/cover-layout";
import { SlotHit } from "./reframe";
import { hasImage, photoSources, type PhotoVariant } from "./upload/previews";
import { effectiveFilter } from "@shared/photo-filters";
import { photoFilterCss, vignetteStyle } from "./photo-filter";

/* ── Photo tile ─────────────────────────────────────────────── */

/** tiny hex lighten/darken for stripe tint variation */
export function shiftColor(hex: string, amt: number): string {
  if (!amt) return hex;
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v + amt * 255)));
  const r = f(n >> 16);
  const g = f((n >> 8) & 255);
  const b = f(n & 255);
  return "#" + ((r << 16) | (g << 8) | b).toString(16).padStart(6, "0");
}

/**
 * Geometry for the quarter-turn wrapper: a box centred on the slot,
 * sized so that rotating it lands exactly on the slot.
 *
 * For a slot w×h (aspect a = w/h) and a 90°/270° turn, the wrapper is
 * laid out h wide by w tall — i.e. (100/a)% × (100·a)% of the slot,
 * since percentage width resolves against w and percentage height
 * against h. Offsetting each axis by half the overflow centres it, and
 * a centred rotation then maps h×w back onto w×h with no gap and no
 * overdraw. 180° needs no resize, only the centred rotation.
 */
function turnBox(turn: Placement["turn"], aspect: number): CSSProperties {
  const rotate = { transform: `rotate(${turn}deg)`, transformOrigin: "50% 50%" };
  if (turn !== 90 && turn !== 270) return rotate;
  // A non-finite or zero aspect can only come from a bad call site;
  // falling back to square keeps the photo on screen instead of
  // collapsing it to nothing.
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const w = 100 / a;
  const h = 100 * a;
  return { ...rotate, left: `${(100 - w) / 2}%`, top: `${(100 - h) / 2}%`, width: `${w}%`, height: `${h}%` };
}

/**
 * Ph — a photo slot. Real image when `photo.url` exists; otherwise the
 * design-system striped placeholder with the photo's label chip.
 *
 * Framing (`fx`/`fy`/`zoom`/`turn`) is applied here and ONLY here, so
 * every surface that shows a photo — the 3-D book, the customize
 * spread, the mini book, the cover, the upload grid — reframes
 * identically and for free. The CSS is chosen so the photo can never
 * distort:
 *
 *   object-fit: cover        (in builder.css) never changes the aspect
 *                            ratio; it scales to fill and crops the
 *                            overflow
 *   object-position fx% fy%  aligns the image's (fx,fy) point with the
 *                            box's (fx,fy) point — which the CSS spec
 *                            guarantees keeps the box covered for any
 *                            fx,fy in [0,1]
 *   scale(zoom) about that   same origin, so the focal point stays
 *                            pinned under the zoom and coverage holds
 *                            for any zoom >= 1
 *
 * There is deliberately no `width`/`height` override and no non-uniform
 * scale anywhere in this path: stretching is not something we guard
 * against at runtime, it is something the render simply cannot express.
 *
 * A quarter turn cannot ride on the same transform, for two reasons.
 * Rotating about the focal origin translates the photo off the slot
 * (only a rotation about the CENTRE maps the box back onto itself), and
 * a 90° turn of a box fitted to a w×h slot occupies h×w, which does not
 * cover that slot unless it is w×h square. So a turn gets its own
 * wrapper element, pre-sized to the TRANSPOSED slot and rotated about
 * its centre: it lands back on the slot exactly, and the photo inside
 * was cover-fitted to the box it actually fills, so the turn costs no
 * resolution at all. `slotAspect` is how the wrapper learns the shape it
 * has to transpose — passed down rather than measured, because `Ph`
 * returns early on a missing photo and so cannot hold hooks.
 */
export function Ph({
  photo,
  theme,
  className = "",
  showLabel = true,
  placement,
  slotAspect = 1,
  variant = "display",
}: {
  photo: BuilderPhoto | undefined | null;
  theme?: BookTheme;
  className?: string;
  showLabel?: boolean;
  /** how this photo sits in its slot; omitted = centred and unzoomed */
  placement?: Placement | null;
  /** printed w/h of the slot this tile fills; only read when turned */
  slotAspect?: number;
  /** `thumb` for grids and strips: 200 display copies would exhaust a phone's memory */
  variant?: PhotoVariant;
}) {
  if (!photo) return null;
  // The striped tile is the fallback for BOTH "no image yet" and "the
  // image failed to load". Built here, once, so the loaded path can hand
  // it back on error without duplicating the markup.
  const stripes = <Stripes photo={photo} theme={theme} className={className} showLabel={showLabel} />;
  if (!hasImage(photo)) return stripes;
  return (
    <LoadedTile
      photo={photo}
      variant={variant}
      className={className}
      placement={placement}
      slotAspect={slotAspect}
      fallback={stripes}
    />
  );
}

/** Retries for a photo whose every source failed: 3 rounds, 4 s, 8 s and 12 s apart. */
const RETRY_ROUNDS = 3;
const RETRY_BASE_MS = 4000;

/**
 * The real photo. Split out of `Ph` purely so it can hold the one piece
 * of state `Ph` cannot: whether the image 404'd. A dropped media file
 * used to render as an empty frame with no explanation, which reads as
 * a design choice rather than a fault — so a failure now falls back to
 * the same labelled placeholder an un-uploaded photo gets. An older book's
 * lighter copy may not exist, so each candidate in turn gets a chance first.
 */
function LoadedTile({
  photo,
  variant,
  className,
  placement,
  slotAspect = 1,
  fallback,
}: {
  photo: BuilderPhoto;
  variant: PhotoVariant;
  className: string;
  placement?: Placement | null;
  slotAspect?: number;
  fallback: JSX.Element;
}) {
  const sources = photoSources(photo, variant);
  const sourceKey = sources.join("|");
  // The photo's filter (ADR 040): its own, else the book's. A bare thumbnail
  // in a picker (no placement) shows the photo plain, as uploaded.
  const look = usePageLook();
  const filterId = effectiveFilter(placement?.filter, placement || variant !== "thumb" ? look.photoFilter : null);
  const [attempt, setAttempt] = useState(0);
  const [round, setRound] = useState(0);
  const imgRef = useRef<HTMLImageElement>(null);
  // A new src deserves a fresh attempt — otherwise replacing a missing
  // photo would keep showing the placeholder for the photo that worked.
  useEffect(() => {
    setAttempt(0);
    setRound(0);
  }, [sourceKey]);
  const failed = attempt >= sources.length;
  // A dropped connection (a phone between towers, a server restarting) fails
  // every candidate at once. Try the whole list again a few times, a little
  // later each time, instead of leaving a placeholder until the page reloads.
  useEffect(() => {
    if (!failed || round >= RETRY_ROUNDS) return;
    const t = window.setTimeout(() => {
      setRound((r) => r + 1);
      setAttempt(0);
    }, RETRY_BASE_MS * (round + 1));
    return () => window.clearTimeout(t);
  }, [failed, round]);
  // An image can fail before React's onError is listening (a cached failure,
  // a response cut off mid-way). It then sits "complete" with no pixels and the
  // browser paints its alt text over the page, so check once it's mounted.
  useEffect(() => {
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth === 0) setAttempt((a) => a + 1);
  }, [attempt, round, sourceKey]);
  if (failed) return fallback;
  const { fx, fy, zoom, turn, tilt } = { ...DEFAULT_FRAMING, ...(placement ?? {}) };
  // Guard against a corrupt/old draft rather than trusting the type:
  // a NaN here would blank the photo with no clue why.
  const px = Number.isFinite(fx) ? Math.min(1, Math.max(0, fx)) * 100 : 50;
  const py = Number.isFinite(fy) ? Math.min(1, Math.max(0, fy)) * 100 : 50;
  const z = Number.isFinite(zoom) ? Math.max(1, zoom) : 1;
  const img = (
    <img
      ref={imgRef}
      key={round}
      src={sources[attempt]}
      // decorative: the label is an occasion caption idea ("the send-off"), not
      // a description, and a broken image would paint it across the page
      alt=""
      draggable={false}
      decoding="async"
      onError={() => setAttempt((a) => a + 1)}
      style={{
        objectPosition: `${px}% ${py}%`,
        ...(z !== 1 ? { transform: `scale(${z})`, transformOrigin: `${px}% ${py}%` } : null),
        filter: photoFilterCss(filterId),
      }}
    />
  );
  // the vignette sits on the frame, over the photo however it is turned or straightened, as the print draws it
  const vig = vignetteStyle(filterId);
  const turned = turn ? <div className="bb-ph-turn" style={turnBox(turn, slotAspect)}>{img}</div> : img;
  /**
   * Straightening rides on its own wrapper, OUTSIDE the turn wrapper,
   * for the same reason the turn has one: only a rotation about the
   * centre maps a box back onto itself, and `scale(zoom)` is anchored
   * to the focal point, so the two cannot share a transform.
   *
   * The wrapper is inset to the slot exactly, then rotated and scaled
   * up by `tiltCover` about its centre. That scale is the whole safety
   * argument — it is the smallest factor that guarantees the rotated
   * wrapper still contains the slot, so no corner of page background
   * can appear no matter the angle. Everything inside it is unchanged:
   * the wrapper has the slot's own aspect ratio, so `turnBox` transposes
   * against the same number it always did, and the photo still meets
   * its box with plain `object-fit: cover`.
   */
  const deg = clampTilt(tilt);
  return (
    <div className={"bb-ph has-img " + className}>
      {deg ? (
        <div
          className="bb-ph-tilt"
          style={{ transform: `rotate(${deg}deg) scale(${tiltCover(deg, slotAspect)})` }}
        >
          {turned}
        </div>
      ) : (
        turned
      )}
      {vig ? <i className="bb-ph-vig" style={vig} aria-hidden="true" /> : null}
    </div>
  );
}

/**
 * The brand-striped tile. It stands in for a photo whose image is not
 * there — not uploaded yet, lost, or failing to load right now (the loaded
 * tile retries by itself). When the tile is labelled (a real page, not a
 * layout wireframe) it says "Photo didn't load", because a silent stripe
 * reads as a design flourish. It never shows the photo's caption idea: a
 * caption-looking word where a photo should be read as a bug (2026-11-26).
 */
function Stripes({
  photo,
  theme,
  className,
  showLabel,
}: {
  photo: BuilderPhoto;
  theme?: BookTheme;
  className: string;
  showLabel: boolean;
}) {
  const t = theme ?? themeById("ivory");
  const mix = [0, 0.06, -0.05][photo.shade ?? 0];
  const a = shiftColor(t.stripeA, mix);
  const b = shiftColor(t.stripeB, mix);
  // `t.dark`, not `t.id === "cobalt"` — with page colours on, any theme
  // can be sitting on a dark page, and the label has to invert with it.
  const dark = t.dark;
  return (
    <div className={"bb-ph " + (dark ? "dark " : "") + className} style={{ "--ph-a": a, "--ph-b": b } as CSSProperties}>
      {showLabel ? (
        <small>
          <ImageOff size={11} style={{ verticalAlign: "-1.5px", marginRight: 4 }} />
          Photo didn't load
        </small>
      ) : null}
    </div>
  );
}

/* ── Inner page ─────────────────────────────────────────────── */

/**
 * Inline-editable text printed on a page (editor v2 only).
 *
 * Uncontrolled contentEditable: the DOM owns the text while focused and
 * we commit once, on blur (Enter blurs, Escape cancels). Writing the
 * value back on every keystroke would move the caret to the start.
 * Pointer events stop here so tapping text never selects the photo
 * underneath or starts a page swipe.
 */
function Editable({
  value,
  placeholder,
  onCommit,
  maxLength = 120,
}: {
  value: string;
  placeholder: string;
  onCommit: (v: string) => void;
  maxLength?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && document.activeElement !== el) el.textContent = value;
  }, [value]);
  return (
    <span
      ref={ref}
      className="bb-editable"
      contentEditable
      suppressContentEditableWarning
      role="textbox"
      aria-label={placeholder}
      data-ph={placeholder}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === "Escape") {
          e.currentTarget.textContent = value;
          e.currentTarget.blur();
        }
      }}
      onBlur={(e) => {
        const v = (e.currentTarget.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, maxLength);
        if (v !== value) onCommit(v);
      }}
    />
  );
}

/**
 * Memoised, because a drag commits a new framing on every pointer move
 * and the customize screen re-renders the whole thumbnail rail each
 * time. Every prop here is either a primitive or a stable reference —
 * `photos` is the state array, `theme`/`occasion` are singletons from
 * their lookup tables, and a page object's identity changes only when
 * that page is edited — so the rail re-renders exactly the one thumb
 * that actually moved.
 */
function PageFaceImpl({
  page,
  photos,
  theme,
  title,
  occasion,
  onSlotClick,
  onSlotFrame,
  focusSlot,
  dnd,
  renderSlotOverlay,
}: {
  page: BookPage | null | undefined;
  photos: BuilderPhoto[];
  theme: BookTheme;
  title: string;
  occasion: Occasion;
  /** when provided, photo slots become draggable, tappable hit targets */
  onSlotClick?: (slotIdx: number) => void;
  /** live framing updates from a drag; required for panning to do anything */
  onSlotFrame?: (slotIdx: number, patch: Pick<Placement, "fx" | "fy">) => void;
  /** which slot currently owns the reframe bar */
  focusSlot?: number | null;
  /**
   * Drag-and-drop wiring, when this page is on the customize spread.
   *
   * Native HTML5 drag is used rather than the pointer-based scheme the
   * rest of the screen uses, and for one reason: the slot's pointer
   * events are already spoken for by panning, which is the gesture
   * people reach for a hundred times more often. Dragging a photo OUT of
   * a slot therefore starts from a small grab handle, and dropping onto
   * one is a separate event stream that cannot be confused with a pan.
   */
  dnd?: {
    /** encode what is being dragged, for the receiving slot to read */
    onDragStart: (slotIdx: number, e: React.DragEvent) => void;
    onDropOnSlot: (slotIdx: number, e: React.DragEvent) => void;
    /** true while something droppable is in flight, so slots can light up */
    active: boolean;
    /** the slot currently under the cursor, or null */
    over: number | null;
    onDragOverSlot: (slotIdx: number | null) => void;
  };
  /**
   * Editor v2: draw an interaction layer over each photo (selection,
   * crop gestures, drop target). Replaces the classic SlotHit drag-to-pan,
   * which the v2 editor deliberately does NOT want — there a one-finger
   * drag on a photo has to stay free for swiping to the next page.
   */
  renderSlotOverlay?: (slotIdx: number, photo: BuilderPhoto, placement: Placement, aspect: number) => ReactNode;
}) {
  // Hooks first: the early return below must not change the hook count.
  const look = usePageLook();
  if (!page) return <div className={"bb-page" + lookClasses(look)} style={{ background: theme.page }}></div>;
  // "This spread" colour scope: a page may carry its own paper colour.
  if (page.bg) theme = deriveTheme(theme, page.bg);
  const lc = lookClasses(look);
  const at = (i: number) => page.slots[i] ?? null;
  const ph = (i: number) => {
    const s = at(i);
    return s ? photos.find((p) => p.id === s.photoId) : undefined;
  };

  // A slot is either a plain tile, or (in customize mode) a tile with a
  // full-cover "Swap photo" button layered on top.
  // Printed shape of each slot, so a turned photo knows what box it has
  // to land back on. Comes from print.ts (which transcribes builder.css)
  // rather than from measuring the DOM, so it is identical in the 72px
  // rail thumbnail and on the press.
  // The page itself, not its layout id: a grid page's slot sizes live on it.
  const aspect = (i: number) => slotAspect(page, i);

  const slot = (i: number, cls?: string) => {
    const photo = ph(i);
    if (!photo) return null;
    if (renderSlotOverlay)
      return (
        <div
          key={i}
          className={"bb-slot-wrap bb-slot-v2 " + (cls || "")}
          style={{ position: cls ? "absolute" : "relative", flex: cls ? undefined : 1, minHeight: 0, display: "flex" }}
        >
          <Ph photo={photo} theme={theme} placement={at(i)} slotAspect={aspect(i)} />
          {renderSlotOverlay(i, photo, at(i) ?? placement(photo.id), aspect(i))}
        </div>
      );
    if (!onSlotClick)
      return <Ph key={i} photo={photo} theme={theme} className={cls || ""} placement={at(i)} slotAspect={aspect(i)} />;
    return (
      <div
        key={i}
        className={
          "bb-slot-wrap " + (cls || "") + (dnd?.active ? " dnd" : "") + (dnd?.over === i ? " dnd-over" : "")
        }
        style={{ position: cls ? "absolute" : "relative", flex: cls ? undefined : 1, minHeight: 0, display: "flex" }}
        onDragOver={
          dnd
            ? (e) => {
                // preventDefault is what makes an element a drop target at
                // all; without it the browser refuses the drop silently.
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = "move";
                if (dnd.over !== i) dnd.onDragOverSlot(i);
              }
            : undefined
        }
        onDrop={
          dnd
            ? (e) => {
                e.preventDefault();
                e.stopPropagation();
                dnd.onDropOnSlot(i, e);
              }
            : undefined
        }
      >
        <Ph photo={photo} theme={theme} placement={at(i)} slotAspect={aspect(i)} />
        <SlotHit
          photo={photo}
          placement={at(i) ?? placement(photo.id)}
          focused={focusSlot === i}
          slotAspect={aspect(i)}
          onTap={() => onSlotClick(i)}
          onFrame={(patch) => onSlotFrame && onSlotFrame(i, patch)}
        />
        {/* The move handle. Small, corner-anchored and only visible on
            hover or focus, because the slot's main gesture is panning
            and a large permanent grip would invite the wrong one. */}
        {dnd ? (
          <span
            className="bb-slot-grab"
            draggable
            onDragStart={(e) => dnd.onDragStart(i, e)}
            onDragEnd={() => dnd.onDragOverSlot(null)}
            title="Drag to another slot"
            aria-hidden="true"
          >
            <GripVertical size={13} />
          </span>
        ) : null}
      </div>
    );
  };

  const base: CSSProperties = { background: theme.page, color: theme.ink };
  const editing = Boolean(look.onEditCaption);
  /**
   * The caption element. Hidden entirely when captions are switched off
   * (not merely emptied — an empty caption still takes height and would
   * change the slot size print.ts quotes). In the editor an empty
   * caption shows a placeholder so it can be typed into in place.
   */
  const caption = (wrapScrim = false) => {
    if (look.captionsHidden) return null;
    if (!page.caption && !editing) return null;
    // no empty "Add a caption" on a page with no room for one (captionable)
    if (!page.caption && !captionable(page)) return null;
    const text = editing ? (
      <Editable value={page.caption} placeholder="Add a caption" onCommit={(v) => look.onEditCaption!(page.id, v)} />
    ) : (
      page.caption
    );
    return (
      <div className={"bb-page-caption" + (!page.caption ? " is-empty" : "")} style={wrapScrim ? { color: theme.ink } : undefined}>
        {wrapScrim ? <span style={{ "--scrim": theme.scrim } as CSSProperties}>{text}</span> : text}
      </div>
    );
  };
  if (page.layout === "title") {
    const sub = look.subtitle ?? occasion.subtitle;
    return (
      <div className={"bb-page bb-page-title" + lc} style={base}>
        <div className="t">
          {look.onEditTitle ? <Editable value={title} placeholder="Book title" maxLength={TITLE_MAX} onCommit={(v) => v && look.onEditTitle!(v)} /> : title}
        </div>
        <div className="rule" style={{ background: theme.accent }}></div>
        <div className="s">
          {look.onEditSubtitle ? <Editable value={sub} placeholder="Add a date or a line" maxLength={LINE_MAX} onCommit={(v) => look.onEditSubtitle!(v)} /> : sub}
        </div>
      </div>
    );
  }
  if (page.layout === "full") {
    return (
      <div className={"bb-page bb-page-full" + lc} style={base}>
        {onSlotClick || renderSlotOverlay ? slot(0) : <Ph photo={ph(0)} theme={theme} placement={at(0)} slotAspect={aspect(0)} />}
        {caption(true)}
      </div>
    );
  }
  if (page.layout === "duo") {
    return (
      <div className={"bb-page bb-page-duo" + lc} style={base}>
        {slot(0)}
        {slot(1)}
        {caption()}
      </div>
    );
  }
  if (page.layout === "duo-side") {
    return (
      <div className={"bb-page bb-page-duo-side" + lc} style={base}>
        {slot(0)}
        {slot(1)}
        {caption()}
      </div>
    );
  }
  if (page.layout === "trio-strip") {
    return (
      <div className={"bb-page bb-page-trio-strip" + lc} style={base}>
        {slot(0)}
        {slot(1)}
        {slot(2)}
        {caption()}
      </div>
    );
  }
  if (page.layout === "grid") {
    /*
     * A page laid out by the engine (arrange.ts): every slot is placed at
     * the rectangle stored on the page, so the preview, the editors and the
     * print files all draw the same thing. A caption sits in the band at the
     * foot that setCaption made room for (captionFrames, editor-v2/book-ops.ts);
     * there's no empty placeholder, because until it has words the photos
     * fill that band. Captions are added from the Text panel.
     */
    const frames = page.frames ?? [];
    const words = page.caption.trim() && !look.captionsHidden;
    return (
      <div className={"bb-page bb-page-grid" + lc} style={base}>
        {frames.map((f, i) => {
          const bleed = f.w >= 0.999 && f.h >= 0.999;
          return (
            <div
              key={i}
              className={"bb-grid-cell" + (bleed ? " bleed" : "")}
              style={{ left: f.x * 100 + "%", top: f.y * 100 + "%", width: f.w * 100 + "%", height: f.h * 100 + "%" }}
            >
              {slot(i)}
            </div>
          );
        })}
        {words ? <div className="bb-page-caption bb-grid-caption">{editing ? <Editable value={page.caption} placeholder="Add a caption" onCommit={(v) => look.onEditCaption!(page.id, v)} /> : page.caption}</div> : null}
      </div>
    );
  }
  if (page.layout === "collage") {
    // `mirror` only flips WHERE the tiles sit (a CSS class, see
    // .bb-mirror). Flipping the page with scaleX would reverse every
    // face and every sign in the photos themselves.
    return (
      <div className={"bb-page bb-page-collage" + (page.mirror ? " bb-mirror" : "") + lc} style={base}>
        {slot(0, "c0")}
        {slot(1, "c1")}
        {slot(2, "c2")}
      </div>
    );
  }
  // single (framed)
  return (
    <div className={"bb-page bb-page-single" + lc} style={base}>
      {slot(0)}
      {page.caption ? <div className="bb-page-caption">{page.caption}</div> : null}
    </div>
  );
}

export const PageFace = memo(PageFaceImpl);

/**
 * The layout pictures' colours: one fixed set, whatever the album's look
 * (owner, 2026-11-26: the pictures changed colour with the look, so the same
 * layout looked different from album to album). White page, grey photos, and
 * the selected one in a soft Indigo. They used to be mixed from the look's page and
 * ink so they stayed visible on the dark papers; a fixed white page is
 * visible on every background these pickers sit on.
 */
const WIRE_STYLE = {
  background: "#FFFFFF",
  "--wire-edge": "rgba(42, 30, 92, 0.14)",
  "--wire-tile": "#C9C6D3",
  "--wire-accent": "#8F89AB", // Indigo at about 50% on white, as the selected wire looked on the default look
} as CSSProperties;

/**
 * A tiny wireframe of one layout, for the picker.
 *
 * It is built from the REAL page classes — same `.bb-page`, same
 * `.bb-page-duo`, same `c0/c1/c2` — with `--pw` turned down to thumbnail
 * size and the tiles flattened to grey. That is the whole point: a
 * hand-drawn SVG icon set would be four lines of markup cheaper and
 * would start lying the first time anyone nudged a collage tile. This
 * cannot drift, because it IS the layout.
 *
 * Nobody reads "Framed". Everybody recognises the shape.
 */
export function LayoutWire({ id, mirror }: { id: PageLayoutId; mirror?: boolean }) {
  const tiles = LAYOUT_SLOTS[id];
  const collage = id === "collage";
  return (
    <span className={"bb-wire bb-page bb-page-" + id + (collage && mirror ? " bb-mirror" : "")} style={WIRE_STYLE} aria-hidden="true">
      {Array.from({ length: tiles }, (_, i) => (
        <span key={i} className={"bb-ph" + (collage ? " c" + i : "")} />
      ))}
    </span>
  );
}

/**
 * The wireframe of a "grid" page (laid out by the engine), for the layout
 * pickers: the page's own rectangles, drawn with the same wire colours as
 * LayoutWire so the two sit side by side.
 */
export function GridWire({ frames }: { frames: PageFrame[] }) {
  return (
    <span className="bb-wire bb-page bb-page-grid" style={WIRE_STYLE} aria-hidden="true">
      {frames.map((f, i) => (
        <span
          key={i}
          className="bb-ph"
          style={{ position: "absolute", left: f.x * 100 + "%", top: f.y * 100 + "%", width: f.w * 100 + "%", height: f.h * 100 + "%", borderRadius: 1 }}
        />
      ))}
    </span>
  );
}

/* ── Front cover ────────────────────────────────────────────── */

export function CoverFace({
  theme,
  coverStyle,
  title,
  occasion,
  photos,
  editable,
  onTitle,
}: {
  theme: BookTheme;
  coverStyle: CoverStyleId;
  title: string;
  occasion: Occasion;
  photos: BuilderPhoto[];
  /** contentEditable title, committed on blur (Enter blurs) */
  editable?: boolean;
  onTitle?: (title: string) => void;
}) {
  // The cover photo comes from the look (the customer's choice or ours); a
  // renderer outside the builder's provider falls back to the first photo.
  const coverLook = usePageLook();
  const chosen = (coverLook.coverPhotoId && photos.find((p) => p.id === coverLook.coverPhotoId)) || photos[0];
  const photo: BuilderPhoto = chosen
    ? { ...chosen, label: hasImage(chosen) ? chosen.label : "your cover photo" }
    : { id: "c", label: "your cover photo", shade: 0 };
  const titleEl = editable ? (
    <div
      key={title}
      className="bb-cover-title"
      contentEditable
      suppressContentEditableWarning
      spellCheck={false}
      onBlur={(e) => onTitle && onTitle((e.target as HTMLElement).textContent?.trim().slice(0, TITLE_MAX) || title)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          (e.target as HTMLElement).blur();
        }
      }}
    >
      {title}
    </div>
  ) : (
    <div className="bb-cover-title">{title}</div>
  );
  const look = usePageLook();
  const lc = lookClasses(look);
  // the editor's framing of the cover photo, only for the photo it was made for (CoverAdjust.tsx)
  const coverPlacement = look.coverFrame && look.coverFrame.photoId === photo.id ? look.coverFrame : null;
  // a pattern's SVG id must be unique on the page: several covers can show at once
  const patternUid = useId().replace(/:/g, "");
  const date = look.subtitle ?? occasion.subtitle;
  const sub = <div className="bb-cover-sub">{date}</div>;
  const base: CSSProperties = { background: theme.page, color: theme.ink };
  // the cover spec's text styles: words placed by the print's own layout (CoverWords.tsx)
  const words = (kind: "minimal" | "text") => (
    <CoverWords kind={kind} fontId={look.fontId} title={title} date={date} onTitle={editable ? onTitle : undefined} titleMax={TITLE_MAX} />
  );

  if (coverStyle === "classic") {
    // Minimal: the photo 8 x 6 in at (2, 1.25) in (upload.css), the words centred around 9.0 in
    return (
      <div className={"bb-cover bb-cover-classic" + lc} style={base}>
        <Ph photo={photo} theme={theme} showLabel={false} placement={coverPlacement} slotAspect={MINIMAL_PHOTO.w / MINIMAL_PHOTO.h} />
        {words("minimal")}
      </div>
    );
  }
  if (coverStyle === "moment") {
    // No words on purpose: the photo is the cover, 11 x 11 in inside a 0.5 in border (4.17%); the words go on the spine.
    return (
      <div className={"bb-cover bb-cover-moment" + lc} style={base}>
        <Ph photo={photo} theme={theme} showLabel={false} placement={coverPlacement} slotAspect={1} />
      </div>
    );
  }
  if (coverStyle === "signature") {
    const art = signatureFor(occasion.id);
    return (
      <div className={"bb-cover bb-cover-signature" + lc} style={{ background: art.ground, color: theme.ink }}>
        <div className="art" style={{ backgroundImage: art.pattern, backgroundSize: art.size }}></div>
        <div className="plate" style={{ background: theme.page }}>
          <Ph photo={photo} theme={theme} showLabel={false} />
          <div className="name">{art.name}</div>
          {titleEl}
        </div>
      </div>
    );
  }
  if (coverStyle === "pattern") {
    // the tile repeats across the cover; the plate's top edge is on the 61.8% line (shared/patterns.ts)
    const pat = patternById(look.coverPattern);
    const pid = "pat-" + pat.id + "-" + patternUid;
    const P = PATTERN_PLATE;
    return (
      <div className={"bb-cover bb-cover-pattern" + lc} style={{ background: pat.ground, color: pat.ink }}>
        <svg className="bb-cover-art" viewBox={`0 0 ${PATTERN_COVER_UNITS} ${PATTERN_COVER_UNITS}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <pattern id={pid} width={pat.tile} height={pat.tile} patternUnits="userSpaceOnUse">
              {pat.shapes.map((sh, i) =>
                sh.kind === "circle" ? (
                  <circle key={i} cx={sh.x} cy={sh.y} r={sh.r} fill={sh.fill} opacity={sh.opacity} />
                ) : (
                  <ellipse key={i} cx={sh.x} cy={sh.y} rx={sh.rx} ry={sh.ry} fill={sh.fill} opacity={sh.opacity} transform={`rotate(${sh.rotate} ${sh.x} ${sh.y})`} />
                ),
              )}
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${pid})`} />
        </svg>
        <div className="bb-cover-plate" style={{ left: P.x * 100 + "%", top: P.y * 100 + "%", width: P.w * 100 + "%", height: P.h * 100 + "%", background: pat.plate }}>
          {titleEl}
          {sub}
        </div>
      </div>
    );
  }
  if (coverStyle === "minimal") {
    // Just text: the words centred around 5.6 in
    return (
      <div className={"bb-cover bb-cover-minimal" + lc} style={base}>
        {words("text")}
      </div>
    );
  }
  if (coverStyle === "framed") {
    return (
      <div className={"bb-cover bb-cover-framed" + lc} style={base}>
        <Ph photo={photo} theme={theme} />
        <div className="bb-cover-text">
          {titleEl}
          {sub}
        </div>
      </div>
    );
  }
  if (coverStyle === "split") {
    return (
      <div className={"bb-cover bb-cover-split" + lc} style={base}>
        <Ph photo={photo} theme={theme} />
        <div className="bb-cover-text">
          {titleEl}
          {sub}
        </div>
      </div>
    );
  }
  // full-bleed photo + scrim text panel
  return (
    <div className={"bb-cover bb-cover-full" + lc} style={{ color: theme.ink }}>
      <Ph photo={photo} theme={theme} />
      <div className="bb-cover-text" style={{ background: theme.scrim }}>
        {titleEl}
        {sub}
      </div>
    </div>
  );
}

/* ── Mini closed book (reveal cards + order summary) ────────── */

export function MiniBook({
  theme,
  coverStyle,
  title,
  occasion,
  photos,
  size,
}: {
  theme: BookTheme;
  coverStyle: CoverStyleId;
  title: string;
  occasion: Occasion;
  photos: BuilderPhoto[];
  size?: number;
}) {
  return (
    <div
      className="bb-mini-book"
      style={(size ? { "--mini": size + "px", "--pw": size + "px" } : { "--pw": "168px" }) as unknown as CSSProperties}
    >
      <div className="bb-mini-inner">
        {/* A translucent black spine disappears into a dark page, so dark
            themes get an explicit shade of their own page instead. */}
        <div
          className="bb-mini-spine"
          style={{ background: theme.dark ? shiftColor(theme.page, -0.06) : "rgba(0,0,0,0.18)" }}
        ></div>
        <div className="bb-mini-pages"></div>
        <div className="bb-mini-cover">
          <CoverFace theme={theme} coverStyle={coverStyle} title={title} occasion={occasion} photos={photos} />
        </div>
      </div>
    </div>
  );
}

/* ── Back cover ─────────────────────────────────────────────── */

/**
 * The back cover as it prints (server/print/pdf.ts composeCover, page 2), in
 * the "Album Back Template" layout (owner, 2026-11-29; shared/back-cover.ts):
 * the page colour, or a pattern cover's ground, with the logo in the bottom
 * left and the QR to thetruekeeps.com in the bottom right, 0.5 in in from
 * the edges of the 12 in cover. Everything is placed in % of the cover, so it
 * scales with the preview. Colour follows the page: Indigo where it reads
 * (WCAG 4.5:1), white where it doesn't, and on a dark page the QR sits on a
 * white tile so a phone can read it. Shown as the last stop of the step 6
 * preview (owner, 2026-11-26).
 */
export function BackCoverFace({ theme, coverStyle }: { theme: BookTheme; coverStyle: CoverStyleId }) {
  const look = usePageLook();
  const ground = coverStyle === "pattern" ? patternById(look.coverPattern).ground : theme.page;
  const ink = contrastRatio(ground, LOGO_INDIGO) >= 4.5 ? LOGO_INDIGO : "#FFFFFF";
  const onTile = ink !== LOGO_INDIGO;
  const pct = (inches: number) => `${(inches / BACK_TRIM_IN) * 100}%`;
  const pad = onTile ? QR_TILE_PAD_IN : 0;
  return (
    <div className="bb-back-cover" style={{ background: ground }} role="img" aria-label="Back cover with the truekeeps logo and a QR code to our website">
      <svg
        className="bb-back-logo"
        viewBox={`0 0 ${LOGO_VIEWBOX.w} ${LOGO_VIEWBOX.h}`}
        style={{ left: pct(BACK_MARGIN_IN), bottom: pct(BACK_MARGIN_IN), width: pct(BACK_LOGO_W_IN) }}
        aria-hidden="true"
      >
        {LOGO_PATHS.map((d, k) => (
          <path key={k} d={d} fill={ink} />
        ))}
      </svg>
      {/* the tile, when there is one, grows outward: the QR itself stays put */}
      <span
        className={"bb-back-qr" + (onTile ? " is-tile" : "")}
        style={{ right: pct(BACK_MARGIN_IN - pad), bottom: pct(BACK_MARGIN_IN - pad), width: pct(BACK_QR_IN + 2 * pad), padding: pct(pad) }}
        aria-hidden="true"
      >
        <svg viewBox={`0 0 ${QR_VIEWBOX} ${QR_VIEWBOX}`}>
          {QR_PATHS.map((d, k) => (
            <path key={k} d={d} fill={onTile ? LOGO_INDIGO : ink} />
          ))}
        </svg>
      </span>
    </div>
  );
}

/* ── The 3-D flip book ──────────────────────────────────────── */

export interface Book3DApi {
  next: () => void;
  prev: () => void;
}

interface FlipAnim {
  /** which sheet index is turning */
  sheet: number;
  dir: "fwd" | "back";
  /** false while mounted at rest pose; true once the turn is kicked */
  go: boolean;
}

export function Book3D({
  spreads,
  pos,
  onPos,
  theme,
  coverStyle,
  title,
  occasion,
  photos,
  editableTitle,
  onTitle,
  apiRef,
}: {
  spreads: Spread[];
  pos: number;
  onPos: (pos: number) => void;
  theme: BookTheme;
  coverStyle: CoverStyleId;
  title: string;
  occasion: Occasion;
  photos: BuilderPhoto[];
  editableTitle?: boolean;
  onTitle?: (title: string) => void;
  /** exposes next()/prev() to parent arrow buttons */
  apiRef?: MutableRefObject<Book3DApi | null>;
}) {
  const [anim, setAnim] = useState<FlipAnim | null>(null);
  const animRef = useRef<FlipAnim | null>(null);
  const n = spreads.length;
  // the last stop: the book turned over, its back cover (owner, 2026-11-26)
  const last = n + 1;

  // content helpers — what's on each face at a given position
  const rightContent = (p: number) => {
    if (p === 0)
      return (
        <CoverFace theme={theme} coverStyle={coverStyle} title={title} occasion={occasion} photos={photos} editable={!!editableTitle && !anim} onTitle={onTitle} />
      );
    const s = spreads[p - 1];
    return <PageFace page={s && s.right} photos={photos} theme={theme} title={title} occasion={occasion} />;
  };
  const leftContent = (p: number) => {
    if (p === 0) return null;
    if (p === last) return <BackCoverFace theme={theme} coverStyle={coverStyle} />;
    const s = spreads[p - 1];
    return <PageFace page={s && s.left} photos={photos} theme={theme} title={title} occasion={occasion} />;
  };

  const finish = () => {
    if (!animRef.current) return;
    const target = animRef.current.dir === "fwd" ? pos + 1 : pos - 1;
    animRef.current = null;
    setAnim(null);
    onPos(target);
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;

  const start = (a: FlipAnim) => {
    animRef.current = a;
    setAnim(a);
    // kick the transition on a timer (not rAF — rAF may never fire in headless captures)
    setTimeout(() => {
      if (animRef.current === a) setAnim({ ...a, go: true });
    }, 20);
    // safety: if transitionend never fires, commit anyway
    setTimeout(() => {
      if (animRef.current && animRef.current.sheet === a.sheet) finishRef.current();
    }, 850);
  };
  const next = () => {
    if (animRef.current || pos >= last) return;
    start({ sheet: pos, dir: "fwd", go: false });
  };
  const prev = () => {
    if (animRef.current || pos <= 0) return;
    start({ sheet: pos - 1, dir: "back", go: false });
  };

  // expose next/prev for parent arrow buttons (kept fresh every render)
  useEffect(() => {
    if (apiRef) apiRef.current = { next, prev };
  });

  // swipe / drag to turn
  const downX = useRef<number | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    downX.current = e.clientX;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (downX.current == null) return;
    const dx = e.clientX - downX.current;
    downX.current = null;
    if (dx < -40) next();
    else if (dx > 40) prev();
  };

  // visible static faces during animation
  const statLeftPos = anim ? (anim.dir === "fwd" ? pos : pos - 1) : pos;
  const statRightPos = anim ? (anim.dir === "fwd" ? pos + 1 : pos) : pos;
  const closed = pos === 0 && !anim;
  const closedBack = pos === last && !anim;
  const edgeW = (p: number, total: number) => Math.max(2, Math.round((8 * p) / Math.max(1, total)));

  return (
    <div className={"bb-book" + (closed ? " closed" : "") + (closedBack ? " closed-back" : "")} onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
      <div className="bb-book-shadow"></div>
      {/* static left */}
      {statLeftPos > 0 ? (
        <div className="bb-static left" style={{ background: theme.page }}>
          {leftContent(statLeftPos)}
          {statLeftPos === last ? null : <div className="bb-edges-l" style={{ "--edge": edgeW(statLeftPos, n + 1) + "px" } as CSSProperties}></div>}
        </div>
      ) : null}
      {/* static right */}
      {statRightPos <= n ? (
        <div className="bb-static right" style={{ background: theme.page }}>
          {rightContent(statRightPos)}
          <div className="bb-edges-r" style={{ "--edge": edgeW(n + 1 - statRightPos, n + 1) + "px" } as CSSProperties}></div>
        </div>
      ) : null}
      {/* animating sheet */}
      {anim ? (
        <div
          className={"bb-sheet" + ((anim.dir === "fwd" && anim.go) || (anim.dir === "back" && !anim.go) ? " flipped" : "")}
          onTransitionEnd={finish}
        >
          <div className="bb-face front" style={{ background: theme.page }}>
            {rightContent(anim.sheet)}
          </div>
          <div className="bb-face back" style={{ background: theme.page }}>
            {leftContent(anim.sheet + 1)}
          </div>
        </div>
      ) : null}
      {/* click hotspots — when the cover title is editable, shrink the front hotspot so the title stays clickable */}
      {pos > 0 ? <div className="bb-hotspot l" onClick={prev} aria-label="Previous page"></div> : null}
      <div
        className="bb-hotspot r"
        onClick={next}
        aria-label="Next page"
        style={{ ...(pos >= last ? { cursor: "default" } : null), ...(pos === 0 && editableTitle ? { width: "22%" } : null) }}
      ></div>
    </div>
  );
}
