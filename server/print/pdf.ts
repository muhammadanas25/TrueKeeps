/**
 * Print PDFs — the book's pages and cover as files a printer can use.
 *
 * Input: the order's frozen book document and the manifest from
 * server/print/render.ts (every placed photo already cut from its HD original
 * with the customer's framing, at up to 300 DPI). Output: two PDFs streamed to
 * disk, never held whole in memory:
 *   interior.pdf  one PDF page per book page, trim 12×12 in + 3 mm bleed
 *   cover.pdf     the front cover (page 1) and back cover (page 2), same trim
 *                 + bleed, each cover style drawn as the preview draws it,
 *                 and the spine (page 3), its width from the sheet count
 *
 * The print spec (trim, bleed) is PRINT_SPEC below. The PDFs keep their
 * 3 mm bleed as a record, but the printer gets the JPEGs, which jpegs.ts cuts
 * exactly at the trim (owner's print file spec, 2026-12-02: no bleed, no
 * margin).
 *
 * Page geometry is transcribed from builder.css, the same source
 * client/src/features/builder/print.ts uses for slot sizes:
 *   - .bb-page padding 7.5% → content box 0.075 … 0.925
 *   - single / duo / duo-side / trio-strip: flex/grid inside that box
 *   - collage: the c0/c1/c2 absolute rules, with their small rotations
 *   - grid (the layout engine): each slot's own rectangle (page.frames)
 *   - full, and grid cells touching an edge: run out into the bleed
 * Photos are drawn into their slot with cover fit, so the pixels the renderer
 * cut land exactly where the editor showed them. Page colours come from the
 * client's own palette code (bookTheme / deriveTheme).
 *
 * Lettering: the book's font pair, embedded (server/print/fonts.ts), heading
 * face for titles and body face for the line under them and captions. Books
 * made before the pairs print in the standard PDF fonts (Helvetica / Times)
 * they always printed in. Covers made before 2026-11-22 in the retired styles
 * keep their simplified layout.
 */

import PDFDocument from "pdfkit";
import { createWriteStream } from "fs";
import sharp from "sharp";
import type { BuilderDocument } from "@shared/document";
import { bookTheme, contrastRatio, deriveTheme } from "../../client/src/features/builder/palette";
import { LOGO_PATHS, LOGO_VIEWBOX } from "./logo";
import { sheetsFor, spineWidthIn } from "@shared/spine";
import {
  FRONT_TEXT,
  MINIMAL_PHOTO,
  PHOTO_COVER_PHOTO,
  baselineIn,
  coverKind,
  layoutFront,
  layoutSpine,
  loadCoverFaces,
  spineBaselineX,
  type CoverBlock,
  type CoverFaces,
  type SpineRun,
} from "@shared/cover-layout";
import type { PairId } from "@shared/fonts";
import { BACK_LOGO_W_IN, BACK_MARGIN_IN, BACK_QR_IN, BACK_TRIM_IN, LOGO_INDIGO, QR_PATHS, QR_TILE_PAD_IN, QR_VIEWBOX } from "@shared/back-cover";
import { PATTERN_COVER_UNITS, PATTERN_PLATE, patternById, type CoverPattern } from "@shared/patterns";
import { CAPTION_SIZE } from "../../client/src/features/builder/data";
import { applyPhotoFilter, effectiveFilter, isFiltered } from "@shared/photo-filters";
import { emojiHeight, emojiLine, emojiText, emojiWidth, loadEmoji, type EmojiImages } from "./emoji";
import { mediaStore } from "../media";
import { printFonts, type PrintFonts } from "./fonts";
import { renderSlot, type PrintManifest } from "./render";

const PT_PER_IN = 72;
const MM = PT_PER_IN / 25.4;

/** The default print spec (owner's choice until the printer confirms theirs). */
export const PRINT_SPEC = {
  trimInches: { w: 12, h: 12 },
  bleedMm: 3,
  /** below this a photo is flagged as possibly soft */
  warnDpi: 200,
};

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Slot extends Box {
  rotate?: number;
}

