/**
 * EditorV2 — the redesigned "customize" step (from editor_v2/ prototype).
 *
 * Layout
 *   desktop  top bar · tool rail + one drawer · the open spread with big
 *            ‹ › turn buttons · page strip pinned at the bottom.
 *            Everything fits one screen: no page scroll, ever.
 *   phone    top bar · ONE page at a time, as large as the screen allows
 *            (editing a 180px half-spread with a thumb was the old pain)
 *            · page strip · bottom tabs. Panels open as a bottom sheet;
 *            selecting a photo swaps the tabs for its actions.
 *
 * Gestures (see SlotLayer for the photo ones)
 *   swipe the page            next / previous (one finger)
 *   pinch a photo             zoom it — adjusting starts automatically
 *   two fingers on a photo    move it while zooming
 *   press-and-hold in strip   pick a page up and drag it elsewhere
 *   ← →  ⌘Z  ⇧⌘Z  Esc  Del    desktop keyboard
 *
 * State
 *   The book lives in builder state (so autosave, preview, order and the
 *   classic editor all see the same thing). This component only adds
 *   view state (which page, what's selected, which panel) and an undo
 *   history of BookSlice values. Edits go through the pure functions in
 *   book-ops.ts; gestures write live and record ONE undo step each.
 *
 * The front cover comes first (owner, 2026-11-11): the editor opens on it,
 * ← from the first spread goes back to it, and on it the Text panel edits
 * the title and line, Layout picks the cover style, and Photos picks the
 * cover photo (the cover shows the book's first photo).
 *
 * Undoing edits (owner, 2026-11-28; canvas "Undo edits and step 5 on
 * phones", B1–B3). Edits still save as they happen; on top of that:
 *  - the book as it was when the editor opened is kept (`entry`). Leaving by
 *    Back, Preview or Order after a change asks "Keep the changes you made?",
 *    and "Undo these changes" puts that book back
 *  - the first visit to an unedited book saves it as the original
 *    (state.original, original.ts). Once the pages have been changed by hand
 *    (state.pagesEdited) an "Edited" tag shows by "Saved", and the More menu
 *    offers "Start again from the original", which puts that book back
 *    exactly. Undo takes it back
 * Neither shows in the normal flow: no edit, no tag, no question.
 *
 * Rendering reuses PageFace from book.tsx — the same component the 3-D
 * preview, the order screen and the print snapshot use — so what you
 * edit is exactly what prints. Typeface/edges/subtitle/captions reach it
 * through PageLookContext; this editor adds the inline-edit callbacks.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  Contrast,
  Crop,
  Images,
  LayoutGrid,
  LayoutPanelLeft,
  Loader2,
  MoreHorizontal,
  Palette,
  PanelLeftClose,
  Redo2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Trash2,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { CoverFace, PageFace } from "../book";
import { bookPhotos, coverPhotoIdFor, firstMovablePage, hasTitlePage, occasionById, pageNumber, prettyCaption, type BookPage, type BuilderPhoto, type CopyVoice, type Placement } from "../data";
import { hasImage } from "../upload/previews";
import { CoverAdjustBar, CoverAdjustButton, CoverDragLayer, coverFrameFor, coverPhotoInches } from "./CoverAdjust";
import { PageLookContext, usePageLook, type EdgeId, type FontId } from "../looks";
import { ENTRY_KEYS, pickEntry, restoreOriginal, snapshotBook } from "../original";
import { LeaveEditorSheet, RevertConfirm } from "../RevertSheets";
import { bookTheme, deriveTheme } from "../palette";
import { TILT_MAX, clampTilt, coverSpotInches, effectiveDpi, framedZoom, indexPhotos, pageQuality, placedInches, printQuality, printsBlurry, slotMaxZoom, tiltCover } from "../print";
import { FixNote, SpotMark, type FixAction } from "../PrintMarks";
import type { BuilderState } from "../state";
import type { SyncStatus } from "../sync";
import { TKLogo } from "@/features/landing/primitives";
import { useUploads } from "../upload/UploadContext";
import { UploadPill } from "../upload/UploadStatus";
import { formatPKR, printedPageCount, quote } from "@shared/pricing";
import * as ops from "./book-ops";
import { LayoutPanel, PhotosPanel, StylePanel, TextPanel } from "./panels";
import { ALL_PHOTOS, FilterPanel, type FilterChoice } from "./FilterPanel";
import { effectiveFilter, type PhotoFilterId } from "@shared/photo-filters";
import { SlotLayer } from "./SlotLayer";
import { clearEditorStart, editorStart } from "./start";
import { Arrange, Filmstrip, type ThumbCtx } from "./strip";
import "./editor-v2.css";

type Tool = "layout" | "photos" | "style" | "filter" | "text";
type Sel = { pageId: string; slot: number } | null;

const TOOLS: Array<{ id: Tool; label: string; Icon: typeof Palette }> = [
  { id: "layout", label: "Layout", Icon: LayoutPanelLeft },
  { id: "photos", label: "Photos", Icon: Images },
  { id: "style", label: "Style", Icon: Palette },
  // photo looks (ADR 040): in the rail with the other tools, owner 2026-12-15
  { id: "filter", label: "Filter", Icon: Contrast },
  { id: "text", label: "Text", Icon: Type },
];

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function useSize(ref: React.RefObject<HTMLElement>) {
  const [s, setS] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const m = () => setS((p) => (p.w === el.clientWidth && p.h === el.clientHeight ? p : { w: el.clientWidth, h: el.clientHeight }));
    m();
    const ro = new ResizeObserver(m);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return s;
}

export function EditorV2({
  state,
  set,
  copy,
  saveStatus,
  onBack,
  onPreview,
  onOrder,
  onSwitchClassic,
  staffBar,
}: {
  /**
   * Staff editing an order's book (ADR 038): these buttons replace Preview,
   * the menu and "Order book", and there is no price.
   */
  staffBar?: ReactNode;
  state: BuilderState;
  set: (patch: Partial<BuilderState>) => void;
  copy: CopyVoice;
  saveStatus: SyncStatus;
  onBack: () => void;
  onPreview: () => void;
  onOrder: () => void;
  onSwitchClassic: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const spreadRef = useRef<HTMLDivElement>(null);
  const root = useSize(rootRef);
  const stage = useSize(stageRef);
  const isMobile = root.w > 0 && root.w < 760;

  const stateRef = useRef(state);
  stateRef.current = state;
  const pages = state.pages;
  const photos = state.photos;
  const occ = occasionById(state.occasion);
  const theme = bookTheme(state.themeId, state.pageColor);
  const baseLook = usePageLook();

  /* ── view state ─────────────────────────────────────────────── */
  // step 6's "Fix" can open the editor on a page (start.ts); otherwise the cover
  const [start] = useState(editorStart);
  useEffect(clearEditorStart, []);
  const [cur, setCur] = useState(start ?? 0);
  /** the front cover is on the stage (the editor opens on it) */
  const [onCover, setOnCover] = useState(start === null);
  const [dir, setDir] = useState(0);
  const [sel, setSel] = useState<Sel>(null);
  // "Keep full page" / "Keep it" on a note under the page: that photo in that
  // spot is not raised again this visit (the mark on the photo stays)
  const [kept, setKept] = useState<Set<string>>(() => new Set());
  const [crop, setCrop] = useState(false);
  // adjusting the front cover's photo (CoverAdjust.tsx)
  const [coverCrop, setCoverCrop] = useState(false);
  const [tool, setTool] = useState<Tool | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [arrange, setArrange] = useState(false);
  const [menu, setMenu] = useState(false);
  const uploads = useUploads();
  const [toast, setToast] = useState<{ msg: string; undoable?: boolean; k: number } | null>(null);
  const toolInit = useRef(false);
  useEffect(() => {
    if (!toolInit.current && root.w) {
      toolInit.current = true;
      setTool(isMobile ? null : "style");
    }
  }, [root.w, isMobile]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(t);
  }, [toast]);
  const say = (msg: string, undoable?: boolean) => setToast({ msg, undoable, k: Date.now() });

  const last = pages.length - 1;
  const idx = clamp(cur, 0, Math.max(0, last));
  const spreadK = Math.floor(idx / 2);
  const shown: Array<{ page: BookPage | null; idx: number }> = isMobile
    ? [{ page: pages[idx] ?? null, idx }]
    : [
        { page: pages[2 * spreadK] ?? null, idx: 2 * spreadK },
        { page: pages[2 * spreadK + 1] ?? null, idx: 2 * spreadK + 1 },
      ];
  const activePage = onCover
    ? null
    : shown.find((s) => s.page && s.page.id === activeId)?.page ??
    shown.find((s) => s.page && s.page.layout !== "title")?.page ??
    shown.find((s) => s.page)?.page ??
    null;

  /* ── undo history over the book slice ───────────────────────── */
  const hist = useRef<{ past: ops.BookSlice[]; future: ops.BookSlice[] }>({ past: [], future: [] });
  const [, bump] = useState(0);
  const slice = () => ops.sliceOf(stateRef.current);
  const commit = useCallback(
    (fn: (b: ops.BookSlice) => ops.BookSlice) => {
      const before = ops.sliceOf(stateRef.current);
      const after = fn(before);
      if (after === before) return;
      hist.current.past.push(before);
      if (hist.current.past.length > 80) hist.current.past.shift();
      hist.current.future = [];
      // the first real edit marks the book as customised (owner's analytics)
      set(stateRef.current.customized === "changed" ? after : { ...after, customized: "changed" });
      bump((x) => x + 1);
    },
    [set],
  );
  /** gestures: one undo step at the start, then live writes */
  const snapshot = () => {
    hist.current.past.push(slice());
    hist.current.future = [];
    bump((x) => x + 1);
  };
  const liveSet = (fn: (b: ops.BookSlice) => ops.BookSlice) => set({ ...fn(slice()), customized: "changed" });
  const undo = () => {
    const h = hist.current;
    const prev = h.past.pop();
    if (!prev) return;
    h.future.push(slice());
    set(prev);
    setSel(null);
    setCrop(false);
    bump((x) => x + 1);
  };
  const redo = () => {
    const h = hist.current;
    const next = h.future.pop();
    if (!next) return;
    h.past.push(slice());
    set(next);
    bump((x) => x + 1);
  };

  /* ── the book as it was when the editor opened (Keep / Undo on leaving) ── */
  // Everything the editor can change. Compared by reference: every edit makes
  // a new value, and undo puts the old one back, so "back to how it was" reads
  // as unchanged again.
  const entry = useRef<Partial<BuilderState> | null>(null);
  if (!entry.current) entry.current = pickEntry(state);
  const changedSinceOpen = ENTRY_KEYS.some((k) => state[k] !== entry.current![k]);
  const pagesChanged = (() => {
    const before = new Map((entry.current!.pages ?? []).map((p) => [p.id, p]));
    const now = new Set(pages.map((p) => p.id));
    let n = pages.filter((p) => before.get(p.id) !== p).length;
    before.forEach((_, id) => {
      if (!now.has(id)) n++;
    });
    return n;
  })();
  // the book before any editor: saved on the first visit to an unedited book
  useEffect(() => {
    const snap = snapshotBook(stateRef.current);
    if (snap) set(snap);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [leaving, setLeaving] = useState<null | (() => void)>(null);
  const [reverting, setReverting] = useState(false);
  /** Back, Preview and Order: ask first, but only when something changed here. */
  const leave = (go: () => void) => {
    setMenu(false);
    if (changedSinceOpen) setLeaving(() => go);
    else go();
  };
  const revertToOriginal = () => {
    setReverting(false);
    setMenu(false);
    // one undo step, so "Changed your mind? Tap undo" holds; it keeps every
    // field the restore touches (cover, edits flag), not only the book slice
    hist.current.past.push({ ...slice(), ...pickEntry(stateRef.current) } as ops.BookSlice);
    hist.current.future = [];
    set(restoreOriginal(stateRef.current));
    clearSel();
    bump((x) => x + 1);
    say("Back to the original album", true);
  };

  /* ── navigation ─────────────────────────────────────────────── */
  const clearSel = () => {
    setSel(null);
    setCrop(false);
    setActiveId(null);
  };
  const go = (d: number) => {
    // the cover sits before the first page: → leaves it, ← from the start returns to it
    if (onCover) {
      if (d > 0 && pages.length) {
        setDir(1);
        setOnCover(false);
        setCur(0);
        clearSel();
      }
      return;
    }
    if (d < 0 && (isMobile ? idx === 0 : spreadK === 0)) {
      setDir(-1);
      setOnCover(true);
      clearSel();
      return;
    }
    const n = isMobile ? clamp(idx + d, 0, last) : clamp(2 * (spreadK + d), 0, last);
    if ((isMobile && n === idx) || (!isMobile && Math.floor(n / 2) === spreadK)) return;
    setDir(d);
    setCur(n);
    setSel(null);
    setCrop(false);
    setActiveId(null);
  };
  const jumpTo = (i: number) => {
    setDir(onCover || i >= idx ? 1 : -1);
    setOnCover(false);
    setCur(i);
    setSel(null);
    setCrop(false);
    setActiveId(pages[i]?.id ?? null);
  };

  /* ── selection helpers ──────────────────────────────────────── */
  const selPage = sel ? pages.find((p) => p.id === sel.pageId) ?? null : null;
  const selSlot = selPage && sel ? selPage.slots[sel.slot] ?? null : null;
  const selPhoto = selSlot ? photos.find((p) => p.id === selSlot.photoId) : undefined;
  const usage = useMemo(() => ops.photoUsage(pages), [pages]);
  const jumpCover = () => {
    if (onCover) return;
    setDir(-1);
    setOnCover(true);
    clearSel();
  };
  const spreadPageIds = onCover ? [] : (shown.map((s) => s.page?.id).filter(Boolean) as string[]);

  // The cover photo can be moved, zoomed and straightened on the two styles that show one.
  const coverPhoto = photos.find((p) => p.id === coverPhotoIdFor(state));
  const coverInches = coverPhotoInches(state.coverStyle);
  const canAdjustCover = Boolean(onCover && coverInches && coverPhoto && hasImage(coverPhoto));
  const coverFrame = coverPhoto ? coverFrameFor(state.coverFrame, coverPhoto.id) : null;
  const setCoverFrame = (patch: Partial<Placement>) => {
    if (!coverPhoto || !coverFrame) return;
    set({ coverFrame: { ...coverFrame, ...patch, photoId: coverPhoto.id }, customized: "changed" });
  };
  useEffect(() => {
    if (!canAdjustCover) setCoverCrop(false);
  }, [canAdjustCover]);
  const coverBar =
    coverCrop && canAdjustCover && coverPhoto && coverFrame && coverInches ? (
      <CoverAdjustBar
        photo={coverPhoto}
        frame={coverFrame}
        inches={coverInches}
        mobile={isMobile}
        onFrame={setCoverFrame}
        // a reset puts the framing back; the cover's own filter stays (ADR 040)
        onReset={() => set({ coverFrame: coverFrame?.filter ? { photoId: coverFrame.photoId, fx: 0.5, fy: 0.5, zoom: 1, turn: 0, tilt: 0, filter: coverFrame.filter } : null, customized: "changed" })}
        onDone={() => setCoverCrop(false)}
      />
    ) : null;
  const spreadBg = shown.find((s) => s.page?.bg)?.page?.bg ?? null;

  /* ── actions ────────────────────────────────────────────────── */
  const A = {
    tapSlot: (pageId: string, slot: number) => {
      setActiveId(pageId);
      if (sel && sel.pageId === pageId && sel.slot === slot) {
        if (!crop) setCrop(true);
        return;
      }
      setSel({ pageId, slot });
      setCrop(false);
    },
    enterCrop: (pageId: string, slot: number) => {
      setActiveId(pageId);
      setSel({ pageId, slot });
      setCrop(true);
    },
    frame: (pageId: string, slot: number, patch: Partial<Placement>) => liveSet((b) => ops.setFrame(b, pageId, slot, patch)),
    rotate: () => sel && commit((b) => ops.rotateSlot(b, sel.pageId, sel.slot, photos)),
    reset: () => sel && commit((b) => ops.resetFrame(b, sel.pageId, sel.slot)),
    remove: () => {
      if (!sel) return;
      const r = ops.removeSlot(slice(), sel.pageId, sel.slot, photos);
      commit(() => r.book);
      if (r.pageRemoved) say("Page removed", true);
      setSel(null);
      setCrop(false);
    },
    pickPhoto: (photoId: string) => {
      if (sel) {
        commit((b) => ops.replacePhoto(b, sel.pageId, sel.slot, photoId, photos));
        if (isMobile) setTool(null);
        say("Photo swapped", true);
        return;
      }
      if (onCover) {
        // the cover photo is its own choice; the photos keep their order (it is the book's reading order)
        set({ coverPhotoId: photoId });
        if (isMobile) setTool(null);
        return say("Cover photo changed");
      }
      if (!activePage || activePage.layout === "title") return say("Go to a photo page first");
      const next = ops.addPhotoToPage(slice(), activePage.id, photoId, photos);
      if (!next) return say("This page is full — select a photo on it to swap instead");
      commit(() => next);
      say("Added to this page", true);
    },
    dropPhoto: (pageId: string, slot: number, photoId: string) => {
      commit((b) => ops.replacePhoto(b, pageId, slot, photoId, photos));
      setSel({ pageId, slot });
      setActiveId(pageId);
    },
    /** a named layout, "grid" (Auto), or an engine template for 4 to 6 photos */
    layout: (l: BookPage["layout"], template?: { id: string; n: number }, pageId?: string) => {
      // the open page, or one named by a note under the page ("Switch to Stacked")
      const target = pageId ? stateRef.current.pages.find((p) => p.id === pageId) : activePage;
      if (!target) return;
      if (l === "grid" && !template) {
        commit((b) => ops.autoLayout(b, target.id, photos));
      } else {
        // only the book's photos: ones taken out (or on a deleted page) stay out
        const r = ops.changeLayout(slice(), target.id, template ? { template: template.id, n: template.n } : { layout: l }, bookPhotos(stateRef.current));
        const note = ops.layoutChangeNote(r);
        if (r.short) return say(note!);
        commit(() => r.book);
        if (note) say(note, true);
      }
      setSel(null);
      setCrop(false);
    },
    /** "Sharp size": one photo, as big as it prints sharp (book-ops sharpSize) */
    sharp: (pageId: string) => {
      const r = ops.sharpSize(slice(), pageId, bookPhotos(stateRef.current));
      if (r.short) return;
      commit(() => r.book);
      say(ops.layoutChangeNote(r) ?? "Photo set to its sharp size", true);
      setSel(null);
      setCrop(false);
    },
    /** a spread preset: both pages of the spread the open page is on */
    preset: (presetId: string) => {
      const preset = ops.SPREAD_PRESETS.find((p) => p.id === presetId);
      const k = Math.floor(idx / 2);
      const left = pages[2 * k];
      const right = pages[2 * k + 1];
      if (!preset || !left || !right || left.layout === "title") return say("Presets work on a spread of two photo pages");
      const r = ops.applySpreadPreset(slice(), left.id, right.id, preset, bookPhotos(stateRef.current));
      if (r.short) return say(ops.layoutChangeNote(r)!);
      commit(() => r.book);
      say(`${preset.name}${ops.layoutChangeNote(r) ? ": " + ops.layoutChangeNote(r) : ""}`, true);
      setSel(null);
      setCrop(false);
    },
    mirror: () => activePage && commit((b) => ({ ...b, pages: b.pages.map((p) => (p.id === activePage.id ? { ...p, mirror: !p.mirror } : p)) })),
    reflow: (d: BuilderState["density"]) => {
      // only the photos still in the book; photos added since go in too (bookPhotos)
      commit((b) => ops.reflow(b, d, bookPhotos(stateRef.current)));
      jumpTo(firstMovablePage(stateRef.current.pages));
      say("Re-arranged the whole book", true);
    },
    movePage: (from: number, to: number) => {
      commit((b) => ops.movePage(b, from, to));
      setSel(null);
    },
    deletePage: (i: number) => {
      commit((b) => ops.deletePage(b, i));
      say("Page deleted", true);
    },
    addPage: () => {
      const r = ops.addPage(slice(), isMobile ? idx : 2 * spreadK + 1, bookPhotos(stateRef.current));
      if (!r) return say("Every page has one photo. Add more photos to add a page.");
      commit(() => r.book);
      jumpTo(r.index);
      say("Page added", true);
    },
    look: (t: string) => commit((b) => ops.applyLook(b, t)),
    colour: (c: string | null, scope: "book" | "spread") => commit((b) => ops.setPageColour(b, c, scope === "spread" ? spreadPageIds : undefined)),
    font: (f: FontId) => commit((b) => ops.setFont(b, f)),
    edge: (e: EdgeId) => commit((b) => ops.setEdge(b, e)),
    title: (v: string) => set({ title: v }),
    subtitle: (v: string) => set({ subtitle: v }),
    caption: (id: string, v: string) => liveSet((b) => ops.setCaption(b, id, v, bookPhotos(stateRef.current))),
    fillCaptions: () => {
      commit((b) => ops.fillCaptions(b, bookPhotos(stateRef.current), occ.photoLabels));
      say("Captions added to every page with room. Change any of them on the page.", true);
    },
    clearCaptions: () => {
      commit((b) => ops.clearCaptions(b, bookPhotos(stateRef.current)));
      say("Captions cleared", true);
    },
    captions: (hidden: boolean) => commit((b) => ({ ...b, captionsHidden: hidden })),
  };

  /* ── adding photos from the Photos panel ────────────────────── */
  const addFiles = async (files: FileList) => {
    const before = stateRef.current.photos.length;
    await uploads.addFiles(Array.from(files));
    // photos appear straight away; the upload engine carries on in the background
    window.setTimeout(() => {
      const added = stateRef.current.photos.length - before;
      if (added > 0) say(`${added} photo${added > 1 ? "s" : ""} added. Tap one to place it.`);
    }, 0);
  };

  /* ── keyboard ───────────────────────────────────────────────── */
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      // an open question (RevertSheets) owns the keyboard
      if (leaving || reverting) return;
      const t = e.target as HTMLElement;
      if (t.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(t.tagName)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
        return;
      }
      if (e.key === "Escape") {
        if (menu) setMenu(false);
        else if (crop) setCrop(false);
        else if (sel) setSel(null);
        else if (arrange) setArrange(false);
        return;
      }
      if (arrange) return;
      if (crop && sel && selSlot && e.key.startsWith("Arrow")) {
        e.preventDefault();
        const d = 0.03;
        const dx = e.key === "ArrowLeft" ? -d : e.key === "ArrowRight" ? d : 0;
        const dy = e.key === "ArrowUp" ? -d : e.key === "ArrowDown" ? d : 0;
        A.frame(sel.pageId, sel.slot, { fx: clamp(selSlot.fx - dx, 0, 1), fy: clamp(selSlot.fy - dy, 0, 1) });
        return;
      }
      if (e.key === "ArrowRight") go(1);
      if (e.key === "ArrowLeft") go(-1);
      if ((e.key === "Delete" || e.key === "Backspace") && sel) A.remove();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  /* ── swipe on the stage to turn ─────────────────────────────── */
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null);
  const swiped = useRef(false);
  /**
   * Fingers currently on the stage, counted in the CAPTURE phase so the
   * count is right even when a photo stops the event from bubbling. A
   * gesture that ever had two fingers is a pinch, never a page swipe —
   * without this, the first finger of a pinch sliding sideways turned
   * the page out from under the photo being zoomed.
   */
  const fingers = useRef(0);
  const stageDownCapture = () => {
    fingers.current++;
    if (fingers.current > 1) swipe.current = null;
  };
  const stageUpCapture = () => {
    fingers.current = Math.max(0, fingers.current - 1);
  };
  const stageDown = (e: React.PointerEvent) => {
    swiped.current = false;
    if (crop || !e.isPrimary || fingers.current > 1) return;
    swipe.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const stageUp = (e: React.PointerEvent) => {
    const s = swipe.current;
    swipe.current = null;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      swiped.current = true;
      go(dx < 0 ? 1 : -1);
      setTimeout(() => (swiped.current = false), 80);
    }
  };

  /* ── geometry ───────────────────────────────────────────────── */
  const sheetOpen = isMobile && tool !== null && !arrange;
  const pw = isMobile
    ? Math.max(120, Math.floor(Math.min(stage.w - 28, stage.h - (sheetOpen ? 24 : 52))))
    : Math.max(140, Math.floor(Math.min((stage.w - 176) / 2, stage.h - 96)));

  // floating action bar above the selected photo (desktop)
  const [barPos, setBarPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (isMobile || !sel || crop) return setBarPos(null);
    const wrap = spreadRef.current;
    const el = wrap?.querySelector<HTMLElement>(".tke-slot.is-sel");
    if (!wrap || !el) return setBarPos(null);
    const w = wrap.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    let top = r.top - w.top - 50;
    if (top < -44) top = r.top - w.top + 10;
    setBarPos({ left: r.left - w.left + r.width / 2, top });
  }, [sel, crop, isMobile, pw, pages, idx]);

  /* ── crop controls ──────────────────────────────────────────── */
  const tilt = clampTilt(selSlot?.tilt);
  const maxZ = selPage && selSlot && sel ? slotMaxZoom(selPhoto, selPage, sel.slot, selSlot.turn, undefined, tilt) : 1;
  const zoomPct = selSlot ? (selSlot.zoom - 1) / Math.max(0.001, maxZ - 1) : 0;
  const quality = (() => {
    if (!selPhoto?.w || !selPhoto.h || !selPage || !selSlot || !sel) return "unknown";
    const inches = placedInches(selPage, sel.slot, selSlot.turn);
    const dpi = effectiveDpi({ w: selPhoto.w, h: selPhoto.h }, inches, framedZoom({ zoom: selSlot.zoom, tilt }, selPage, sel.slot));
    // "low" only when it will print blurry at THIS size (print.ts printsBlurry, ADR 036)
    const q = printQuality(dpi);
    return printsBlurry(dpi, inches) ? "low" : q === "low" ? "good" : q;
  })();
  const cropBar = sel && selSlot ? (
    <div className={"tke-cropbar" + (isMobile ? " m" : "")}>
      {isMobile ? <p className="tke-cb-tip">Pinch to zoom · drag to move</p> : null}
      <div className="tke-cb-row">
        <ZoomOut size={16} />
        <input
          type="range"
          min={1}
          max={maxZ}
          step={0.01}
          value={Math.min(maxZ, selSlot.zoom)}
          aria-label="Zoom"
          style={{ "--p": zoomPct * 100 + "%" } as CSSProperties}
          onPointerDown={snapshot}
          onChange={(e) => A.frame(sel.pageId, sel.slot, { zoom: Number(e.target.value) })}
          disabled={maxZ <= 1.001}
        />
        <ZoomIn size={16} />
      </div>
      <div className="tke-cb-row">
        <RotateCcw size={15} />
        <input
          type="range"
          min={-TILT_MAX}
          max={TILT_MAX}
          step={0.5}
          value={tilt}
          aria-label="Straighten"
          className="tilt"
          onPointerDown={snapshot}
          onChange={(e) => {
            const deg = clampTilt(Number(e.target.value));
            const lim = slotMaxZoom(selPhoto, selPage!, sel.slot, selSlot.turn, undefined, deg);
            A.frame(sel.pageId, sel.slot, { tilt: deg, zoom: Math.min(selSlot.zoom, lim) });
          }}
          onDoubleClick={() => A.frame(sel.pageId, sel.slot, { tilt: 0 })}
        />
        <span className="tke-cb-val">
          {tilt > 0 ? "+" : ""}
          {tilt.toFixed(1)}°
        </span>
      </div>
      {quality !== "unknown" ? (
        <span className={"tke-q q-" + quality}>
          <i />
          {quality === "great" ? "Prints sharp" : quality === "good" ? "Good for print" : "Prints blurry"}
        </span>
      ) : null}
      <button className="tke-btn ghost sm" onClick={A.reset}>
        Reset
      </button>
      <button className="tke-btn sm" onClick={() => setCrop(false)}>
        Done
      </button>
    </div>
  ) : null;

  const actions = [
    { id: "adjust", label: "Adjust", Icon: Crop, on: () => setCrop(true) },
    { id: "swap", label: "Swap", Icon: RefreshCw, on: () => setTool("photos") },
    { id: "rotate", label: "Rotate", Icon: RotateCw, on: A.rotate },
    { id: "remove", label: "Remove", Icon: Trash2, on: A.remove },
  ];

  /* ── "Prints blurry" and "Sides cut off" (ADR 036) ──────────── */
  // The mark goes on the photo (renderPage below); one note goes under the
  // page with the ways out. Rules: print.ts printsBlurry and cutsPhoto.
  const photoIndex = indexPhotos(photos);
  const keep = (k: string) => setKept((s) => new Set(s).add(k));
  const swapIn = (pageId: string, slot: number) => {
    setActiveId(pageId);
    setSel({ pageId, slot });
    setCrop(false);
    setTool("photos");
  };
  const coverBlurry = (() => {
    if (!coverPhoto?.w || !coverPhoto.h || !coverFrame) return false;
    const inches = coverSpotInches(state.coverStyle);
    if (!inches) return false;
    const zoom = Math.max(1, coverFrame.zoom || 1) * tiltCover(coverFrame.tilt, inches.w / inches.h);
    return printsBlurry(effectiveDpi({ w: coverPhoto.w, h: coverPhoto.h }, inches, zoom), inches);
  })();
  const fix = ((): { title: string; body?: string; actions: FixAction[] } | null => {
    if (crop || coverCrop || sheetOpen) return null;
    if (onCover) {
      const k = "cover:" + coverPhoto?.id;
      if (!coverBlurry || kept.has(k)) return null;
      return {
        title: "Too small for the cover.",
        body: "It will print blurry.",
        actions: [
          { label: "Swap photo", on: () => setTool("photos") },
          { label: "Keep it", plain: true, on: () => keep(k) },
        ],
      };
    }
    // the open page first, then the other page of the spread
    const order = [activePage, ...shown.map((x) => x.page)].filter(
      (p, i, a): p is BookPage => Boolean(p) && p!.layout !== "title" && a.indexOf(p) === i,
    );
    const two = shown.filter((x) => x.page).length > 1;
    for (const page of order) {
      const at = two ? `Page ${pageNumber(pages, pages.indexOf(page))}: ` : "";
      const q = pageQuality(page, photoIndex);
      const b = q.find((x) => x.blurry && !kept.has(`${page.id}:${x.photoId}`));
      if (b) {
        const k = `${page.id}:${b.photoId}`;
        const full = page.layout === "full";
        const one = page.slots.length === 1;
        const actions: FixAction[] = [{ label: "Swap photo", on: () => swapIn(page.id, b.slotIndex) }];
        if (one) actions.push({ label: "Keep it, smaller", on: () => A.sharp(page.id) });
        actions.push({ label: full ? "Keep full page" : "Keep it", plain: true, on: () => keep(k) });
        return {
          title: at + (full ? "Too small for a full page." : one ? "Too small for this size." : "A photo here is too small for its spot."),
          body: "It will print blurry.",
          actions,
        };
      }
      // wide photos in tall spots (or the other way): offer the layout that shows them whole
      if ((page.layout === "duo-side" || page.layout === "duo") && q.some((x) => x.cut) && !kept.has(page.id + ":cut")) {
        const side = page.layout === "duo-side";
        const other = side ? "duo" : "duo-side";
        if (pageQuality({ ...page, layout: other }, photoIndex).some((x) => x.cut || x.blurry)) continue;
        return {
          title: at + (side ? "Wide photos in tall spots get cut off." : "Tall photos in wide spots get cut off."),
          actions: [
            { label: side ? "Switch to Stacked" : "Switch to Side by side", on: () => A.layout(other, undefined, page.id) },
            { label: side ? "Keep side by side" : "Keep stacked", plain: true, on: () => keep(page.id + ":cut") },
          ],
        };
      }
    }
    return null;
  })();

  /* ── panels ─────────────────────────────────────────────────── */
  const spreadTargets = shown
    .filter((s) => s.page && s.page.layout !== "title")
    .map((s, i, arr) => ({ id: s.page!.id, label: (arr.length > 1 ? (i === 0 ? "Left" : "Right") + " · " : "") + "p." + pageNumber(pages, s.idx) }));
  // caption ideas for the open page: its photos' occasion labels, then the occasion's others
  const captionIdeas = (() => {
    const own = (activePage?.slots ?? []).map((s) => photos.find((p) => p.id === s.photoId)?.label).filter((l): l is string => Boolean(l));
    const out: string[] = [];
    for (const l of [...own, ...occ.photoLabels]) {
      const w = prettyCaption(l);
      if (!out.includes(w)) out.push(w);
      if (out.length >= 6) break;
    }
    return out;
  })();
  /* ── filters (Filter panel, ADR 040 / 041) ──────────────────── */
  // Which photo the look goes on: one of the photos showing (the open page,
  // both pages of a spread on a computer, or the cover photo on the cover),
  // or "All photos". It starts on one photo, never the whole album (owner,
  // 2026-12-15): the photo tapped on the page, else the first one showing.
  const filterChoices: FilterChoice[] = [];
  if (onCover) {
    if (canAdjustCover && coverPhoto) filterChoices.push({ key: "cover", photo: coverPhoto, look: effectiveFilter(coverFrame?.filter, state.photoFilter), label: "Cover photo" });
  } else {
    for (const s of shown) {
      if (!s.page || s.page.layout === "title") continue;
      s.page.slots.forEach((x, i) => {
        const photo = photos.find((p) => p.id === x.photoId);
        if (photo) filterChoices.push({ key: `${s.page!.id}:${i}`, photo, look: effectiveFilter(x.filter, state.photoFilter), label: `Photo ${i + 1} on page ${pageNumber(pages, s.idx)}` });
      });
    }
  }
  filterChoices.push({ key: ALL_PHOTOS, look: effectiveFilter(null, state.photoFilter), label: "All photos" });
  const [filterWanted, setFilterWanted] = useState<string | null>(null);
  // a photo tapped on the page becomes the choice; turning the page starts again on its first photo
  useEffect(() => {
    setFilterWanted(sel ? `${sel.pageId}:${sel.slot}` : null);
  }, [sel?.pageId, sel?.slot, onCover, spreadK]);
  const filterPicked = filterChoices.some((c) => c.key === filterWanted) ? filterWanted! : filterChoices[0]!.key;
  const filterChosen = filterChoices.find((c) => c.key === filterPicked)!;
  const ownFilterCount =
    pages.reduce((n, p) => n + p.slots.filter((x) => x.filter !== undefined).length, 0) + (state.coverFrame?.filter !== undefined ? 1 : 0);
  const pickFilter = (id: PhotoFilterId) => {
    if (filterPicked === ALL_PHOTOS) {
      // every photo follows the book's look: clear the photos' own
      commit((b) => ({
        ...b,
        photoFilter: id === "original" ? null : id,
        pages: b.pages.some((p) => p.slots.some((x) => x.filter !== undefined))
          ? b.pages.map((p) => (p.slots.some((x) => x.filter !== undefined) ? { ...p, slots: p.slots.map(({ filter: _f, ...x }) => x) } : p))
          : b.pages,
      }));
      if (state.coverFrame?.filter !== undefined) {
        const { filter: _f, ...frame } = state.coverFrame;
        set({ coverFrame: frame });
      }
      return;
    }
    // one photo: the same as the book's look means "follow the book" (no look of its own)
    const own = id === effectiveFilter(null, state.photoFilter) ? undefined : id;
    if (filterPicked === "cover") setCoverFrame({ filter: own });
    else {
      const cut = filterPicked.lastIndexOf(":");
      const pageId = filterPicked.slice(0, cut);
      const slot = Number(filterPicked.slice(cut + 1));
      commit((b) => ops.setFrame(b, pageId, slot, { filter: own }));
    }
  };

  const panel =
    tool === "layout" ? (
      <LayoutPanel
        cover={onCover ? { style: state.coverStyle, onStyle: (id) => set({ coverStyle: id }), pattern: state.coverPattern, onPattern: (id) => set({ coverPattern: id }) } : null}
        theme={activePage?.bg ? deriveTheme(theme, activePage.bg) : theme}
        activePage={activePage}
        spreadTargets={spreadTargets}
        density={state.density}
        onPickPage={setActiveId}
        onLayout={A.layout}
        onTemplate={(t) => A.layout("grid", t)}
        onPreset={A.preset}
        onMirror={A.mirror}
        onReflow={A.reflow}
        photoIndex={photoIndex}
        onSharp={() => activePage && A.sharp(activePage.id)}
      />
    ) : tool === "photos" ? (
      <PhotosPanel photos={photos} usage={usage} selecting={Boolean(sel)} isMobile={isMobile} uploading={false} onPick={A.pickPhoto} onAddFiles={addFiles} />
    ) : tool === "style" ? (
      <StylePanel book={ops.sliceOf(state)} photos={photos} spreadBg={spreadBg} onLook={A.look} onColour={A.colour} onEdge={A.edge} />
    ) : tool === "filter" ? (
      <FilterPanel choices={filterChoices} picked={filterPicked} onChoose={setFilterWanted} value={filterChosen.look} ownCount={ownFilterCount} onPick={pickFilter} />
    ) : tool === "text" ? (
      <TextPanel
        book={ops.sliceOf(state)}
        subtitleDefault={occ.subtitle}
        onCover={onCover}
        activePage={activePage}
        onFont={A.font}
        onTitle={A.title}
        onSubtitle={A.subtitle}
        onCaption={A.caption}
        onCaptions={A.captions}
        onFillCaptions={A.fillCaptions}
        onClearCaptions={A.clearCaptions}
        suggestions={captionIdeas}
      />
    ) : null;
  const toolTitle = tool ? TOOLS.find((t) => t.id === tool)!.label : "";

  /* ── page rendering ─────────────────────────────────────────── */
  const editLook = useMemo(
    () => ({
      ...baseLook,
      onEditTitle: (v: string) => commit((b) => ({ ...b, title: v })),
      onEditSubtitle: (v: string) => commit((b) => ({ ...b, subtitle: v })),
      onEditCaption: (id: string, v: string) => commit((b) => ops.setCaption(b, id, v, bookPhotos(stateRef.current))),
    }),
    [baseLook, commit],
  );
  const ctx: ThumbCtx = { photos, theme, title: state.title, occasion: occ, coverStyle: state.coverStyle };

  const renderPage = (entry: { page: BookPage | null; idx: number }, side: string) => {
    const page = entry.page;
    const marks = page && !crop ? pageQuality(page, photoIndex) : [];
    const isActive = !isMobile && page && activePage && page.id === activePage.id && shown.filter((s) => s.page).length > 1;
    return (
      <div
        key={page?.id ?? side}
        className={"tke-pagebox" + (isActive ? " is-active" : "")}
        style={{ width: pw, height: pw, "--pw": pw + "px" } as CSSProperties}
        onClick={() => {
          if (swiped.current || !page) return;
          setActiveId(page.id);
          if (!crop) setSel(null);
        }}
      >
        {page ? (
          <PageFace
            page={page}
            photos={photos}
            theme={theme}
            title={state.title}
            occasion={occ}
            renderSlotOverlay={(slot, photo, placement, aspect) => (
              <>
              <SlotLayer
                photo={photo}
                placement={placement}
                layout={page}
                slotIdx={slot}
                aspect={aspect}
                selected={sel?.pageId === page.id && sel.slot === slot}
                cropping={crop && sel?.pageId === page.id && sel.slot === slot}
                ghost
                onTap={() => !swiped.current && A.tapSlot(page.id, slot)}
                onEnterCrop={() => A.enterCrop(page.id, slot)}
                onGestureStart={snapshot}
                onFrame={(patch) => A.frame(page.id, slot, patch)}
                onDropPhoto={isMobile ? undefined : (id) => A.dropPhoto(page.id, slot, id)}
              />
              {marks[slot]?.blurry ? <SpotMark>Prints blurry</SpotMark> : marks[slot]?.cut ? <SpotMark>Sides cut off</SpotMark> : null}
              </>
            )}
          />
        ) : (
          <div className="tke-page-blank" style={{ background: theme.page }}>
            <span>{side === "left" ? "Inside cover" : "Back cover"}</span>
          </div>
        )}
      </div>
    );
  };

  // An old book's title page is unnumbered; everything else counts from 1.
  const hasTitle = hasTitlePage(pages);
  const numbered = hasTitle ? last : pages.length;
  const num = (i: number) => pageNumber(pages, i);
  const pageLabel = onCover
    ? `Front cover · ${numbered} pages inside`
    : isMobile
      ? idx === 0 && hasTitle
        ? `Title page · ${pages.length} pages`
        : `Page ${num(idx)} of ${numbered}`
      : spreadK === 0 && hasTitle
        ? `Title page · Page 1 of ${numbered}`
        : `Pages ${num(2 * spreadK)}${pages[2 * spreadK + 1] ? "–" + num(2 * spreadK + 1) : ""} of ${numbered}`;

  // no address yet in the editor, so this is the book price before any
  // remote-area delivery charge; it moves as sheets are added or removed
  const q = quote({ binding: state.binding, qty: state.qty, printedPages: printedPageCount(pages) });

  return (
    <PageLookContext.Provider value={editLook}>
      <div
        ref={rootRef}
        className={"tke" + (isMobile ? " is-m" : " is-d") + (crop ? " is-cropping" : "")}
        onPointerDown={() => menu && setMenu(false)}
      >
        <header className="tke-top">
          <div className="tke-top-l">
            <button className="tke-iconbtn" onClick={() => leave(onBack)} aria-label="Back to preview">
              <ChevronLeft size={20} />
            </button>
            {!isMobile ? (
              <>
                <span className="tke-logo">
                  <TKLogo size={15} />
                </span>
                <span className="tke-top-div" />
              </>
            ) : null}
            <div className="tke-top-title">
              <b>{state.title || "Untitled book"}</b>
              <small className={saveStatus === "error" ? "err" : ""}>
                {saveStatus === "saving" ? (
                  <>
                    <Loader2 size={12} className="tke-spin" /> Saving
                  </>
                ) : saveStatus === "error" ? (
                  <>
                    <CloudOff size={12} /> Offline — kept on this device
                  </>
                ) : (
                  <>
                    <Check size={12} strokeWidth={2.5} /> Saved
                  </>
                )}
                {/* only after a hand edit to the pages; sits on the short line so a long title can't hide it */}
                {state.pagesEdited ? <span className="rv-chip">Edited</span> : null}
              </small>
            </div>
          </div>
          <div className="tke-top-r">
            <UploadPill counter={false} />
            <button className="tke-iconbtn" onClick={undo} disabled={!hist.current.past.length} aria-label="Undo" title="Undo (⌘Z)">
              <Undo2 size={18} />
            </button>
            {!isMobile ? (
              <button className="tke-iconbtn" onClick={redo} disabled={!hist.current.future.length} aria-label="Redo" title="Redo (⇧⌘Z)">
                <Redo2 size={18} />
              </button>
            ) : null}
            {staffBar ?? (
            <>
            {!isMobile ? (
              <button className="tke-btn ghost" onClick={() => leave(onPreview)}>
                <BookOpen size={16} /> Preview
              </button>
            ) : null}
            <div className="tke-menu" onPointerDown={(e) => e.stopPropagation()}>
              <button className="tke-iconbtn" onClick={() => setMenu(!menu)} aria-label="More" aria-expanded={menu}>
                <MoreHorizontal size={19} />
              </button>
              {menu ? (
                <div className="tke-menu-pop" role="menu">
                  <button role="menuitem" onClick={() => leave(onPreview)}>
                    <BookOpen size={16} /> Preview the book
                  </button>
                  <button role="menuitem" onClick={() => { setMenu(false); setArrange(true); }}>
                    <LayoutGrid size={16} /> All pages
                  </button>
                  {state.pagesEdited ? (
                    <button role="menuitem" className="tke-menu-rev" onClick={() => { setMenu(false); setReverting(true); }}>
                      <RotateCcw size={16} />
                      <span>
                        Start again from the original
                        <small>Undo every page change you made</small>
                      </span>
                    </button>
                  ) : null}
                  <button role="menuitem" onClick={onSwitchClassic}>
                    <PanelLeftClose size={16} /> Switch to classic editor
                  </button>
                </div>
              ) : null}
            </div>
            <button className="tke-btn" onClick={() => leave(onOrder)}>
              <span>{isMobile ? "Order" : "Order book"}</span>
              <span className="tke-price">{formatPKR(q.totalMinor)}</span>
            </button>
            </>
            )}
          </div>
        </header>

        <div className="tke-body">
          {!isMobile ? (
            <nav className="tke-rail" aria-label="Tools">
              {TOOLS.map(({ id, label, Icon }) => (
                <button key={id} className={tool === id ? "on" : ""} onClick={() => setTool(tool === id ? null : id)} aria-pressed={tool === id}>
                  <Icon size={20} />
                  <span>{label}</span>
                </button>
              ))}
              <span className="tke-rail-sp" />
              <button onClick={() => setArrange(true)}>
                <LayoutGrid size={20} />
                <span>Pages</span>
              </button>
            </nav>
          ) : null}
          {!isMobile ? (
            <aside className={"tke-drawer" + (tool ? " open" : "")} aria-hidden={!tool}>
              <div className="tke-drawer-in">
                <div className="tke-drawer-h">
                  <h3>{toolTitle}</h3>
                  <button className="tke-iconbtn sm" onClick={() => setTool(null)} aria-label="Close panel">
                    <PanelLeftClose size={17} />
                  </button>
                </div>
                <div className="tke-drawer-c">{panel}</div>
              </div>
            </aside>
          ) : null}

          <main className="tke-main">
            <div
              ref={stageRef}
              className={"tke-stage" + (sheetOpen ? " up" : "")}
              onPointerDownCapture={stageDownCapture}
              onPointerUpCapture={stageUpCapture}
              onPointerCancelCapture={stageUpCapture}
              onPointerDown={stageDown}
              onPointerUp={stageUp}
              onPointerCancel={() => (swipe.current = null)}
              onClick={(e) => {
                if (e.target === e.currentTarget && !swiped.current) {
                  setSel(null);
                  setCrop(false);
                }
              }}
            >
              {!isMobile ? (
                <button className="tke-turn l" onClick={() => go(-1)} disabled={onCover} aria-label="Previous pages">
                  <ChevronLeft size={22} />
                </button>
              ) : null}
              <div className="tke-spread-wrap" ref={spreadRef} style={{ width: isMobile || onCover ? pw : pw * 2 }}>
                {onCover ? (
                  <div key="cover" className={"tke-spread tke-cover" + (dir > 0 ? " in-r" : dir < 0 ? " in-l" : "")}>
                    <div className={"tke-pagebox" + (coverCrop ? " is-cover-cropping" : "")} style={{ width: pw, height: pw, "--pw": pw + "px" } as CSSProperties}>
                      <CoverFace theme={theme} coverStyle={state.coverStyle} title={state.title} occasion={occ} photos={photos} editable={!coverCrop} onTitle={A.title} />
                      {canAdjustCover && coverPhoto && coverFrame ? (
                        coverCrop ? (
                          <CoverDragLayer photo={coverPhoto} frame={coverFrame} onFrame={setCoverFrame} />
                        ) : (
                          <CoverAdjustButton onClick={() => setCoverCrop(true)} />
                        )
                      ) : null}
                      {coverBlurry && !coverCrop ? <SpotMark>Prints blurry</SpotMark> : null}
                    </div>
                  </div>
                ) : (
                  <div key={isMobile ? idx : spreadK} className={"tke-spread" + (dir > 0 ? " in-r" : dir < 0 ? " in-l" : "")}>
                    {shown.map((s, i) => renderPage(s, i === 0 && !isMobile ? "left" : "right"))}
                    {!isMobile ? <span className="tke-gutter" /> : null}
                  </div>
                )}
                {barPos ? (
                  <div className="tke-float" style={barPos} onPointerDown={(e) => e.stopPropagation()}>
                    {actions.map(({ id, label, Icon, on }) => (
                      <button key={id} onClick={on} className={id === "remove" ? "warn" : ""} title={label}>
                        <Icon size={16} />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              {!isMobile ? (
                <button className="tke-turn r" onClick={() => go(1)} disabled={onCover ? !pages.length : 2 * (spreadK + 1) > last} aria-label="Next pages">
                  <ChevronRight size={22} />
                </button>
              ) : null}
              <div className="tke-meta">
                {isMobile ? (
                  <button className="tke-iconbtn sm" onClick={() => go(-1)} disabled={onCover} aria-label="Previous page">
                    <ChevronLeft size={18} />
                  </button>
                ) : null}
                <span>{pageLabel}</span>
                {/* sheets hold two pages: an odd count prints a blank last page (owner, 2026-11-21) */}
                {printedPageCount(pages) % 2 === 1 ? (
                  <button
                    type="button"
                    className="tke-odd"
                    onClick={() => commit((b) => ops.addPage(b, b.pages.length - 1, bookPhotos(stateRef.current))?.book ?? b)}
                  >
                    Last page prints blank · Add a page
                  </button>
                ) : null}
                {isMobile ? (
                  <button className="tke-iconbtn sm" onClick={() => go(1)} disabled={onCover ? !pages.length : idx >= last} aria-label="Next page">
                    <ChevronRight size={18} />
                  </button>
                ) : null}
                {!isMobile && !sel ? (
                  <em>{onCover ? "Click the title to change it · Layout for the cover style · Photos for the cover photo" : "Click a photo to adjust, swap or rotate · ← → to turn"}</em>
                ) : null}
              </div>
              {!isMobile && crop ? cropBar : null}
              {!isMobile && coverBar ? coverBar : null}
            </div>
            {fix ? <FixNote className={"tke-fix" + (isMobile ? " m" : "")} {...fix} /> : null}
            <Filmstrip
              pages={pages}
              ctx={ctx}
              activeIdx={idx}
              isMobile={isMobile}
              onJump={jumpTo}
              onMove={A.movePage}
              onAdd={A.addPage}
              onArrange={() => setArrange(true)}
              onCover={onCover}
              onJumpCover={jumpCover}
            />
          </main>
        </div>

        {isMobile ? (
          <div className="tke-mbar">
            {crop && selSlot ? (
              cropBar
            ) : coverBar ? (
              coverBar
            ) : sel ? (
              <div className="tke-actions">
                {actions.map(({ id, label, Icon, on }) => (
                  <button key={id} onClick={on} className={id === "remove" ? "warn" : ""}>
                    <Icon size={20} />
                    <span>{label}</span>
                  </button>
                ))}
                <button onClick={() => { setSel(null); setTool(null); }}>
                  <X size={20} />
                  <span>Close</span>
                </button>
              </div>
            ) : (
              <nav className="tke-tabs">
                {TOOLS.map(({ id, label, Icon }) => (
                  <button key={id} className={tool === id ? "on" : ""} onClick={() => setTool(tool === id ? null : id)}>
                    <Icon size={20} />
                    <span>{label}</span>
                  </button>
                ))}
                <button onClick={() => { setTool(null); setArrange(true); }}>
                  <LayoutGrid size={20} />
                  <span>Pages</span>
                </button>
              </nav>
            )}
          </div>
        ) : null}

        {sheetOpen ? (
          <>
            <div className="tke-scrim" onClick={() => setTool(null)} />
            <div className="tke-sheet" role="dialog" aria-label={toolTitle}>
              <div className="tke-sheet-grab" />
              <div className="tke-drawer-h">
                <h3>{toolTitle}</h3>
                <button className="tke-iconbtn sm" onClick={() => setTool(null)} aria-label="Close">
                  <X size={18} />
                </button>
              </div>
              <div className="tke-sheet-c">{panel}</div>
            </div>
          </>
        ) : null}

        {arrange ? (
          <Arrange
            pages={pages}
            ctx={ctx}
            activeIdx={idx}
            isMobile={isMobile}
            onMove={A.movePage}
            onDelete={A.deletePage}
            onAdd={A.addPage}
            onJump={jumpTo}
            onClose={() => setArrange(false)}
          />
        ) : null}
        {reverting ? <RevertConfirm canUndo onConfirm={revertToOriginal} onCancel={() => setReverting(false)} /> : null}
        {leaving ? (
          <LeaveEditorSheet
            pagesChanged={pagesChanged}
            onKeep={() => {
              const go = leaving;
              setLeaving(null);
              go();
            }}
            onDiscard={() => {
              const go = leaving;
              setLeaving(null);
              set({ ...entry.current! });
              go();
            }}
            onStay={() => setLeaving(null)}
          />
        ) : null}
        {toast ? (
          <div key={toast.k} className="tke-toast" role="status">
            {toast.msg}
            {toast.undoable ? (
              <button onClick={() => { undo(); setToast(null); }}>
                Undo
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </PageLookContext.Provider>
  );
}

