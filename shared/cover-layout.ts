/**
 * Cover layout: where every word and the photo go on the front cover and the
 * spine, in inches, decided once for both the preview and the print.
 *
 * What: the approved cover spec (truekeeps-cover-layout/SPEC.md, Aamir
 * Hashmi, 2026-12-03) as one pure function per surface:
 *   layoutFront(kind, pair, title, date, faces)  the 12 x 12 in front cover
 *   layoutSpine(kind, pair, title, date, spineIn, faces)  the spine
 * The three cover styles it covers, by their names in the code:
 *   classic  = "Minimal"      photo 8 x 6 in at (2, 1.25), words below
 *   minimal  = "Just text"    words only, centred around 5.6 in
 *   moment   = "Photo cover"  photo inside a 0.5 in border, words on the spine
 * The pattern cover and the styles retired before 2026-11-22 are not in the
 * spec and keep their own drawing (pdf.ts, book.tsx).
 *
 * Why one function for both: the spec's main point is "preview = print". A
 * browser and pdfkit, each wrapping text its own way, would sometimes break a
 * title in different places. Here the line breaks, sizes and positions are
 * worked out once, with the same letter widths (shared/cover-metrics, made
 * from the font files), and both sides only draw the lines they are given:
 * the preview as absolutely placed lines sized from the cover's width
 * (book.tsx CoverWords), the print with pdfkit at the same points
 * (server/print/pdf.ts). Neither wraps anything itself, and nothing is ever
 * cut with "...".
 *
 * Approach, front cover (spec sections 3, 4 and 7):
 *   1. Sizes come from the spec's point table (COVER_SIZES_PT), per pair.
 *   2. Lines are balanced: the fewest lines greedy wrapping needs, then the
 *      narrowest width that keeps that count, so two lines come out close in
 *      length (what CSS `text-wrap: balance` does).
 *   3. The title may use 2 lines; if it needs more, or a word is wider than
 *      the box, it shrinks in 1% steps down to 40%. Still too wide at 40%,
 *      the word is broken between letters (last resort).
 *   4. The date / place line never shrinks (40 characters fit on one line in
 *      every pair; the second line is spare).
 *   5. Title and date are one group, centred on the style's line (9.0 in or
 *      5.6 in from the top), with the style's gap between them.
 * Spine (spec section 5): one line each, reading top to bottom, the line box
 * centred across the spine's width. Photo cover: the date (if any) ends 1 in
 * from the bottom, at most 5 in long; the title starts 1 in from the top and
 * may use the rest, keeping 0.5 in from the date. Other styles: the title
 * alone, centred along the spine, at most 10 in. Too long shrinks in 1% steps.
 *
 * Positions: a block's `top` is the top of its first line box. A line's
 * baseline sits where CSS puts it in a line box of `lineHeight` (half the
 * leading above the font's ascent), which is baselineIn(); pdf.ts draws at
 * that baseline, so the print lands where the preview's CSS does.
 */

import type { PairId } from "./fonts";
import { pairById } from "./fonts";
import { FACE_LOADERS } from "./cover-metrics/faces";
import { METRIC_CHARS, type FaceMetrics } from "./cover-metrics/types";
import { SPINE_THICK_IN, SPINE_THIN_IN } from "./spine";
import { EMOJI_ADVANCE_EM, splitEmoji, textUnits } from "./emoji";

/** The cover is 12 in square. */
export const COVER_IN = 12;

/** The three styles in the spec, by the spec's names. */
export type CoverKind = "minimal" | "text" | "photo";

/** The spec's style for a saved cover style id, or null when the spec doesn't cover it. */
export function coverKind(style: string | null | undefined): CoverKind | null {
  if (style === "classic") return "minimal";
  if (style === "minimal") return "text";
  if (style === "moment") return "photo";
  return null;
}

/** An axis-aligned box in inches from the front cover's top-left corner. */
export interface CoverBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Minimal's photo: 8 in wide x 6 in tall, left edge at 2 in, top at 1.25 in. */
export const MINIMAL_PHOTO: CoverBox = { x: 2, y: 1.25, w: 8, h: 6 };

/** Photo cover's border, all round. */
export const PHOTO_COVER_BORDER_IN = 0.5;