/** Slot rectangles as fractions of the page for the named layouts. */
function namedSlots(layout: string, mirror: boolean): Slot[] {
  const c = { x: 0.075, y: 0.075, w: 0.85, h: 0.85 };
  switch (layout) {
    case "full":
      return [{ x: 0, y: 0, w: 1, h: 1 }];
    case "single":
      return [c];
    case "duo":
      return [
        { x: c.x, y: c.y, w: c.w, h: 0.4 },
        { x: c.x, y: c.y + 0.45, w: c.w, h: 0.4 },
      ];
    case "duo-side":
      return [
        { x: c.x, y: c.y, w: 0.4, h: c.h },
        { x: c.x + 0.45, y: c.y, w: 0.4, h: c.h },
      ];
    case "trio-strip": {
      const h = 0.26 * (4 / 3);
      const y = (1 - h) / 2;
      return [0, 1, 2].map((i) => ({ x: c.x + i * (0.26 + 0.035), y, w: 0.26, h }));
    }
    case "collage":
      return mirror
        ? [
            { x: 1 - 0.07 - 0.56, y: 0.08, w: 0.56, h: 0.56, rotate: 2.5 },
            { x: 0.06, y: 0.22, w: 0.38, h: 0.38, rotate: -2 },
            { x: 1 - 0.22 - 0.48, y: 1 - 0.07 - 0.34, w: 0.48, h: 0.34, rotate: -1.2 },
          ]
        : [
            { x: 0.07, y: 0.08, w: 0.56, h: 0.56, rotate: -2.5 },
            { x: 1 - 0.06 - 0.38, y: 0.22, w: 0.38, h: 0.38, rotate: 2 },
            { x: 0.22, y: 1 - 0.07 - 0.34, w: 0.48, h: 0.34, rotate: 1.2 },
          ];
    default:
      return [];
  }
}

type Pdf = InstanceType<typeof PDFDocument>;

function newPdf(title: string): { pdf: Pdf; W: number; H: number; B: number } {
  const W = PRINT_SPEC.trimInches.w * PT_PER_IN;
  const H = PRINT_SPEC.trimInches.h * PT_PER_IN;
  const B = PRINT_SPEC.bleedMm * MM;
  const pdf = new PDFDocument({ autoFirstPage: false, compress: true, info: { Title: title, Producer: "TrueKeeps", Creator: "TrueKeeps print pipeline" } });
  return { pdf, W, H, B };
}

function addPage(pdf: Pdf, W: number, H: number, B: number, colour: string) {
  pdf.addPage({ size: [W + 2 * B, H + 2 * B], margin: 0 });
  // Trim and bleed boxes tell the printer where the cut goes.
  const dict = (pdf.page as unknown as { dictionary: { data: Record<string, unknown> } }).dictionary.data;
  dict.TrimBox = [B, B, B + W, B + H];
  dict.BleedBox = [0, 0, W + 2 * B, H + 2 * B];
  pdf.rect(0, 0, W + 2 * B, H + 2 * B).fill(colour);
}

/**
 * Stream the document into `path` as it is drawn. Returns `end()`: call it
 * after the last page; it resolves once the file is completely on disk. Any
 * stream error is held and re-thrown by end(), never left unhandled.
 */
function streamTo(pdf: Pdf, path: string): { end: () => Promise<void> } {
  let failure: unknown = null;
  const written = new Promise<void>((resolve, reject) => {
    const out = createWriteStream(path);
    out.on("finish", () => resolve());
    out.on("error", reject);
    pdf.on("error", reject);
    pdf.pipe(out);
  }).catch((err) => {
    failure = err;
  });
  return {
    end: async () => {
      pdf.end();
      await written;
      if (failure) throw failure;
    },
  };
}

export interface InteriorResult {
  pages: number;
  /** slots drawn from a photo below PRINT_SPEC.warnDpi */
  lowDpi: number;
  /** slots with no rendered photo (see manifest.problems) */
  missing: number;
}

