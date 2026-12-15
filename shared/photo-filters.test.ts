/**
 * Checks for the photo filters (shared/photo-filters.ts, docs/adr/040).
 *
 *   - eight looks, Original first, ids unique, names as approved
 *   - which filter a photo gets: its own, else the book's, else Original;
 *     an own "original" keeps a photo plain in a filtered book
 *   - the print's pixel maths is the matrix the browser's feColorMatrix is
 *     given (same numbers, same order), clamped, in sRGB
 *   - the vignette: nothing in the middle, the filter's strength at the
 *     corners, nothing inside 45% of the way out
 *   - the document schema takes a photo's and the book's filter, and
 *     refuses an id it doesn't know
 *   - the print's slot cut (server/print/render.ts) applies it: Black &
 *     white comes out grey
 *
 * Run:
 *   npx tsx shared/photo-filters.test.ts
 */

import assert from "node:assert/strict";
import sharp from "sharp";
import {
  PHOTO_FILTERS,
  PHOTO_FILTER_IDS,
  applyPhotoFilter,
  effectiveFilter,
  feColorMatrixValues,
  isFiltered,
  photoFilterById,
  photoFilterDefs,
  svgFilterId,
} from "./photo-filters";
import { builderDocumentSchema } from "./document";
import { renderSlot } from "../server/print/render";

// the looks
assert.deepEqual(
  PHOTO_FILTERS.map((f) => f.name),
  ["Original", "Black & white", "Spotlight", "Noir", "Warm", "Vivid", "Soft", "Vintage"],
);
assert.deepEqual(PHOTO_FILTERS.map((f) => f.id), [...PHOTO_FILTER_IDS]);
assert.equal(photoFilterById("nonsense").id, "original");
assert.equal(isFiltered(undefined), false);
assert.equal(isFiltered("original"), false);
assert.equal(isFiltered("mono"), true);

// which filter a photo gets
assert.equal(effectiveFilter(undefined, undefined), "original");
assert.equal(effectiveFilter(undefined, "mono"), "mono", "the book's");
assert.equal(effectiveFilter("warm", "mono"), "warm", "its own wins");
assert.equal(effectiveFilter("original", "mono"), "original", "kept plain in a filtered book");
assert.equal(effectiveFilter(null, null), "original");

// the browser gets the same numbers the print uses
const warm = photoFilterById("warm");
assert.equal(
  feColorMatrixValues(warm),
  `${warm.m[0].join(" ")} 0 ${warm.o[0]} ${warm.m[1].join(" ")} 0 ${warm.o[1]} ${warm.m[2].join(" ")} 0 ${warm.o[2]} 0 0 0 1 0`,
);
const defs = photoFilterDefs();
for (const f of PHOTO_FILTERS.filter((x) => x.id !== "original")) assert.ok(defs.includes(`id="${svgFilterId(f.id)}"`), f.id);
assert.ok(defs.includes('color-interpolation-filters="sRGB"'), "sRGB, as the print computes");
assert.ok(!defs.includes(svgFilterId("original")), "Original needs no filter");

// one pixel, every look: matrix · rgb + offset, clamped, rounded (no vignette at the centre of a 1x1)
for (const f of PHOTO_FILTERS) {
  const px = Buffer.from([200, 120, 40]);
  applyPhotoFilter(px, 1, 1, 3, f.id);
  const [r, g, b] = [200 / 255, 120 / 255, 40 / 255];
  const want = [0, 1, 2].map((i) => Math.round(Math.min(1, Math.max(0, f.m[i][0] * r + f.m[i][1] * g + f.m[i][2] * b + f.o[i])) * 255));
  assert.deepEqual([...px], want, f.id);
}
// black & white is grey
const bw = Buffer.from([200, 120, 40]);
applyPhotoFilter(bw, 1, 1, 3, "mono");
assert.ok(bw[0] === bw[1] && bw[1] === bw[2], "mono is grey");
// a 4th channel is left alone
const rgba = Buffer.from([10, 20, 30, 77]);
applyPhotoFilter(rgba, 1, 1, 4, "vivid");
assert.equal(rgba[3], 77);