/** Photo cover's photo: 11 x 11 in inside the border. */
export const PHOTO_COVER_PHOTO: CoverBox = {
  x: PHOTO_COVER_BORDER_IN,
  y: PHOTO_COVER_BORDER_IN,
  w: COVER_IN - 2 * PHOTO_COVER_BORDER_IN,
  h: COVER_IN - 2 * PHOTO_COVER_BORDER_IN,
};

/** The printed photo box of a cover style, or null when the style has no photo. */
export function coverPhotoBox(style: string | null | undefined): CoverBox | null {
  const k = coverKind(style);
  return k === "minimal" ? MINIMAL_PHOTO : k === "photo" ? PHOTO_COVER_PHOTO : null;
}

/** Where each front's words go: the group's centre line, the text box's width, the title-to-date gap (inches). */
export const FRONT_TEXT = {
  minimal: { centerY: 9.0, boxW: 8, gap: 0.3 },
  text: { centerY: 5.6, boxW: 9, gap: 0.4 },
} as const;

/** Title: line height, how small it may shrink, how many lines. */
export const TITLE_LINE_HEIGHT = 1.08;
export const TITLE_MIN_SCALE = 0.4;
/** Date / place: line height (it never shrinks). */
export const DATE_LINE_HEIGHT = 1.3;
/** Most lines either may use on the front. */
export const FRONT_MAX_LINES = 2;

/** Spine rules (inches): clear space at each end, the Photo cover's date limit, the others' title limit, the title-to-date gap. */
export const SPINE_TEXT = { end: 1, photoDateMax: 5, fullMax: 10, gap: 0.5, minScale: 0.3, lineHeight: 1 } as const;

/**
 * The spec's size table (section 4), in points at print size: per pair,
 * [title, date] on Minimal, on Just text, on a 0.5 in spine and on a 0.8 in
 * spine. Each was set from the font's x-height so every pair looks the same
 * size (Rosaline is drawn small, so it is set larger).
 */
export const COVER_SIZES_PT: Record<PairId, { minimal: [number, number]; text: [number, number]; spineThin: [number, number]; spineThick: [number, number] }> = {
  warm: { minimal: [42.8, 15.4], text: [49.9, 16.8], spineThin: [11.4, 8.1], spineThick: [18.2, 12.9] },
  elegant: { minimal: [44.5, 15.6], text: [52.0, 16.9], spineThin: [11.9, 8.1], spineThick: [19.0, 13.0] },
  romantic: { minimal: [54.0, 17.1], text: [63.0, 18.6], spineThin: [14.4, 8.9], spineThick: [23.0, 14.3] },
  soft: { minimal: [40.8, 15.6], text: [47.5, 16.9], spineThin: [10.9, 8.1], spineThick: [17.4, 13.0] },
  playful: { minimal: [43.2, 16.6], text: [50.4, 18.1], spineThin: [11.5, 8.7], spineThick: [18.4, 13.9] },
  bold: { minimal: [44.1, 16.9], text: [51.4, 18.4], spineThin: [11.8, 8.8], spineThick: [18.8, 14.1] },
  adventure: { minimal: [44.6, 15.8], text: [52.1, 17.1], spineThin: [11.9, 8.2], spineThick: [19.0, 13.2] },
  timeless: { minimal: [40.8, 15.6], text: [47.5, 16.9], spineThin: [10.9, 8.1], spineThick: [17.4, 13.0] },
};

/* ── the letter widths ──────────────────────────────────────────── */

/** A pair's two faces' metrics: `head` sets the title, `body` the date / place line. */
export interface CoverFaces {
  head: FaceMetrics;
  body: FaceMetrics;
}

const faceKey = (f: { slug: string; weight: number }) => `${f.slug}@${f.weight}`;
const loadedFaces = new Map<string, FaceMetrics>();

/**
 * The pair's metrics, if already loaded (the browser loads each face's table
 * on first use; see loadCoverFaces). Null for the retired fonts, which the
 * spec doesn't cover.
 */
export function coverFacesNow(fontId: string | null | undefined): CoverFaces | null {
  const pair = pairById(fontId);
  if (!pair) return null;
  const head = loadedFaces.get(faceKey(pair.head));
  const body = loadedFaces.get(faceKey(pair.body));
  return head && body ? { head, body } : null;
}