/**
 * Compose interior.pdf. Pages are drawn in book order; each slot's rendered
 * photo is read from storage, drawn, and dropped before the next is read.
 */
export async function composeInterior(doc: BuilderDocument, manifest: PrintManifest, path: string): Promise<InteriorResult> {
  const { pdf, W, H, B } = newPdf(doc.title || "TrueKeeps book");
  const byPage = new Map<number, PrintManifest["items"]>();
  for (const it of manifest.items) byPage.set(it.page, [...(byPage.get(it.page) ?? []), it]);
  const base = bookTheme(doc.themeId, doc.pageColor);
  const edge = doc.edge ?? "clean";
  let lowDpi = 0;
  let missing = 0;
  const fonts = await printFonts(pdf, doc.fontId);
  const emo = await loadEmoji([doc.title, doc.subtitle, ...doc.pages.map((p) => p.caption)]);

  // Write as we go: PDFKit streams finished objects to the file, so memory stays flat.
  const file = streamTo(pdf, path);

  for (let p = 0; p < doc.pages.length; p++) {
    const page = doc.pages[p];
    const theme = page.bg ? deriveTheme(base, page.bg) : base;
    addPage(pdf, W, H, B, theme.page);

    if (page.layout === "title") {
      const title = doc.title || "";
      pdf.fillColor(theme.ink).font(fonts.head).fontSize(W * 0.07);
      emojiText(pdf, emo, title, B + W * 0.1, B + H * 0.38, { width: W * 0.8, align: "center" });
      const below = pdf.y + H * 0.02;
      pdf.rect(B + W / 2 - W * 0.07, below, W * 0.14, 2).fill(theme.accent);
      if (doc.subtitle) {
        pdf.fillColor(theme.ink).opacity(0.65).font(fonts.label).fontSize(W * 0.03);
        emojiText(pdf, emo, doc.subtitle.toUpperCase(), B + W * 0.1, below + H * 0.03, { width: W * 0.8, align: "center", characterSpacing: W * 0.003 });
        pdf.opacity(1);
      }
      continue;
    }

    const slots: Slot[] =
      page.layout === "grid" ? (page.frames ?? []).map((f) => ({ x: f.x, y: f.y, w: f.w, h: f.h })) : namedSlots(page.layout, Boolean(page.mirror));
    const items = byPage.get(p) ?? [];

    for (let i = 0; i < page.slots.length; i++) {
      const fr = slots[i] ?? { x: 0, y: 0, w: 1, h: 1 };
      const item = items.find((it) => it.slot === i);
      const touches = { l: fr.x <= 0.001, t: fr.y <= 0.001, r: fr.x + fr.w >= 0.999, b: fr.y + fr.h >= 0.999 };
      const bleedCell = page.layout === "full" || (page.layout === "grid" && (touches.l || touches.t || touches.r || touches.b));
      // run edge-touching slots out into the bleed so the cut never shows paper
      const box: Box = {
        x: B + fr.x * W - (touches.l ? B : 0),
        y: B + fr.y * H - (touches.t ? B : 0),
        w: fr.w * W + (touches.l ? B : 0) + (touches.r ? B : 0),
        h: fr.h * H + (touches.t ? B : 0) + (touches.b ? B : 0),
      };
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;

      pdf.save();
      if (fr.rotate) pdf.rotate(fr.rotate, { origin: [cx, cy] });
      if (edge === "soft" && !bleedCell) pdf.roundedRect(box.x, box.y, box.w, box.h, W * 0.022).clip();
      else pdf.rect(box.x, box.y, box.w, box.h).clip();
      if (item) {
        const jpeg = await mediaStore.get(item.key);
        pdf.image(jpeg, box.x, box.y, { cover: [box.w, box.h], align: "center", valign: "center" });
        if (item.dpi < PRINT_SPEC.warnDpi) lowDpi++;
      } else {
        missing++;
        pdf.rect(box.x, box.y, box.w, box.h).fill(theme.soft);
      }
      pdf.restore();

      if (edge === "border" && !bleedCell) {
        const bw = W * 0.011;
        pdf.save();
        if (fr.rotate) pdf.rotate(fr.rotate, { origin: [cx, cy] });
        pdf.lineWidth(bw).strokeColor("#FFFFFF").rect(box.x - bw / 2, box.y - bw / 2, box.w + bw, box.h + bw).stroke();
        pdf.restore();
      }
    }

    const caption = page.caption?.trim();
    if (caption && !doc.captionsHidden) {
      // golden-ratio type scale (CAPTION_SIZE in the client's data.ts); handwriting reads small
      const size = W * (doc.fontId === "script" ? 0.03 : CAPTION_SIZE);
      pdf.font(fonts.body).fontSize(size);
      if (page.layout === "full") {
        const tw = Math.min(emojiWidth(pdf, caption) + size * 2, W * 0.86);
        const y = B + H * 0.93 - size * 1.6;
        pdf.save().fillColor(theme.page).opacity(0.88).roundedRect(B + (W - tw) / 2, y, tw, size * 1.6, size * 0.8).fill().restore();
        emojiText(pdf.fillColor(theme.ink), emo, caption, B + (W - tw) / 2, y + size * 0.3, { width: tw, align: "center", lineBreak: false, ellipsis: true });
      } else if (page.layout === "grid") {
        // the band the page's photos made room for (captionFrames): 86% down to the foot
        emojiText(pdf.fillColor(theme.ink), emo, caption, B + W * 0.08, B + H * 0.9, { width: W * 0.84, height: H * 0.07, align: "center", ellipsis: true });
      } else {
        emojiText(pdf.fillColor(theme.ink), emo, caption, B + W * 0.075, B + H * 0.937, { width: W * 0.85, align: "center", lineBreak: false, ellipsis: true });
      }
    }
  }

  await file.end();
  return { pages: doc.pages.length, lowDpi, missing };
}

