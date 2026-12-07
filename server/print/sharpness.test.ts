/**
 * Checks that print files never enlarge a photo into square blocks
 * (order TK-041226-100, 2026-12-07, docs/adr/033).
 * Run: npx tsx server/print/sharpness.test.ts [640]   (exits 1 on a failure)
 *
 * Two places could enlarge a low-resolution photo:
 *  1. render.ts, cutting a slot from the original. It must always cut at the
 *     full 300 DPI, enlarging with Lanczos, and still report the photo's own
 *     DPI for the warnings.
 *  2. jpegs.ts, drawing the PDF into the printer's sheets with pdf.js. pdf.js
 *     turns smoothing off for big enlargements unless told otherwise.
 *
 * How blocks are detected: a photo of hard black and white stripes, 4 photo
 * pixels wide, at 100 DPI on a 12 in page. Enlarged 3x (or 6.4x at 640 dpi)
 * without smoothing, each stripe edge stays a single-pixel jump from black to
 * white. Smoothed, the edge is spread over several pixels, so no neighbouring
 * pair of pixels differs by much. The test measures the largest step between
 * neighbours along a row in the middle of the page.
 */

import assert from "node:assert/strict";
import { createWriteStream, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import { composeJpegZip, type SheetDpi } from "./jpegs";
import { renderSlot } from "./render";

const dpi = (Number(process.argv[2]) || 300) as SheetDpi;
const BLEED_MM = 3;
const B = (BLEED_MM * 72) / 25.4;
const TRIM = 12 * 72;
const SIZE = TRIM + 2 * B;
const SRC = 1200; // 100 DPI over 12 in
/** Largest allowed step between neighbouring pixels. Nearest-neighbour gives ~255. */
const MAX_STEP = 150;

/** Black and white vertical stripes, `w` pixels wide, as a JPEG. */
async function stripes(size: number, w: number): Promise<Buffer> {
  const raw = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) raw.fill(Math.floor(x / w) % 2 ? 255 : 0, (y * size + x) * 3, (y * size + x) * 3 + 3);
  return sharp(raw, { raw: { width: size, height: size, channels: 3 } }).jpeg({ quality: 100, chromaSubsampling: "4:4:4" }).toBuffer();
}

/** The largest step between neighbouring pixels along the middle row, inside [x0, x1). */
async function maxStep(jpg: Buffer, x0: number, x1: number): Promise<number> {
  const { data, info } = await sharp(jpg).greyscale().raw().toBuffer({ resolveWithObject: true });
  const row = Math.round(info.height / 2) * info.width;
  let max = 0;
  for (let x = x0 + 1; x < x1; x++) max = Math.max(max, Math.abs(data[row + x] - data[row + x - 1]));
  return max;
}

const photo = await stripes(SRC, 4);

// 1. render.ts: full 300 DPI out, the honest 100 DPI reported
const slot = await renderSlot(photo, { w: 12, h: 12 }, { fx: 0.5, fy: 0.5, zoom: 1, turn: 0 });
assert.equal(slot.width, 3600, "a full page is cut at 300 DPI whatever the photo holds");
assert.equal(slot.height, 3600);
assert.equal(slot.fileDpi, 300);
assert.equal(slot.dpi, 100, "the photo's own DPI is still reported, for the warnings");
assert.equal((await sharp(slot.jpeg).metadata()).density, 300, "the file says 300 DPI");
const slotStep = await maxStep(slot.jpeg, 600, 3000);
assert.ok(slotStep < MAX_STEP, `render.ts: the cut is enlarged smoothly (largest step ${slotStep})`);
// a sharp enough photo is not enlarged at all, and reports 300
const big = await renderSlot(await stripes(3600, 4), { w: 12, h: 12 }, { fx: 0.5, fy: 0.5, zoom: 1, turn: 0 });
assert.equal(big.width, 3600);
assert.equal(big.dpi, 300);

// 2. jpegs.ts: the 100 DPI stripes drawn straight into a PDF page, then the sheet
const work = process.env.KEEP_DIR || mkdtempSync(path.join(tmpdir(), "tk-sharp-"));
const pdfFile = (name: string, pages: Array<(pdf: PDFKit.PDFDocument) => void>, widths?: number[]) =>
  new Promise<string>((resolve, reject) => {
    const file = path.join(work, name);
    const pdf = new PDFDocument({ autoFirstPage: false });
    const out = createWriteStream(file);
    out.on("finish", () => resolve(file)).on("error", reject);
    pdf.pipe(out);
    pages.forEach((draw, i) => {
      pdf.addPage({ size: [widths?.[i] ?? SIZE, SIZE], margin: 0 });
      draw(pdf);
    });
    pdf.end();
  });
const interior = await pdfFile("interior.pdf", [(pdf) => pdf.image(photo, B, B, { width: TRIM, height: TRIM })]);
const blank = (pdf: PDFKit.PDFDocument) => pdf.rect(0, 0, SIZE, SIZE).fill("#808080");
const cover = await pdfFile("cover.pdf", [blank, blank, blank], [SIZE, SIZE, 36 + 2 * B]);
const zipPath = path.join(work, "jpegs.zip");
await composeJpegZip(interior, cover, zipPath, { dpi, bleedMm: BLEED_MM });

// the first entry is Sheet 01.jpg (stored, so its bytes sit right after the local header)
const z = readFileSync(zipPath);
const start = 30 + z.readUInt16LE(26) + z.readUInt16LE(28);
const sheet = z.subarray(start, start + z.readUInt32LE(18));
const step = await maxStep(sheet, Math.round(2 * dpi), Math.round(10 * dpi));
assert.ok(step < MAX_STEP, `jpegs.ts at ${dpi} dpi: the page photo is enlarged smoothly, not in blocks (largest step ${step})`);

console.log(`sharpness at ${dpi} dpi: render.ts largest step ${slotStep}, sheet largest step ${step} (blocks would be ~255); all checks passed`);