/** Load the pair's metrics (a few KB per face, once each). Resolves null for the retired fonts. */
export async function loadCoverFaces(fontId: string | null | undefined): Promise<CoverFaces | null> {
  const pair = pairById(fontId);
  if (!pair) return null;
  await Promise.all(
    [pair.head, pair.body].map(async (f) => {
      const key = faceKey(f);
      if (loadedFaces.has(key)) return;
      const load = FACE_LOADERS[key];
      if (!load) throw new Error(`cover layout: no metrics for ${key} (run scripts/cover-metrics.ts)`);
      loadedFaces.set(key, (await load()).default);
    }),
  );
  return coverFacesNow(fontId);
}

const CHAR_INDEX = new Map(Array.from(METRIC_CHARS).map((c, i) => [c, i] as const));
const kernTables = new WeakMap<FaceMetrics, Map<string, number>>();

function kernOf(face: FaceMetrics): Map<string, number> {
  let t = kernTables.get(face);
  if (!t) {
    t = new Map();
    if (face.kern) for (const e of face.kern.split("\u0001")) t.set(e.slice(0, 2), Number(e.slice(2)));
    kernTables.set(face, t);
  }
  return t;
}

/**
 * The width of `text` in points at `sizePt`, from the metrics table: each
 * letter's advance plus the kerning between neighbours. An emoji counts as
 * the room the print gives its picture (EMOJI_ADVANCE_EM, shared/emoji.ts),
 * however many code points it is made of; any other character outside the
 * table (Urdu) counts as 0.55 em, about an average letter.
 */
export function textWidthPt(face: FaceMetrics, text: string, sizePt: number): number {
  const kern = kernOf(face);
  let units = 0;
  for (const run of splitEmoji(text)) {
    if (run.emoji) {
      units += face.upm * EMOJI_ADVANCE_EM;
      continue;
    }
    let prev = "";
    for (const ch of run.text) {
      const i = CHAR_INDEX.get(ch);
      units += i === undefined ? face.upm * 0.55 : face.adv[i]!;
      if (prev) units += kern.get(prev + ch) ?? 0;
      prev = ch;
    }
  }
  return (units / face.upm) * sizePt;
}

/* ── wrapping ───────────────────────────────────────────────────── */

/** A word, or a piece of one broken between letters (`glue`: no space before it). */
interface Token {
  text: string;
  glue: boolean;
}

/** Room for rounding: a line exactly as wide as the box fits. */
const EPS = 1e-6;

/** Fill each line with as many tokens as fit in `maxW` (a token wider than that gets a line of its own). */
function greedy(tokens: Token[], maxW: number, width: (s: string) => number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const t of tokens) {
    const next = line === "" ? t.text : line + (t.glue ? "" : " ") + t.text;
    if (line !== "" && width(next) > maxW + EPS) {
      lines.push(line);
      line = t.text;
    } else line = next;
  }
  if (line !== "") lines.push(line);
  return lines;
}

/**
 * Balanced lines: as few as greedy wrapping needs at `maxW`, at the narrowest
 * width that still gives that many (found by halving, 24 steps, far below a
 * printed dot). Fixed steps and plain arithmetic, so a browser and Node get
 * the same answer.
 */
function balanced(tokens: Token[], maxW: number, width: (s: string) => number): string[] {
  const first = greedy(tokens, maxW, width);
  if (first.length <= 1) return first;
  let lo = 0;
  let hi = maxW;
  let best = first;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    const lines = greedy(tokens, mid, width);
    if (lines.length <= first.length) {
      best = lines;
      hi = mid;
    } else lo = mid;
  }
  return best;
}

const words = (text: string): Token[] =>
  text
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => ({ text: w, glue: false }));

/** Words wider than `maxW` cut into pieces that fit, letter by letter (CSS overflow-wrap: anywhere). */
function breakWide(tokens: Token[], maxW: number, width: (s: string) => number): Token[] {
  const out: Token[] = [];
  for (const t of tokens) {
    if (width(t.text) <= maxW + EPS) {
      out.push(t);
      continue;
    }
    let piece = "";
    let glue = t.glue;
    // by letters, an emoji staying whole (shared/emoji.ts textUnits)
    for (const ch of textUnits(t.text)) {
      if (piece !== "" && width(piece + ch) > maxW + EPS) {
        out.push({ text: piece, glue });
        piece = "";
        glue = true;
      }
      piece += ch;
    }
    if (piece !== "") out.push({ text: piece, glue });
  }
  return out;
}