/**
 * A cover pattern across the whole page, bleed included (shared/patterns.ts).
 * The tile grid starts at the trim's top-left corner, as the preview's does,
 * so the same flowers sit in the same places; the bleed gets the tiles that
 * run off the edge.
 */
function drawPattern(pdf: Pdf, pat: CoverPattern, W: number, H: number, B: number) {
  const u = W / PATTERN_COVER_UNITS;
  const t = pat.tile * u;
  pdf.save();
  pdf.rect(0, 0, W + 2 * B, H + 2 * B).fill(pat.ground);
  pdf.rect(0, 0, W + 2 * B, H + 2 * B).clip();
  for (let ty = B - Math.ceil(B / t) * t; ty < H + 2 * B; ty += t)
    for (let tx = B - Math.ceil(B / t) * t; tx < W + 2 * B; tx += t)
      for (const sh of pat.shapes) {
        const x = tx + sh.x * u;
        const y = ty + sh.y * u;
        pdf.save().fillOpacity(sh.opacity ?? 1);
        if (sh.kind === "circle") pdf.circle(x, y, sh.r * u).fill(sh.fill);
        else pdf.rotate(sh.rotate, { origin: [x, y] }).ellipse(x, y, sh.rx * u, sh.ry * u).fill(sh.fill);
        pdf.restore();
      }
  pdf.restore();
}


/**
 * The logo's colour on a page (owner, 2026-11-22: "condition for logo with
 * matching to color"): indigo when it reads clearly (WCAG 4.5:1 or better),
 * otherwise white. Measured, so a custom page colour works too.
 */
export function logoColourOn(pageHex: string): string {
  return contrastRatio(LOGO_INDIGO, pageHex) >= 4.5 ? LOGO_INDIGO : "#FFFFFF";
}

/**
 * The back cover's marks, as the "Album Back Template" places them
 * (shared/back-cover.ts): the logo in the bottom left and the QR in the
 * bottom right, 0.5 in in from the trim (not the bleed), sized from the
 * template and scaled to this trim, so a different trim keeps the same
 * proportions. Both take the page's logo colour; on a dark page the QR sits
 * on a white tile so phones can read it.
 */
