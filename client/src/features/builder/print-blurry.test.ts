/**
 * "Prints blurry" rule tests (print.ts, ADR 036).
 *
 * The cases are order TK-041226-100's own numbers, measured in its print
 * files: what looked blocky or soft on paper must be marked, and what looked
 * fine must not be (owner, 2026-12-10: "make sure we don't unnecessarily mark
 * anything soft which looks good on shorter layout and space").
 *
 * Run: npx tsx client/src/features/builder/print-blurry.test.ts
 */
import assert from "node:assert/strict";
import { placement, type BookPage, type BuilderPhoto } from "./data";
import { arrangeBook } from "./arrange";
import { blurrySpots, cutsPhoto, fitDpi, pageQuality, indexPhotos, printsBlurry, slotInches, spotName } from "./print";
import { sharpSize, type BookSlice } from "./editor-v2/book-ops";
import { DEFAULT_LOOK } from "./looks";
import { printCheck } from "../../../../server/print/check";
import type { BuilderDocument } from "@shared/document";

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
const photo = (id: string, w: number, h: number): BuilderPhoto => ({ id, w, h, label: id }) as BuilderPhoto;
const page = (id: string, layout: BookPage["layout"], ids: string[]): BookPage => ({ id, layout, slots: ids.map((p) => placement(p)), caption: "" });

// the customer's photos were about 960 x 640 (a forwarded copy)
const small = photo("small", 960, 640);
const phone = photo("phone", 4032, 3024);
const tall = photo("tall", 640, 960);

console.log("thresholds");
check("full page at ~53 dpi is blurry (the blocky page 1)", () => {
  const inches = slotInches("full", 0);
  assert.ok(printsBlurry(fitDpi(small, inches), inches));
});
check("Stacked spot (10.2 in) at ~94 dpi is blurry (Sheet 09)", () => {
  const inches = slotInches("duo", 0);
  const dpi = fitDpi(small, inches);
  assert.ok(dpi > 90 && dpi < 120, `dpi ${dpi}`);
  assert.ok(printsBlurry(dpi, inches));
});
check("a 4 in collage spot at ~140 dpi is NOT marked (looked fine)", () => {
  const inches = slotInches("collage", 1);
  assert.ok(!printsBlurry(fitDpi(small, inches), inches));
});
check("a 4 in trio spot at 100 dpi is NOT marked; under 75 it is", () => {
  const inches = slotInches("trio-strip", 0);
  assert.ok(!printsBlurry(100, inches));
  assert.ok(printsBlurry(70, inches));
});
check("unknown size is never marked", () => assert.ok(!printsBlurry(0, { w: 12, h: 12 })));
check("a phone photo is fine on a full page", () => {
  const inches = slotInches("full", 0);
  assert.ok(!printsBlurry(fitDpi(phone, inches), inches));
});

console.log("cut off");
check("wide photo in a Side by side spot: cut", () => assert.ok(cutsPhoto(phone, slotInches("duo-side", 0))));
check("tall photo in a Stacked spot: cut", () => assert.ok(cutsPhoto(tall, slotInches("duo", 0))));
check("wide photo in a square spot: not marked", () => assert.ok(!cutsPhoto(small, slotInches("single", 0))));
check("wide photo in a Stacked spot: not marked", () => assert.ok(!cutsPhoto(phone, slotInches("duo", 0))));

console.log("book");
const photos = [small, phone, tall];
const pages = [page("p1", "full", ["small"]), page("p2", "collage", ["phone", "small", "tall"]), page("p3", "duo", ["small", "phone"])];
check("blurrySpots: cover, page 1, page 3 (not page 2)", () => {
  const spots = blurrySpots(pages, photos, { photoId: "small", style: "moment" });
  assert.deepEqual(spots.map(spotName), ["Front cover", "Page 1", "Page 3"]);
});
check("no cover photo on Just text", () => {
  const spots = blurrySpots(pages, photos, { photoId: "small", style: "minimal" });
  assert.equal(spots[0]?.where, 0);
});
check("pageQuality marks the blurry slot only", () => {
  const q = pageQuality(pages[2], indexPhotos(photos));
  assert.deepEqual(q.map((x) => x.blurry), [true, false]);
});

console.log("Sharp size and autopilot");
check("sharpSize makes one spot that is not blurry", () => {
  const b = { pages, title: "", subtitle: "", look: DEFAULT_LOOK } as unknown as BookSlice;
  const r = sharpSize(b, "p1", photos);
  const p1 = r.book.pages.find((p) => p.id === "p1")!;
  assert.equal(p1.layout, "grid");
  assert.equal(p1.slots.length, 1);
  assert.ok(!pageQuality(p1, indexPhotos(photos))[0].blurry);
  assert.ok(p1.frames![0].w < 0.85);
});
check("autopilot never lays a small photo out blurry", () => {
  const many = Array.from({ length: 24 }, (_, i) => (i % 3 ? photo("p" + i, 4032, 3024) : photo("p" + i, 960, 640)));
  for (const style of ["story", "classic", "family"] as const) {
    const laid = arrangeBook(many, style).pages;
    assert.ok(laid.some((p) => p.slots.some((x) => x.photoId === "p0")), "the small photo is in the book");
    assert.equal(blurrySpots(laid, many).length, 0, style);
  }
});

console.log("admin print check");
check("printCheck lists the same spots, with names staff read", () => {
  const doc = { pages, photos, coverPhotoId: "small", coverStyle: "moment", flagged: [{ id: "small", flag: "blurry", where: 0 }] } as unknown as BuilderDocument;
  const c = printCheck(doc);
  assert.deepEqual(c.blurry.map((r) => r.spot), ["Front cover", "Page 1 · full page", "Page 3 · photo 1"]);
  assert.equal(c.fine, 4);
  assert.ok(c.warned);
});

if (failed) {
  console.log(`\n${failed} FAILED`);
  process.exit(1);
}
console.log("\nall passed");