/** How a block of text was fitted. */
interface Fitted {
  lines: string[];
  sizePt: number;
  /** false only when even the last resort needs more lines than allowed (all lines are still drawn) */
  ok: boolean;
}

/**
 * Fit text in a box `boxWPt` wide in at most `maxLines` balanced lines,
 * shrinking from `sizePt` in 1% steps down to `minScale` (spec section 7).
 */
function fitBlock(text: string, face: FaceMetrics, sizePt: number, boxWPt: number, maxLines: number, minScale: number): Fitted {
  const tokens = words(text);
  const minPct = Math.round(minScale * 100);
  for (let pct = 100; pct >= minPct; pct--) {
    const size = (sizePt * pct) / 100;
    const width = (s: string) => textWidthPt(face, s, size);
    const lines = balanced(tokens, boxWPt, width);
    if (lines.length <= maxLines && lines.every((l) => width(l) <= boxWPt + EPS)) return { lines, sizePt: size, ok: true };
  }
  // last resort: at the smallest size, break the too-wide word between letters
  const size = (sizePt * minPct) / 100;
  const width = (s: string) => textWidthPt(face, s, size);
  const lines = balanced(breakWide(tokens, boxWPt, width), boxWPt, width);
  return { lines, sizePt: size, ok: lines.length <= maxLines };
}

/* ── front cover ────────────────────────────────────────────────── */

/** A block of centred lines on the front cover. */
export interface CoverBlock {
  /** which face sets it: the pair's heading (title) or body (date / place) face */
  role: "head" | "body";
  lines: string[];
  sizePt: number;
  lineHeight: number;
  /** top of the first line box, inches from the cover's top */
  top: number;
  /** all its line boxes, inches */
  height: number;
  /** the vertical line the lines are centred on, inches from the cover's left */
  centerX: number;
}

export interface FrontLayout {
  kind: CoverKind;
  /** the photo's printed box, or null (Just text) */
  photo: CoverBox | null;
  title: CoverBlock | null;
  date: CoverBlock | null;
  /** every rule held (lines, width, and Minimal's text clear of the photo) */
  fits: boolean;
}

/** Line `i`'s baseline in a block, in inches from the cover's top (where CSS puts it in its line box). */
export function baselineIn(block: CoverBlock, i: number, face: FaceMetrics): number {
  const em = block.sizePt / 72;
  const content = (face.asc + face.desc) / face.upm;
  return block.top + (i * block.lineHeight + (block.lineHeight - content) / 2 + face.asc / face.upm) * em;
}

/**
 * The front cover's layout. `title` and `date` are the customer's words as
 * saved (trimmed here); an empty date leaves the title alone, centred on the
 * style's line. Photo cover has no words on the front.
 */
export function layoutFront(kind: CoverKind, pair: PairId, title: string, date: string, faces: CoverFaces): FrontLayout {
  if (kind === "photo") return { kind, photo: PHOTO_COVER_PHOTO, title: null, date: null, fits: true };
  const spec = FRONT_TEXT[kind];
  const [titlePt, datePt] = COVER_SIZES_PT[pair][kind];
  const boxPt = spec.boxW * 72;
  const t = title.trim();
  const d = date.trim();
  const tf = t ? fitBlock(t, faces.head, titlePt, boxPt, FRONT_MAX_LINES, TITLE_MIN_SCALE) : null;
  const df = d ? fitBlock(d, faces.body, datePt, boxPt, FRONT_MAX_LINES, 1) : null;
  const th = tf ? (tf.lines.length * TITLE_LINE_HEIGHT * tf.sizePt) / 72 : 0;
  const dh = df ? (df.lines.length * DATE_LINE_HEIGHT * df.sizePt) / 72 : 0;
  const group = th + dh + (tf && df ? spec.gap : 0);
  const top = spec.centerY - group / 2;
  const block = (f: Fitted, role: "head" | "body", lh: number, at: number, h: number): CoverBlock => ({
    role,
    lines: f.lines,
    sizePt: f.sizePt,
    lineHeight: lh,
    top: at,
    height: h,
    centerX: COVER_IN / 2,
  });
  const titleBlock = tf ? block(tf, "head", TITLE_LINE_HEIGHT, top, th) : null;
  const dateBlock = df ? block(df, "body", DATE_LINE_HEIGHT, top + th + (tf ? spec.gap : 0), dh) : null;
  const photo = kind === "minimal" ? MINIMAL_PHOTO : null;
  // the reference's pass rule: Minimal's words at least 0.4 in below the photo, everything above 11.25 in
  const clearTop = photo ? photo.y + photo.h + 0.4 : 0.75;
  const fits = (tf?.ok ?? true) && (df?.ok ?? true) && top >= clearTop - EPS && top + group <= 11.25 + EPS;
  return { kind, photo, title: titleBlock, date: dateBlock, fits };
}