function drawBack(pdf: Pdf, W: number, H: number, B: number, pageHex: string): void {
  const u = W / BACK_TRIM_IN; // points per template inch on this trim
  const margin = BACK_MARGIN_IN * u;
  const ink = logoColourOn(pageHex);
  const bottom = B + H - margin;

  // the logo, bottom left
  const logoW = BACK_LOGO_W_IN * u;
  const ls = logoW / LOGO_VIEWBOX.w;
  pdf.save();
  pdf.translate(B + margin, bottom - LOGO_VIEWBOX.h * ls).scale(ls);
  for (const d of LOGO_PATHS) pdf.path(d).fill(ink);
  pdf.restore();

  // the QR, bottom right; on a dark page, Indigo on a white tile
  const q = BACK_QR_IN * u;
  const qx = B + W - margin - q;
  const qy = bottom - q;
  const onTile = ink !== LOGO_INDIGO;
  if (onTile) {
    const pad = QR_TILE_PAD_IN * u;
    pdf.save().roundedRect(qx - pad, qy - pad, q + 2 * pad, q + 2 * pad, pad / 2).fill("#FFFFFF").restore();
  }
  const qs = q / QR_VIEWBOX;
  pdf.save();
  pdf.translate(qx, qy).scale(qs);
  for (const d of QR_PATHS) pdf.path(d).fill(onTile ? LOGO_INDIGO : ink);
  pdf.restore();
}

/**
 * The cover photo cut to w × h inches at 300 DPI (cover-fit, centred), or
 * null; with its filter (ADR 040): the cover frame's own, else the book's.
 */
async function coverPhoto(manifest: PrintManifest, wIn: number, hIn: number, doc?: BuilderDocument): Promise<Buffer | null> {
  if (!manifest.cover) return null;
  // framed in the editor (CoverAdjust.tsx): cut it exactly as page photos are cut
  const frame = doc?.coverFrame;
  if (frame && frame.photoId === manifest.cover.photoId) {
    const filter = effectiveFilter(frame.filter, doc?.photoFilter);
    const r = await renderSlot(await mediaStore.get(manifest.cover.originalKey), { w: wIn, h: hIn }, { ...frame, filter });
    return r.jpeg;
  }
  return filteredCut(await mediaStore.get(manifest.cover.originalKey), Math.round(wIn * 300), Math.round(hIn * 300), doc?.photoFilter);
}

/**
 * A photo cover-fitted (centred) to w × h px, with a filter if it has one,
 * as JPEG. The filter goes on the cut, so its vignette is the frame's.
 */
async function filteredCut(original: Buffer, w: number, h: number, filter: string | null | undefined): Promise<Buffer> {
  const cut = sharp(original).rotate().resize(w, h, { fit: "cover", position: "centre", withoutEnlargement: false });
  if (!isFiltered(filter)) return cut.jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toBuffer();
  const { data, info } = await cut.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  applyPhotoFilter(data, info.width, info.height, info.channels, filter);
  return sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels as 3 } })
    .jpeg({ quality: 92, chromaSubsampling: "4:4:4" })
    .toBuffer();
}

/**
 * The title and the line under it for the covers the cover spec doesn't
 * cover: the pattern cover's plate, and any cover in a retired font (no
 * metrics, so no shared layout; these books print in the standard PDF fonts
 * as they always did). Centred on `cx`, vertically centred on `cy`, at most
 * `maxW` wide. The title steps down in size until it is two lines at most;
 * the line under it wraps rather than being cut (spec section 7: never "...").
 */
