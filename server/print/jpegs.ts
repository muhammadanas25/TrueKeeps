/**
 * Print JPEGs: one picture per printed SHEET, in one ZIP, for the printer
 * (owner, 2026-11-22: "jpeg according to sheet number, cover page, back, zip
 * the files"; 2026-11-28: the printer, a Noritsu QSS-3901G/3904G photo-paper
 * laser, "directly prints sheet not page separately"; docs/adr/026; names and
 * sizes from the owner's "Print File & Send to Printer" spec, 2026-12-02,
 * docs/adr/032).
 *
 * What a sheet is: one photo print of an open spread, folded in the middle:
 * the two pages the customer saw side by side in the builder (toSpreads:
 * pages 1|2, 3|4, …). The ZIP holds JPEGs only, nothing else:
 *   Sheet 01.jpg        pages 1 (left) and 2 (right)
 *   Sheet 02.jpg        …  (always two digits)
 *   Top and Back.jpg    the covers on one print: back | spine | front
 *
 * Sizes are exact, cut at the trim: no bleed and no margin.
 *   inner sheet     12 x 24 in
 *   Top and Back    12 x (24 + spine) in: 24.5 in for 5 to 10 inner sheets,
 *                   24.8 in for 11 to 16 (shared/spine.ts)
 * The PDFs keep their 3 mm bleed as a record; here each page is drawn so
 * its trim lands on the sheet and the bleed falls outside the picture.
 *
 * Resolution: 300 dpi by default, 640 dpi (the printer's native) when the
 * owner switches it on (Admin › Print queue › Print settings). A 640 dpi
 * sheet is 15,360 × 7,680 px, so pages are rendered in horizontal strips and
 * copied into one RGB buffer; memory is that buffer (354 MB at 640 dpi,
 * 78 MB at 300) plus one strip, never a whole page canvas on top.
 *
 * Why render the PDFs rather than draw the JPEGs a second way: the JPEG of a
 * page is then exactly the PDF page, pixel for pixel, whatever changes in the
 * page drawing later. pdf.js does the rendering (the same engine Firefox uses)
 * onto @napi-rs/canvas, which ships prebuilt binaries, so the server needs no
 * system packages.
 *
 * Why a hand-written ZIP: JPEGs don't compress further, so the entries are
 * STORED (no compression), and the format for that is a few dozen lines; it
 * streams to disk one entry at a time, so memory holds one page at most.
 */

import { createWriteStream, readFileSync } from "fs";
import { createRequire } from "module";
import path from "path";
import sharp from "sharp";

/** Render resolution, the same as the photos inside the PDF. */
const DPI = 300;

/* ── ZIP (stored entries) ───────────────────────────────────────── */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A ZIP written entry by entry. Call add() per file, then end(). */
function zipWriter(file: string) {
  const out = createWriteStream(file);
  let failure: unknown = null;
  out.on("error", (err) => (failure = err));
  let offset = 0;
  const central: Buffer[] = [];
  const write = (b: Buffer) =>
    new Promise<void>((resolve, reject) => {
      out.write(b, (err) => (err ? reject(err) : resolve()));
      offset += b.length;
    });
  // a fixed date (1 Jan 2026): the bytes then depend only on the pages
  const DOS_TIME = 0;
  const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
  return {
    async add(name: string, data: Buffer) {
      if (failure) throw failure;
      const nameBuf = Buffer.from(name, "utf8");
      const crc = crc32(data);
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4); // version needed
      local.writeUInt16LE(0x0800, 6); // UTF-8 names
      local.writeUInt16LE(0, 8); // stored
      local.writeUInt16LE(DOS_TIME, 10);
      local.writeUInt16LE(DOS_DATE, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(data.length, 18);
      local.writeUInt32LE(data.length, 22);
      local.writeUInt16LE(nameBuf.length, 26);
      local.writeUInt16LE(0, 28);
      const at = offset;
      await write(Buffer.concat([local, nameBuf]));
      await write(data);
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0);
      c.writeUInt16LE(20, 4);
      c.writeUInt16LE(20, 6);
      c.writeUInt16LE(0x0800, 8);
      c.writeUInt16LE(0, 10);
      c.writeUInt16LE(DOS_TIME, 12);
      c.writeUInt16LE(DOS_DATE, 14);
      c.writeUInt32LE(crc, 16);
      c.writeUInt32LE(data.length, 20);
      c.writeUInt32LE(data.length, 24);
      c.writeUInt16LE(nameBuf.length, 28);
      c.writeUInt32LE(at, 42);
      central.push(Buffer.concat([c, nameBuf]));
    },
    async end() {
      const start = offset;
      const dir = Buffer.concat(central);
      await write(dir);
      const e = Buffer.alloc(22);
      e.writeUInt32LE(0x06054b50, 0);
      e.writeUInt16LE(central.length, 8);
      e.writeUInt16LE(central.length, 10);
      e.writeUInt32LE(dir.length, 12);
      e.writeUInt32LE(start, 16);
      await write(e);
      await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())));
      if (failure) throw failure;
      return central.length;
    },
  };
}