/* ── spine ──────────────────────────────────────────────────────── */

/** One line of spine text, reading top to bottom. */
export interface SpineRun {
  role: "head" | "body";
  text: string;
  sizePt: number;
  /** where the text starts, inches from the spine's top */
  start: number;
  /** how long it runs down the spine, inches */
  length: number;
  ok: boolean;
}

export interface SpineLayout {
  /** the spine's width, inches */
  width: number;
  title: SpineRun | null;
  date: SpineRun | null;
  fits: boolean;
}

/**
 * Where a spine line's baseline sits across the spine, in inches from the
 * spine's left (back-cover) edge. The line box (line height 1) is centred
 * across the width; turned a quarter clockwise, its top faces the front
 * cover (the right), so the baseline is the box's right edge less the ascent
 * and half the leading.
 */
export function spineBaselineX(spineIn: number, run: SpineRun, face: FaceMetrics): number {
  const em = run.sizePt / 72;
  const content = (face.asc + face.desc) / face.upm;
  return spineIn / 2 + em / 2 - ((SPINE_TEXT.lineHeight - content) / 2 + face.asc / face.upm) * em;
}

/** A spine line's size in points for this pair and width (the table has 0.5 and 0.8 in; others scale from 0.5). */
function spineSizePt(pair: PairId, spineIn: number, role: 0 | 1): number {
  const t = COVER_SIZES_PT[pair];
  if (Math.abs(spineIn - SPINE_THIN_IN) < 1e-9) return t.spineThin[role];
  if (Math.abs(spineIn - SPINE_THICK_IN) < 1e-9) return t.spineThick[role];
  return (t.spineThin[role] * spineIn) / SPINE_THIN_IN;
}

/** One line at the table size, shrunk in 1% steps (to 30%) until it is at most `maxLen` inches. */
function spineRun(text: string, face: FaceMetrics, role: "head" | "body", sizePt: number, maxLen: number): Omit<SpineRun, "start"> {
  const minPct = Math.round(SPINE_TEXT.minScale * 100);
  let size = sizePt;
  let len = textWidthPt(face, text, size) / 72;
  for (let pct = 100; pct >= minPct; pct--) {
    size = (sizePt * pct) / 100;
    len = textWidthPt(face, text, size) / 72;
    if (len <= maxLen + EPS) break;
  }
  return { role, text, sizePt: size, length: len, ok: len <= maxLen + 0.01 };
}

/**
 * The spine's text. Photo cover: the title from 1 in below the top, the date
 * (if any) ending 1 in above the bottom, at least 0.5 in apart. Other styles
 * (and the pattern / retired styles, which the spec leaves to us): the title
 * alone, centred along the spine.
 */
export function layoutSpine(kind: CoverKind | null, pair: PairId, title: string, date: string, spineIn: number, faces: CoverFaces): SpineLayout {
  const t = title.trim();
  const d = date.trim();
  const S = SPINE_TEXT;
  if (kind === "photo") {
    const dr = d ? spineRun(d, faces.body, "body", spineSizePt(pair, spineIn, 1), S.photoDateMax) : null;
    const dateRun = dr ? { ...dr, start: COVER_IN - S.end - dr.length } : null;
    const room = COVER_IN - 2 * S.end - (dr ? dr.length + S.gap : 0);
    const tr = t ? spineRun(t, faces.head, "head", spineSizePt(pair, spineIn, 0), room) : null;
    const titleRun = tr ? { ...tr, start: S.end } : null;
    return { width: spineIn, title: titleRun, date: dateRun, fits: (titleRun?.ok ?? true) && (dateRun?.ok ?? true) };
  }
  const tr = t ? spineRun(t, faces.head, "head", spineSizePt(pair, spineIn, 0), S.fullMax) : null;
  const titleRun = tr ? { ...tr, start: (COVER_IN - tr.length) / 2 } : null;
  return { width: spineIn, title: titleRun, date: null, fits: titleRun?.ok ?? true };
}