function coverWords(pdf: Pdf, emo: EmojiImages, doc: BuilderDocument, fonts: PrintFonts, theme: ReturnType<typeof bookTheme>, W: number, cx: number, cy: number, maxW = W * 0.5) {
  const title = (doc.title || "").trim();
  const sub = (doc.subtitle ?? "").trim();
  let size = W * (doc.fontId === "script" ? 0.07 : 0.054);
  const titleFont = fonts.head;
  pdf.font(titleFont).fontSize(size);
  while (title && emojiHeight(pdf, title, { width: maxW, align: "center" }) > size * 2.5 && size > W * 0.03) {
    size *= 0.94;
    pdf.fontSize(size);
  }
  const titleH = title ? emojiHeight(pdf, title, { width: maxW, align: "center" }) : 0;
  const subSize = size / 1.618;
  const gap = size * 0.4;
  pdf.font(fonts.body).fontSize(subSize);
  const subH = sub ? emojiHeight(pdf, sub, { width: maxW, align: "center" }) : 0;
  const total = titleH + (sub ? gap + subH : 0);
  let y = cy - total / 2;
  if (title) {
    emojiText(pdf.fillColor(theme.ink).font(titleFont).fontSize(size), emo, title, cx - maxW / 2, y, { width: maxW, align: "center" });
    y += titleH;
  }
  if (sub) {
    y += gap;
    emojiText(pdf.fillColor(theme.ink).font(fonts.body).fontSize(subSize), emo, sub, cx - maxW / 2, y, { width: maxW, align: "center" });
  }
}

/**
 * Draw one block of the shared cover layout (shared/cover-layout.ts): each
 * line on its own, centred on the block's centre line at the baseline the
 * layout gives, never wrapped again here. `ox`, `oy` are the trim's top-left
 * corner on this page, in points.
 */
function drawCoverBlock(pdf: Pdf, emo: EmojiImages, block: CoverBlock, font: string, faces: CoverFaces, ink: string, ox: number, oy: number) {
  const face = block.role === "head" ? faces.head : faces.body;
  pdf.font(font).fontSize(block.sizePt).fillColor(ink);
  block.lines.forEach((line, i) => {
    const w = emojiWidth(pdf, line);
    emojiLine(pdf, emo, line, ox + block.centerX * PT_PER_IN - w / 2, oy + baselineIn(block, i, face) * PT_PER_IN);
  });
}

/**
 * Compose cover.pdf: page 1 the front, page 2 the back, page 3 the spine
 * (owner, 2026-11-30: the spine is printed on the covers sheet, between back
 * and front; its width is an estimate until the binder measures a book,
 * shared/spine.ts).
 *
 * The front follows the cover spec (truekeeps-cover-layout/SPEC.md, owner
 * 2026-12-03) through the layout the preview also uses
 * (shared/cover-layout.ts), so the lines break in the same places:
 *   classic ("Minimal")   the photo 8 x 6 in at (2, 1.25) in, the title and
 *                         date centred together around 9.0 in, 8 in wide
 *   moment ("Photo cover") the photo 11 x 11 in inside a 0.5 in border, no
 *                         words (they go on the spine)
 *   minimal ("Just text") the title and date centred around 5.6 in, 9 in wide
 *   pattern               the pattern across the cover and bleed, the words
 *                         on a plate whose top is on the 61.8% line
 *   older styles          the photo full-bleed with the title in a band at
 *                         the foot, as these books printed before
 * The back is the page colour with the "Album Back Template" marks: the logo
 * bottom left, the QR bottom right (drawBack, shared/back-cover.ts), indigo
 * or white by contrast (logoColourOn).
 * Page 3 is the spine (drawSpine): 0.5 in wide up to 10 inner sheets, 0.8 in
 * from 11 (shared/spine.ts; `opts.sheets`, else the document's pages), with
 * the spec's spine text (layoutSpine). A book in a retired font keeps the
 * older layout for its words (coverWords, drawLegacySpine).
 */