/* ── PDF → pixels ───────────────────────────────────────────────── */

/** Resolutions the owner can choose (Admin › Print queue › Print settings). */
export const SHEET_DPI_OPTIONS = [300, 640] as const;
export type SheetDpi = (typeof SHEET_DPI_OPTIONS)[number];
export const DEFAULT_SHEET_DPI: SheetDpi = 300;

// big images go through sharp one at a time; its cache would only hold them longer
sharp.cache(false);

/** Rows rendered at a time: a 7,756 px wide strip of 512 rows is 16 MB of RGBA. */
const STRIP_ROWS = 512;
/** devicePixelRatio for pdf.js: smoothing stays on for any enlargement below 85x (see renderer()). */
const SMOOTH_ALWAYS = 64;
const PT = 72;
const MM = 72 / 25.4;

/**
 * pdf.js and the canvas, loaded only when a print job runs.
 *
 * Smoothing: pdf.js decides per image whether to smooth when it draws it
 * (`getImageSmoothingEnabled`). Unless the PDF marks the image /Interpolate,
 * which pdfkit doesn't, it turns smoothing OFF for any image it enlarges by
 * more than devicePixelRatio x 96/72, and that ratio is 1 in Node. Without
 * smoothing, an enlarged photo becomes square blocks of repeated pixels.
 * Order TK-041226-100's full-page photo printed that way (2026-12-07,
 * ADR 033). A huge devicePixelRatio makes pdf.js smooth every enlargement.
 * pdf.js reads it nowhere else we use (only its text layer, for browsers),
 * and nothing else in this server reads it. Each strip's canvas is also set
 * to high-quality smoothing, so the enlargement is cubic, not bilinear.
 * Photos are cut at 300 DPI (render.ts), so at the 300 dpi default nothing is
 * enlarged at all; this matters for the 640 dpi setting and as a backstop.
 */
async function renderer() {
  (globalThis as { devicePixelRatio?: number }).devicePixelRatio = SMOOTH_ALWAYS;
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { createCanvas } = await import("@napi-rs/canvas");
  // the standard PDF fonts (Times, Helvetica) the pages use, shipped inside pdfjs-dist
  const fonts = path.join(path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "standard_fonts") + path.sep;
  return { pdfjs, createCanvas, fonts };
}

type Renderer = Awaited<ReturnType<typeof renderer>>;
type PdfPage = Awaited<ReturnType<Awaited<ReturnType<Renderer["pdfjs"]["getDocument"]>["promise"]>["getPage"]>>;

/** An RGB picture being assembled, row-major, 3 bytes a pixel. */
interface Target {
  buf: Buffer;
  width: number;
  height: number;
}

/**
 * A picture filled with one colour. Pass `reuse` (same size) to refill it
 * instead of allocating: a 640 dpi sheet is 357 MB, and a fresh one per sheet
 * would sit in memory until the garbage collector ran.
 */
function blankTarget(width: number, height: number, hex: string, reuse?: Target): Target {
  const buf = reuse && reuse.width === width && reuse.height === height ? reuse.buf : Buffer.allocUnsafe(width * height * 3);
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex) ?? [, "ff", "ff", "ff"];
  const px = Buffer.from([parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)]);
  // fill by doubling: one pixel, then copy what is there over the rest
  px.copy(buf, 0);
  let filled = 3;
  while (filled < buf.length) {
    const n = Math.min(filled, buf.length - filled);
    buf.copy(buf, filled, 0, n);
    filled += n;
  }
  return { buf, width, height };
}

