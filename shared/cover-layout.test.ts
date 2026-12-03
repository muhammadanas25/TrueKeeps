/**
 * Checks the cover layout (shared/cover-layout.ts) against the owner's test
 * set (truekeeps-cover-layout/tests/test-cases.json, cover spec section 8):
 * every title x date on every font pair, for the Minimal and Just text fronts
 * and for the Photo cover and Minimal spines at 0.5 and 0.8 in: 1,440 checks.
 * Run: npx tsx shared/cover-layout.test.ts   (exits 1 on a failure)
 *
 * The pass rule, as the spec words it: title max 2 lines, date max 2 lines,
 * nothing wider than its box, no text cut, Minimal text at least 0.4 in below
 * the photo and above 11.25 in, spine title and date at least 0.5 in apart.
 * Plus the fixed geometry (Minimal photo 8 x 6 in at 2, 1.25; spine 0.5 / 0.8
 * in by sheets) and that the layout is the same however often it is run.
 */

import assert from "node:assert/strict";
import {
  COVER_IN,
  COVER_SIZES_PT,
  MINIMAL_PHOTO,
  coverKind,
  coverPhotoBox,
  layoutFront,
  layoutSpine,
  loadCoverFaces,
  textWidthPt,
  type CoverFaces,
} from "./cover-layout";
import { FONT_PAIRS, type PairId } from "./fonts";
import { spineWidthIn } from "./spine";

const TITLES = ["Us", "Trip - Moola Chotok", "Our Family Trip to Hunza Valley!", "OUR FAMILY TRIP TO HUNZA VALLEY!", "MashaAllahAlhamdulillahSubhanAll", "WWWWWW MMMMMM WWWWWW MMMMMM WWWW"];
const DATES = ["", "28 February 2023", "Hunza, Skardu & Fairy Meadows - Aug 2025", "HUNZA, SKARDU & FAIRY MEADOWS - AUG 2025", "WWWWWWWWWW MMMMMMMMMM WWWWWWWWWW MMMMMMM"];

// geometry
assert.deepEqual(MINIMAL_PHOTO, { x: 2, y: 1.25, w: 8, h: 6 });
assert.deepEqual(coverPhotoBox("moment"), { x: 0.5, y: 0.5, w: 11, h: 11 });
assert.equal(coverPhotoBox("minimal"), null);
assert.equal(coverKind("classic"), "minimal");
assert.equal(coverKind("minimal"), "text");
assert.equal(coverKind("moment"), "photo");
assert.equal(coverKind("pattern"), null);
assert.equal(spineWidthIn(5), 0.5);
assert.equal(spineWidthIn(10), 0.5);
assert.equal(spineWidthIn(11), 0.8);
assert.equal(spineWidthIn(16), 0.8);
assert.equal(await loadCoverFaces("classic"), null, "retired fonts have no metrics");

let checks = 0;
const fail: string[] = [];
const faces = new Map<PairId, CoverFaces>();
for (const p of FONT_PAIRS) faces.set(p.id, (await loadCoverFaces(p.id))!);