export async function composeCover(doc: BuilderDocument, manifest: PrintManifest, path: string, opts: { sheets?: number } = {}): Promise<{ pages: number }> {
  const { pdf, W, H, B } = newPdf(`${doc.title || "TrueKeeps book"} (cover)`);
  const theme = bookTheme(doc.themeId, doc.pageColor);
  const file = streamTo(pdf, path);
  const inch = PT_PER_IN;
  const style = doc.coverStyle;
  const fonts = await printFonts(pdf, doc.fontId);
  const faces = await loadCoverFaces(doc.fontId);
  const emo = await loadEmoji([doc.title, doc.subtitle]);
  const pair = doc.fontId as PairId;
  const kind = coverKind(style);
  const title = doc.title ?? "";
  const date = doc.subtitle ?? "";

  // ── front
  addPage(pdf, W, H, B, theme.page);
  const photoAt = async (box: { x: number; y: number; w: number; h: number }) => {
    const img = await coverPhoto(manifest, box.w, box.h, doc);
    const [x, y, w, h] = [B + box.x * inch, B + box.y * inch, box.w * inch, box.h * inch];
    if (img) pdf.image(img, x, y, { width: w, height: h });
    else pdf.rect(x, y, w, h).fill(theme.soft);
  };
  if (kind === "minimal" || kind === "text") {
    if (kind === "minimal") await photoAt(MINIMAL_PHOTO);
    if (faces) {
      const L = layoutFront(kind, pair, title, date, faces);
      if (L.title) drawCoverBlock(pdf, emo, L.title, fonts.head, faces, theme.ink, B, B);
      if (L.date) drawCoverBlock(pdf, emo, L.date, fonts.body, faces, theme.ink, B, B);
    } else {
      // a retired font: its own words, on the spec's centre line and width
      const spec = FRONT_TEXT[kind];
      coverWords(pdf, emo, doc, fonts, theme, W, B + W / 2, B + spec.centerY * inch, spec.boxW * inch);
    }
  } else if (style === "moment") {
    const img = await coverPhoto(manifest, PHOTO_COVER_PHOTO.w, PHOTO_COVER_PHOTO.h, doc);
    if (img) pdf.image(img, B + PHOTO_COVER_PHOTO.x * inch, B + PHOTO_COVER_PHOTO.y * inch, { width: PHOTO_COVER_PHOTO.w * inch, height: PHOTO_COVER_PHOTO.h * inch });
  } else if (style === "pattern") {
    drawPattern(pdf, patternById(doc.coverPattern), W, H, B);
    const pat = patternById(doc.coverPattern);
    const P = PATTERN_PLATE;
    pdf.rect(B + P.x * W, B + P.y * H, P.w * W, P.h * H).fill(pat.plate);
    coverWords(pdf, emo, doc, fonts, { ...theme, ink: pat.ink, accent: pat.ink }, W, B + (P.x + P.w / 2) * W, B + (P.y + P.h / 2) * H);
  } else {
    // older styles (Full photo, Framed, Split, Truekeeps Design): as before
    if (manifest.cover) {
      const px = Math.round((PRINT_SPEC.trimInches.w + (2 * PRINT_SPEC.bleedMm) / 25.4) * 300);
      const jpeg = await filteredCut(await mediaStore.get(manifest.cover.originalKey), px, px, doc.photoFilter);
      pdf.image(jpeg, 0, 0, { width: W + 2 * B, height: H + 2 * B });
    }
    if (doc.title) {
      const size = W * 0.054;
      pdf.save().fillColor("#000000").opacity(0.35).rect(0, B + H * 0.72, W + 2 * B, H * 0.28 + B).fill().restore();
      pdf.fillColor("#FFFFFF").font(fonts.head).fontSize(size);
      emojiText(pdf, emo, doc.title, B + W * 0.08, B + H * 0.78, { width: W * 0.84, align: "left" });
      if (doc.subtitle) emojiText(pdf.font(fonts.body).fontSize(size / 1.618), emo, doc.subtitle, B + W * 0.08, pdf.y, { width: W * 0.84 });
    }
  }

  // ── back: the page colour, or a patterned book's ground
  const backColour = style === "pattern" ? patternById(doc.coverPattern).ground : theme.page;
  addPage(pdf, W, H, B, backColour);
  drawBack(pdf, W, H, B, backColour);

  // ── spine (page 3): the back's colour, the title in the book's heading font
  const spineInk = contrastRatio(theme.ink, backColour) >= 4.5 ? theme.ink : logoColourOn(backColour);
  const spineIn = spineWidthIn(opts.sheets ?? sheetsFor(doc.pages?.length ?? 0));
  const spinePage = spineBlank(pdf, H, B, spineIn * inch, backColour);
  if (faces) {
    const L = layoutSpine(kind, pair, title, date, spineIn, faces);
    if (L.title) drawSpineRun(pdf, emo, spinePage, spineIn, L.title, fonts.head, faces, spineInk);
    if (L.date) drawSpineRun(pdf, emo, spinePage, spineIn, L.date, fonts.body, faces, spineInk);
  } else drawLegacySpine(pdf, emo, spinePage, H, spineIn * inch, spineInk, title, fonts.head);

  await file.end();
  return { pages: 3 };
}