/**
 * Draw one PDF page into `t` with the page's top-left corner at (originX,
 * originY) in target pixels, painting only columns [x0, x1). Rendered strip by
 * strip so a 640 dpi page never needs a whole-page canvas.
 */
async function renderInto(r: Renderer, page: PdfPage, dpi: number, t: Target, originX: number, originY: number, x0: number, x1: number) {
  const viewport = page.getViewport({ scale: dpi / PT });
  const w = x1 - x0;
  // one canvas for every strip of this page: native canvases are freed only
  // when the garbage collector gets round to them, so new ones pile up
  const canvas = r.createCanvas(w, STRIP_ROWS);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high"; // pdf.js never sets it; save/restore keep it
  for (let y0 = 0; y0 < t.height; y0 += STRIP_ROWS) {
    const h = Math.min(STRIP_ROWS, t.height - y0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, STRIP_ROWS);
    // shift the page so this strip's corner (x0, y0) lands on the canvas's (0, 0)
    await page.render({ canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport, transform: [1, 0, 0, 1, originX - x0, originY - y0] }).promise;
    const rgb = await sharp(Buffer.from(ctx.getImageData(0, 0, w, h).data.buffer), { raw: { width: w, height: h, channels: 4 } })
      .removeAlpha()
      .raw()
      .toBuffer();
    for (let row = 0; row < h; row++) rgb.copy(t.buf, ((y0 + row) * t.width + x0) * 3, row * w * 3, (row + 1) * w * 3);
  }
}

/**
 * Encode the assembled picture. `optimiseCoding: false` matters: the
 * optimised Huffman pass holds the whole image's coefficients (1.4 GB for a
 * 640 dpi sheet, measured), while the plain pass streams in ~20 MB. It only
 * changes the file size a little, never a pixel.
 */
const toJpeg = (t: Target, dpi: number) =>
  sharp(t.buf, { raw: { width: t.width, height: t.height, channels: 3 } })
    .jpeg({ quality: 92, chromaSubsampling: "4:4:4", optimiseCoding: false })
    .withMetadata({ density: dpi })
    .toBuffer();

/* ── sizes ─────────────────────────────────────────────────────── */

/**
 * The pixel geometry of an inner sheet at `dpi`, from the PDF page size (trim
 * plus bleed on every side, in points): two trims side by side, nothing else,
 * so 12 x 24 in exactly. Exported for the tests.
 */
export function sheetGeometry(pagePt: { w: number; h: number }, bleedMm: number, dpi: number) {
  const s = dpi / PT;
  const bleed = bleedMm * MM * s; // exact, in px
  const trimW = Math.round((pagePt.w - 2 * bleedMm * MM) * s);
  const trimH = Math.round((pagePt.h - 2 * bleedMm * MM) * s);
  return {
    width: 2 * trimW,
    height: trimH,
    fold: trimW,
    // where each page's own top-left corner (its bleed corner) goes on the sheet
    left: { x: -bleed, y: -bleed },
    right: { x: trimW - bleed, y: -bleed },
  };
}

/**
 * The Top and Back print: back | spine | front, as the case is wrapped, each
 * at its trim, so 12 x (24 + spine) in exactly. `spinePt` is the spine PDF
 * page's width (spine plus its bleed). Exported for the tests.
 */
export function coverSheetGeometry(pagePt: { w: number; h: number }, spinePt: number, bleedMm: number, dpi: number) {
  const g = sheetGeometry(pagePt, bleedMm, dpi);
  const s = dpi / PT;
  const bleed = bleedMm * MM * s;
  const trimW = g.fold;
  const spineX = trimW; // where the back's trim ends
  const spineW = Math.round((spinePt - 2 * bleedMm * MM) * s);
  const frontX = spineX + spineW;
  return {
    width: frontX + trimW,
    height: g.height,
    spineX,
    spineW,
    frontX,
    // each PDF page's own top-left corner (its bleed corner) on the sheet
    back: { x: -bleed, y: -bleed },
    spine: { x: spineX - bleed, y: -bleed },
    front: { x: frontX - bleed, y: -bleed },
  };
}