// the vignette: Spotlight on plain grey, 101 x 101
{
  const n = 101;
  const grey = () => Buffer.alloc(n * n * 3, 128);
  const at = (buf: Buffer, x: number, y: number) => buf[(y * n + x) * 3];
  const spot = grey();
  applyPhotoFilter(spot, n, n, 3, "spotlight");
  const f = photoFilterById("spotlight");
  const centre = Math.round(Math.min(1, Math.max(0, f.m[0][0] * (128 / 255) + f.o[0])) * 255);
  assert.equal(at(spot, 50, 50), centre, "no darkening in the middle");
  // 40% of the way to the corner, along the diagonal: still untouched
  const d = Math.round(50 + 0.4 * 50);
  assert.equal(at(spot, d, d), centre, "nothing inside 45%");
  // the corner pixel is close to (1 − v) of the middle
  const corner = at(spot, 0, 0);
  assert.ok(Math.abs(corner - centre * (1 - f.v)) <= 3, `corner ${corner} vs ${centre * (1 - f.v)}`);
  // a look without a vignette leaves the corners as the middle
  const vivid = grey();
  applyPhotoFilter(vivid, n, n, 3, "vivid");
  assert.equal(at(vivid, 0, 0), at(vivid, 50, 50));
}

// the document schema
const doc = (over: Record<string, unknown>) => ({
  v: 1,
  occasion: "wedding",
  vibe: "warm",
  title: "Us",
  photos: [],
  pages: [{ id: "p1", layout: "single", caption: "", slots: [{ photoId: "a", fx: 0.5, fy: 0.5, zoom: 1, turn: 0, ...over }] }],
  themeId: "gallery",
  density: "balanced",
  coverStyle: "classic",
  voice: "warm",
  qty: 1,
  binding: "hardcover",
});
const ok = builderDocumentSchema.safeParse({ ...doc({ filter: "noir" }), photoFilter: "warm" });
assert.equal(ok.success, true, ok.success ? "" : JSON.stringify(ok.error.issues));
if (ok.success) {
  assert.equal(ok.data.pages[0].slots[0].filter, "noir");
  assert.equal(ok.data.photoFilter, "warm");
}
assert.equal(builderDocumentSchema.safeParse(doc({ filter: "sparkle" })).success, false, "unknown filter refused");
assert.equal(builderDocumentSchema.safeParse(doc({})).success, true, "no filter: still valid");

// the print cut: a colourful photo through Black & white comes out grey
{
  const w = 60;
  const h = 40;
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) raw.set([(i * 7) % 256, (i * 13) % 256, (i * 29) % 256], i * 3);
  const jpeg = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
  const out = await renderSlot(jpeg, { w: 0.3, h: 0.2 }, { fx: 0.5, fy: 0.5, zoom: 1, turn: 0, filter: "mono" }, 100);
  const { data } = await sharp(out.jpeg).raw().toBuffer({ resolveWithObject: true });
  let worst = 0;
  for (let i = 0; i < data.length; i += 3) worst = Math.max(worst, Math.abs(data[i] - data[i + 1]), Math.abs(data[i + 1] - data[i + 2]));
  assert.ok(worst <= 3, `grey to within JPEG noise (worst channel gap ${worst})`);
  const plain = await renderSlot(jpeg, { w: 0.3, h: 0.2 }, { fx: 0.5, fy: 0.5, zoom: 1, turn: 0 }, 100);
  const p = await sharp(plain.jpeg).raw().toBuffer();
  let gap = 0;
  for (let i = 0; i < p.length; i += 3) gap = Math.max(gap, Math.abs(p[i] - p[i + 1]));
  assert.ok(gap > 20, "without a filter the colour stays");
}

console.log("photo filters: all checks passed");