/**
 * The spine as its own PDF page: S wide by the cover's height, with the 3 mm
 * bleed all round, in the back cover's colour, so the Top and Back print
 * reads back | spine | front as one wrap (jpegs.ts). Returns the trim's
 * top-left corner on the page, in points.
 */
function spineBlank(pdf: Pdf, H: number, B: number, S: number, ground: string): { ox: number; oy: number } {
  pdf.addPage({ size: [S + 2 * B, H + 2 * B], margin: 0 });
  const dict = (pdf.page as unknown as { dictionary: { data: Record<string, unknown> } }).dictionary.data;
  dict.TrimBox = [B, B, B + S, B + H];
  dict.BleedBox = [0, 0, S + 2 * B, H + 2 * B];
  pdf.rect(0, 0, S + 2 * B, H + 2 * B).fill(ground);
  return { ox: B, oy: B };
}

/**
 * One line of spine text from the shared layout (shared/cover-layout.ts
 * layoutSpine): turned a quarter clockwise so it reads top to bottom with the
 * letters' tops towards the front cover, starting `run.start` inches from the
 * top, its baseline where spineBaselineX puts it (the line box centred across
 * the spine), as the preview's CSS places it.
 */
function drawSpineRun(pdf: Pdf, emo: EmojiImages, at: { ox: number; oy: number }, spineIn: number, run: SpineRun, font: string, faces: CoverFaces, ink: string): void {
  const face = run.role === "head" ? faces.head : faces.body;
  pdf.save();
  pdf.translate(at.ox + spineBaselineX(spineIn, run, face) * PT_PER_IN, at.oy + run.start * PT_PER_IN).rotate(90);
  emojiLine(pdf.font(font).fontSize(run.sizePt).fillColor(ink), emo, run.text, 0, 0);
  pdf.restore();
}

/**
 * The spine of a book in a retired font (no shared layout for those): the
 * title top to bottom, centred, at half the spine's width up to 20 pt, shrunk
 * to fit between 1 in clear ends, its capitals centred across the spine.
 */
function drawLegacySpine(pdf: Pdf, emo: EmojiImages, at: { ox: number; oy: number }, H: number, S: number, ink: string, title: string, font: string): void {
  const text = title.trim();
  if (!text) return;
  const room = H - 2 * PT_PER_IN;
  let size = Math.min(S * 0.5, 20);
  pdf.font(font).fontSize(size);
  const w = emojiWidth(pdf, text);
  if (w > room) {
    size *= room / w;
    pdf.fontSize(size);
  }
  const width = emojiWidth(pdf, text);
  // pdfkit puts the baseline at y + ascender; centre the capitals on the axis
  const f = (pdf as unknown as { _font: { ascender: number; capHeight?: number } })._font;
  const asc = (f.ascender / 1000) * size;
  const cap = ((f.capHeight || f.ascender * 0.7) / 1000) * size;
  pdf.save();
  pdf.translate(at.ox + S / 2, at.oy + H / 2).rotate(90);
  // the baseline is asc below the line top pdf.text would use (-asc + cap / 2)
  emojiLine(pdf.fillColor(ink), emo, text, -width / 2, cap / 2);
  pdf.restore();
}