/* ── names and the ZIP ─────────────────────────────────────────── */

const two = (n: number) => String(n).padStart(2, "0");

/** The covers' file name in the ZIP. */
export const TOP_AND_BACK_JPEG = "Top and Back.jpg";

/** An inner sheet's file name: "Sheet 01.jpg", "Sheet 02.jpg", … (`sheet` counts from 1). */
export const sheetJpegName = (sheet: number): string => `Sheet ${two(sheet)}.jpg`;

/** How many JPEGs a book's ZIP holds: one per inner sheet, plus the Top and Back. */
export const jpegCount = (interiorPages: number) => Math.ceil(interiorPages / 2) + 1;

export interface JpegZipOptions {
  /** 300 (default) or 640 */
  dpi?: SheetDpi;
  /** the book's paper colour, for the empty half of a last sheet with one page */
  paper?: string;
  /** the bleed composeInterior and composeCover drew, in mm (PRINT_SPEC.bleedMm) */
  bleedMm: number;
}

/**
 * Write the ZIP of JPEGs for one order: the inner sheets in book order, then
 * the Top and Back. `coverPdf` is composeCover's: the front on page 1, the
 * back on page 2, the spine on page 3. Returns how many JPEGs it holds.
 */
export async function composeJpegZip(
  interiorPdf: string,
  coverPdf: string,
  zipPath: string,
  info: JpegZipOptions,
): Promise<{ files: number; sheets: number; dpi: SheetDpi }> {
  const dpi: SheetDpi = info.dpi ?? DEFAULT_SHEET_DPI;
  const r = await renderer();
  const open = (file: string) => r.pdfjs.getDocument({ data: new Uint8Array(readFileSync(file)), disableFontFace: true, standardFontDataUrl: r.fonts, verbosity: 0 }).promise;
  const coverDoc = await open(coverPdf);
  if (coverDoc.numPages < 3) {
    await coverDoc.destroy();
    throw new Error(`cover.pdf has ${coverDoc.numPages} pages; the Top and Back needs front, back and spine`);
  }
  const zip = zipWriter(zipPath);
  let jpegs = 0;
  let sheets = 0;
  try {
    const doc = await open(interiorPdf);
    try {
      let sheet: Target | undefined;
      for (let p = 1; p <= doc.numPages; p += 2) {
        sheets++;
        const left = await doc.getPage(p);
        const right = p + 1 <= doc.numPages ? await doc.getPage(p + 1) : null;
        const [, , pw, ph] = left.view;
        const g = sheetGeometry({ w: pw, h: ph }, info.bleedMm, dpi);
        const t = blankTarget(g.width, g.height, info.paper ?? "#ffffff", sheet);
        sheet = t;
        await renderInto(r, left, dpi, t, g.left.x, g.left.y, 0, g.fold);
        if (right) await renderInto(r, right, dpi, t, g.right.x, g.right.y, g.fold, g.width);
        left.cleanup();
        right?.cleanup();
        await zip.add(sheetJpegName(sheets), await toJpeg(t, dpi));
        jpegs++;
      }
    } finally {
      await doc.destroy();
    }

    // back | spine | front on one print
    const back = await coverDoc.getPage(2);
    const front = await coverDoc.getPage(1);
    const spine = await coverDoc.getPage(3);
    const [, , pw, ph] = back.view;
    const cg = coverSheetGeometry({ w: pw, h: ph }, spine.view[2], info.bleedMm, dpi);
    const t = blankTarget(cg.width, cg.height, "#ffffff");
    await renderInto(r, back, dpi, t, cg.back.x, cg.back.y, 0, cg.spineX);
    await renderInto(r, spine, dpi, t, cg.spine.x, cg.spine.y, cg.spineX, cg.frontX);
    await renderInto(r, front, dpi, t, cg.front.x, cg.front.y, cg.frontX, cg.width);
    back.cleanup();
    front.cleanup();
    spine.cleanup();
    await zip.add(TOP_AND_BACK_JPEG, await toJpeg(t, dpi));
    jpegs++;
  } finally {
    await coverDoc.destroy();
  }
  await zip.end();
  return { files: jpegs, sheets, dpi };
}
