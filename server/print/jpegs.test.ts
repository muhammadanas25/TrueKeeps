/**
 * Checks the printer's sheet JPEGs (server/print/jpegs.ts, docs/adr/026 and 032).
 * Run: npx tsx server/print/jpegs.test.ts [640]   (exits 1 on a failure)
 *
 * Builds a 5-page interior PDF and a 3-page cover PDF (front, back, spine)
 * the same size as pdf.ts makes (12 × 12 in trim + 3 mm bleed), where the
 * bleed is painted red and each page a different colour, then makes the ZIP
 * for a 0.5 in and a 0.8 in spine and checks, from the pixels:
 *  - JPEGs only: Sheet 01.jpg … Sheet 03.jpg, then Top and Back.jpg
 *  - each sheet is exactly 24 x 12 in: no bleed, no margin, no red anywhere
 *  - the fold sits at the middle: left page colour just before it, right page
 *    colour just after it
 *  - the last sheet, with one page, has its right half in the paper colour
 *  - Top and Back is back | spine | front, exactly 24.5 or 24.8 x 12 in, no
 *    red at its ends or between the panels
 * and prints the time and the peak memory.
 */

import assert from "node:assert/strict";
import { createWriteStream, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import { TOP_AND_BACK_JPEG, composeJpegZip, coverSheetGeometry, jpegCount, sheetGeometry, sheetJpegName, type SheetDpi } from "./jpegs";

const dpi = (Number(process.argv[2]) || 300) as SheetDpi;
const BLEED_MM = 3;
const B = (BLEED_MM * 72) / 25.4;
const TRIM = 12 * 72;
const SIZE = TRIM + 2 * B;
const PAGE_COLOURS = ["#1f4fd1", "#16a34a", "#f59e0b", "#7c3aed", "#0891b2"];
const PAPER = "#fbf6f0";

function makePdf(file: string, colours: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ autoFirstPage: false });
    const out = createWriteStream(file);
    out.on("finish", resolve).on("error", reject);
    pdf.pipe(out);
    colours.forEach((c, i) => {
      pdf.addPage({ size: [SIZE, SIZE], margin: 0 });
      pdf.rect(0, 0, SIZE, SIZE).fill("#ff0000"); // the bleed
      pdf.rect(B, B, TRIM, TRIM).fill(c); // the page itself
      pdf.fillColor("#ffffff").fontSize(120).text(`P${i + 1}`, B + 100, B + 100);
    });
    pdf.end();
  });
}

/** The ZIP's stored entries, read from the local headers. */
function unzip(file: string): Map<string, Buffer> {
  const z = readFileSync(file);
  const out = new Map<string, Buffer>();
  let o = 0;
  while (z.readUInt32LE(o) === 0x04034b50) {
    const size = z.readUInt32LE(o + 18);
    const nameLen = z.readUInt16LE(o + 26);
    const extra = z.readUInt16LE(o + 28);
    const name = z.toString("utf8", o + 30, o + 30 + nameLen);
    const start = o + 30 + nameLen + extra;
    out.set(name, z.subarray(start, start + size));
    o = start + size;
  }
  return out;
}

const hex = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const near = (px: number[], h: string, tol = 24) => hex(h).every((v, i) => Math.abs(v - px[i]) <= tol);

async function pixels(jpg: Buffer) {
  const { data, info } = await sharp(jpg).raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => {
    const i = (y * info.width + x) * info.channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  return { info, at };
}

const work = process.env.KEEP_DIR || mkdtempSync(path.join(tmpdir(), "tk-sheets-"));
const interior = path.join(work, "interior.pdf");
await makePdf(interior, PAGE_COLOURS);

/** cover.pdf as composeCover makes it: front, back, then the spine `spineIn` wide. */
async function makeCover(file: string, spineIn: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const pdf = new PDFDocument({ autoFirstPage: false });
    const out = createWriteStream(file);
    out.on("finish", () => resolve()).on("error", reject);
    pdf.pipe(out);
    for (const [w, c] of [[TRIM, "#334155"], [TRIM, "#475569"], [spineIn * 72, "#be185d"]] as const) {
      pdf.addPage({ size: [w + 2 * B, SIZE], margin: 0 });
      pdf.rect(0, 0, w + 2 * B, SIZE).fill("#ff0000");
      pdf.rect(B, B, w, TRIM).fill(c);
    }
    pdf.end();
  });
}

const notRed = (px: number[]) => !near(px, "#ff0000", 60);
const g = sheetGeometry({ w: SIZE, h: SIZE }, BLEED_MM, dpi);
assert.equal(g.height, 12 * dpi, "exactly 12 in tall");
assert.equal(g.width, 24 * dpi, "exactly 24 in long");
assert.equal(g.fold * 2, g.width, "fold in the middle");
assert.equal(sheetJpegName(1), "Sheet 01.jpg");
assert.equal(sheetJpegName(12), "Sheet 12.jpg");
assert.equal(jpegCount(5), 4);
assert.equal(jpegCount(32), 17);

