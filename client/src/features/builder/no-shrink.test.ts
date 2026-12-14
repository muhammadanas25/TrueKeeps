/**
 * "A small spot never makes a photo smaller" (owner, 2026-12-15).
 *
 * When our layout keeps a photo small (the layout engine's own small spots,
 * or "Sharp size"), that is where it sits, nothing more. The photo itself is
 * never reduced for it, so if the customer later picks a bigger layout the
 * photo prints from every pixel it had.
 *
 * Why it holds, and what this test locks in:
 *  1. Upload: the print copy is decided from the file alone, before any
 *     layout exists (print-copy.ts printPlan takes no layout). A camera photo
 *     like the 4000 x 6000 Sony original of TK-041226-100 goes up full size.
 *  2. The book: placing a photo small only sets the spot's rectangle (arrange
 *     frame(), book-ops sharpSize). The photo's recorded size is untouched, so
 *     any later layout is measured, and printed, against the whole photo.
 *  3. Print: the server cuts every spot from the stored original at print
 *     time and never writes over it (server/print/render.ts; checked by
 *     server/print/sharpness.test.ts).
 *
 * Run: npx tsx client/src/features/builder/no-shrink.test.ts
 */
import assert from "node:assert/strict";
import type { BookPage, BuilderPhoto } from "./data";
import { arrangeBook } from "./arrange";
import { pageQuality, indexPhotos } from "./print";
import { changeLayout, sharpSize, type BookSlice } from "./editor-v2/book-ops";
import { printPlan } from "./upload/print-copy";
import { DEFAULT_LOOK } from "./looks";

let failed = 0;
const check = (name: string, fn: () => void) => {
  try {
    fn();
    console.log("  ok  ", name);
  } catch (e) {
    failed++;
    console.log("  FAIL", name, "\n      ", (e as Error).message);
  }
};
const photo = (id: string, w: number, h: number): BuilderPhoto => ({ id, w, h, label: id, shade: 0 }) as BuilderPhoto;
const slice = (pages: BookPage[]) => ({ pages, title: "", subtitle: "", look: DEFAULT_LOOK }) as unknown as BookSlice;
/** dpi of the page's first photo, as the print check and the print measure it */
const dpiOf = (pg: BookPage, photos: BuilderPhoto[]) => pageQuality(pg, indexPhotos(photos))[0].dpi;

console.log("upload");
check("a 4000 x 6000 camera original goes up full size", () => {
  const file = new File([new Uint8Array(18 * 1024 * 1024)], "AMB04738.jpg", { type: "image/jpeg" });
  const plan = printPlan(file, { width: 4000, height: 6000, precision: 8, components: 3, quality: 98, icc: "srgb" });
  assert.ok(plan.reencode && plan.maxShortEdge === null, JSON.stringify(plan));
});

console.log("small spot, then a bigger layout");
// a mix the engine lays out in small spots: many photos, the Family arrangement
const photos = Array.from({ length: 30 }, (_, i) => photo("p" + i, i % 4 ? 4032 : 960, i % 4 ? 3024 : 640));
const laid = arrangeBook(photos, "family").pages;

check("the layout engine never changes a photo's recorded size", () => {
  const sizes = photos.map((p) => `${p.w}x${p.h}`).join();
  arrangeBook(photos, "family");
  assert.equal(photos.map((p) => `${p.w}x${p.h}`).join(), sizes);
});

check("a phone photo in a small spot prints from all its pixels on a Full page", () => {
  const i = laid.findIndex((pg) => pg.slots.length >= 3 && pg.slots[0].photoId !== "p0");
  assert.ok(i >= 0, "a page with small spots");
  const pg = laid[i];
  const r = changeLayout(slice(laid), pg.id, { layout: "full" }, photos);
  const full = r.book.pages.find((p) => p.id === pg.id)!;
  const ph = photos.find((p) => p.id === full.slots[0].photoId)!;
  // 12 in page: every pixel of the short side across it (zoom 1)
  assert.equal(Math.round(dpiOf(full, photos)), Math.round(Math.min(ph.w!, ph.h!) / 12));
});

check("Sharp size, then Full page: back to the whole photo", () => {
  const big = photo("big", 4000, 6000);
  const all = [big, ...photos];
  const pg: BookPage = { id: "x", layout: "single", slots: [{ photoId: "big", fx: 0.5, fy: 0.5, zoom: 1, turn: 0, tilt: 0 }], caption: "" };
  const small = sharpSize(slice([pg]), "x", all).book;
  const full = changeLayout(small, "x", { layout: "full" }, all).book.pages[0];
  assert.equal(full.layout, "full");
  assert.equal(full.slots[0].zoom, 1);
  assert.equal(Math.round(dpiOf(full, all)), Math.round(4000 / 12));
  assert.equal(big.w, 4000);
});

check("a small low-resolution photo moved to Full page keeps its own pixels (no worse than it is)", () => {
  const p0 = photos[0];
  const pg = laid.find((p) => p.slots.some((s) => s.photoId === "p0"))!;
  const solo: BookPage = { ...pg, layout: "single", slots: [pg.slots.find((s) => s.photoId === "p0")!], frames: undefined };
  const full = changeLayout(slice([solo]), solo.id, { layout: "full" }, photos).book.pages[0];
  assert.equal(Math.round(dpiOf(full, photos)), Math.round(Math.min(p0.w!, p0.h!) / 12));
});

if (failed) {
  console.log(`\n${failed} FAILED`);
  process.exit(1);
}
console.log("\nall passed");