for (const p of FONT_PAIRS) {
  const f = faces.get(p.id)!;
  for (const title of TITLES)
    for (const date of DATES) {
      for (const kind of ["minimal", "text"] as const) {
        checks++;
        const L = layoutFront(kind, p.id, title, date, f);
        const box = kind === "minimal" ? 8 : 9;
        const tag = `${p.id} ${kind} "${title}" / "${date}"`;
        const widest = (lines: string[], face: typeof f.head, pt: number) => Math.max(...lines.map((l) => textWidthPt(face, l, pt) / 72));
        if (!L.fits) fail.push(`${tag}: does not fit`);
        if (L.title!.lines.length > 2) fail.push(`${tag}: title ${L.title!.lines.length} lines`);
        if (widest(L.title!.lines, f.head, L.title!.sizePt) > box + 1e-6) fail.push(`${tag}: title wider than ${box} in`);
        // nothing lost: the lines hold every letter of the input, in order
        if (L.title!.lines.join(" ").replace(/\s/g, "") !== title.replace(/\s/g, "")) fail.push(`${tag}: title text changed`);
        if (date) {
          if (L.date!.lines.length > 2) fail.push(`${tag}: date ${L.date!.lines.length} lines`);
          if (widest(L.date!.lines, f.body, L.date!.sizePt) > box + 1e-6) fail.push(`${tag}: date wider than ${box} in`);
          if (L.date!.lines.join(" ") !== date) fail.push(`${tag}: date text changed`);
          if (L.date!.sizePt !== COVER_SIZES_PT[p.id][kind][1]) fail.push(`${tag}: the date shrank`);
        } else if (L.date) fail.push(`${tag}: empty date drew a block`);
        if (kind === "minimal" && L.title!.top < 7.25 + 0.4 - 1e-6) fail.push(`${tag}: text too close to the photo`);
        const bottom = (L.date ?? L.title)!.top + (L.date ?? L.title)!.height;
        if (bottom > 11.25 + 1e-6) fail.push(`${tag}: text below 11.25 in`);
        // same answer every time (no state between calls)
        assert.deepEqual(layoutFront(kind, p.id, title, date, f), L);
      }
      for (const S of [0.5, 0.8])
        for (const kind of ["photo", "minimal"] as const) {
          checks++;
          const tag = `${p.id} spine ${S} ${kind} "${title}" / "${date}"`;
          const L = layoutSpine(kind, p.id, title, date, S, f);
          if (!L.fits) fail.push(`${tag}: does not fit`);
          const t = L.title!;
          if (t.start < 1 - 1e-6 && kind === "photo") fail.push(`${tag}: title starts above 1 in`);
          if (t.start + t.length > COVER_IN - 1 + 1e-6) fail.push(`${tag}: title runs into the bottom 1 in`);
          if (kind === "photo" && L.date) {
            if (Math.abs(L.date.start + L.date.length - (COVER_IN - 1)) > 1e-6) fail.push(`${tag}: date does not end 1 in from the bottom`);
            if (L.date.start - (t.start + t.length) < 0.5 - 0.011) fail.push(`${tag}: title and date closer than 0.5 in`);
          }
          if (kind !== "photo" && L.date) fail.push(`${tag}: date on a non-photo spine`);
          if (kind !== "photo" && Math.abs(t.start + t.length / 2 - 6) > 1e-6) fail.push(`${tag}: title not centred`);
        }
    }
}

// the spec's sizes, unshrunk for real titles
const warm = layoutFront("minimal", "warm", "Our Family Trip to Hunza Valley!", "Hunza, Skardu & Fairy Meadows - Aug 2025", faces.get("warm")!);
assert.equal(warm.title!.sizePt, 42.8);
assert.equal(warm.date!.sizePt, 15.4);
assert.equal(warm.title!.lines.length, 2, "a 32-letter title takes two balanced lines");
assert.equal(warm.date!.lines.length, 1, "a 40-letter date fits on one line");
// group centred on 9.0 in
const g = warm.title!.top + (warm.date!.top + warm.date!.height - warm.title!.top) / 2;
assert.ok(Math.abs(g - 9) < 1e-9, "Minimal's words centre on 9.0 in");
const text = layoutFront("text", "romantic", "Ali & Sara", "2026", faces.get("romantic")!);
assert.equal(text.title!.sizePt, 63.0);
assert.ok(Math.abs(text.title!.top + (text.date!.top + text.date!.height - text.title!.top) / 2 - 5.6) < 1e-9, "Just text centres on 5.6 in");
assert.equal(layoutSpine("minimal", "warm", "Us", "", 0.5, faces.get("warm")!).title!.sizePt, 11.4);
assert.equal(layoutSpine("photo", "warm", "Us", "2026", 0.8, faces.get("warm")!).date!.sizePt, 12.9);
// a 32-letter word shrinks, then breaks
const word = layoutFront("minimal", "romantic", "MashaAllahAlhamdulillahSubhanAll", "", faces.get("romantic")!);
assert.ok(word.title!.sizePt < 54 && word.title!.lines.length <= 2);

if (fail.length) {
  console.error(`${fail.length} failures of ${checks} checks:\n  ` + fail.slice(0, 40).join("\n  "));
  process.exit(1);
}
assert.equal(checks, 1440);
console.log(`cover layout: ${checks} checks passed`);