for (const spineIn of [0.5, 0.8]) {
  const cover = path.join(work, `cover-${spineIn}.pdf`);
  await makeCover(cover, spineIn);
  const base = process.memoryUsage().rss;
  let peak = base;
  const timer = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 50);
  const t0 = Date.now();
  const zipPath = path.join(work, `jpegs-${spineIn}.zip`);
  const res = await composeJpegZip(interior, cover, zipPath, { dpi, paper: PAPER, bleedMm: BLEED_MM });
  const secs = (Date.now() - t0) / 1000;
  clearInterval(timer);

  const files = unzip(zipPath);
  assert.equal(res.files, jpegCount(5));
  assert.equal(res.sheets, 3);
  assert.deepEqual(Array.from(files.keys()), ["Sheet 01.jpg", "Sheet 02.jpg", "Sheet 03.jpg", "Top and Back.jpg"], "JPEGs only, no readme");
  for (const name of files.keys()) assert.doesNotMatch(name, /[#&]/);

  for (const [n, name] of [
    [1, "Sheet 01.jpg"],
    [2, "Sheet 02.jpg"],
    [3, "Sheet 03.jpg"],
  ] as const) {
    const { info, at } = await pixels(files.get(name)!);
    assert.equal(info.width, 24 * dpi, `${name} width`);
    assert.equal(info.height, 12 * dpi, `${name} height`);
    const mid = Math.round(g.height / 2);
    const leftColour = PAGE_COLOURS[(n - 1) * 2];
    const rightColour = PAGE_COLOURS[(n - 1) * 2 + 1] ?? PAPER;
    // the pages run to the very ends: no bleed, no margin
    assert.ok(near(at(1, mid), leftColour), `${name}: left page from the first column ${at(1, mid)}`);
    assert.ok(near(at(g.width - 2, mid), rightColour), `${name}: right page to the last column`);
    assert.ok(near(at(g.fold - 3, mid), leftColour), `${name}: left of the fold ${at(g.fold - 3, mid)}`);
    assert.ok(near(at(g.fold + 3, mid), rightColour), `${name}: right of the fold ${at(g.fold + 3, mid)}`);
    for (const x of [0, 40, g.fold - 1, g.fold, g.width - 40, g.width - 1])
      for (const y of [0, mid, g.height - 1]) assert.ok(notRed(at(x, y)), `${name}: red at x=${x} y=${y}`);
    const meta = await sharp(files.get(name)!).metadata();
    assert.equal(meta.density, dpi, `${name}: ${dpi} dpi in the file`);
  }

  // Top and Back: back | spine | front, exactly 24 in + the spine
  const cg = coverSheetGeometry({ w: SIZE, h: SIZE }, spineIn * 72 + 2 * B, BLEED_MM, dpi);
  const c = await pixels(files.get(TOP_AND_BACK_JPEG)!);
  assert.equal(c.info.width, Math.round((24 + spineIn) * dpi), `Top and Back is ${24 + spineIn} in long`);
  assert.equal(c.info.width, cg.width);
  assert.equal(c.info.height, 12 * dpi, "Top and Back is 12 in tall");
  assert.equal(cg.spineW, Math.round(spineIn * dpi), "spine width at this dpi");
  const mid = Math.round(g.height / 2);
  assert.ok(near(c.at(1, mid), "#475569"), "back cover on the left, from the first column");
  assert.ok(near(c.at(cg.spineX - 3, mid), "#475569"), "back cover up to the spine");
  assert.ok(near(c.at(cg.spineX + Math.round(cg.spineW / 2), mid), "#be185d"), "spine in the middle");
  assert.ok(near(c.at(cg.frontX + 3, mid), "#334155"), "front cover on the right");
  assert.ok(near(c.at(cg.width - 2, mid), "#334155"), "front cover to the last column");
  for (const x of [0, cg.spineX - 1, cg.spineX, cg.frontX - 1, cg.frontX, cg.width - 1])
    for (const y of [0, mid, g.height - 1]) assert.ok(notRed(c.at(x, y)), `Top and Back: red at x=${x} y=${y}`);

  const mb = (b: number) => (b / 1e6).toFixed(1);
  console.log(
    `${spineIn} in spine at ${dpi} dpi: sheets ${g.width} x ${g.height} px, Top and Back ${cg.width} x ${cg.height} px; ` +
      `${secs.toFixed(1)} s; peak memory ${mb(peak)} MB (${mb(peak - base)} MB above the start)`,
  );
}

// a cover.pdf without the spine page can't make the Top and Back
const old = path.join(work, "cover-old.pdf");
await makePdf(old, ["#334155", "#475569"]);
await assert.rejects(composeJpegZip(interior, old, path.join(work, "x.zip"), { dpi, paper: PAPER, bleedMm: BLEED_MM }), /needs front, back and spine/);

console.log("jpegs: all checks passed");
