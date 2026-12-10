/**
 * Checks for finding emoji in customers' words (shared/emoji.ts, docs/adr/039).
 *
 *   - iPhone and Android emoji alike: plain, with the emoji selector, skin
 *     tones, ZWJ families and couples, flags, keycaps, England's flag; each
 *     is one run, and the runs join back to the text
 *   - ©, ®, ™ typed plainly stay letters; with the emoji selector they are
 *     pictures; anything ending in the text selector stays text
 *   - Noto file names: lower-case hex, 4 digits at least, no U+FE0F
 *   - printableText keeps every emoji in the Noto list (all the singles
 *     above) and takes out one it has no picture for, leaving one space
 *   - textUnits never splits an emoji; the cover layout counts one emoji as
 *     EMOJI_ADVANCE_EM, however many code points it has
 *
 * Run:
 *   npx tsx shared/emoji.test.ts
 */

import assert from "node:assert/strict";
import { EMOJI_ADVANCE_EM, emojiFileCode, hasEmoji, splitEmoji, textUnits } from "./emoji";
import { loadCoverFaces, textWidthPt } from "./cover-layout";
import { hasNotoPicture, printableText } from "./emoji-printable";

const emojiOf = (t: string) => splitEmoji(t).filter((r) => r.emoji).map((r) => r.text);

// the owner's example, and the runs join back
const title = "FOREVER STARTS HERE 💍";
assert.deepEqual(splitEmoji(title), [
  { text: "FOREVER STARTS HERE ", emoji: false },
  { text: "💍", emoji: true },
]);
for (const t of [title, "Us ❤️ 2026", "Eid 🌙✨ in Lahore", "no emoji at all", ""]) {
  assert.equal(splitEmoji(t).map((r) => r.text).join(""), t, `joins back: ${t}`);
}

// one emoji each, whatever it is built from
const singles = ["💍", "❤️", "❤", "👍🏽", "👩‍❤️‍👨", "👨‍👩‍👧‍👦", "🇵🇰", "1️⃣", "#️⃣", "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "🧑🏻‍🤝‍🧑🏾", "☺️", "✈️", "©️"];
for (const e of singles) assert.deepEqual(emojiOf(`a${e}b`), [e], `one emoji: ${e}`);
assert.deepEqual(emojiOf("💍💍"), ["💍", "💍"], "two in a row are two");
assert.deepEqual(emojiOf("🇵🇰🇬🇧"), ["🇵🇰", "🇬🇧"], "two flags");

// letters that are pictographs in Unicode stay letters when typed plainly
for (const t of ["© 2026", "TrueKeeps®", "Best™", "Wow‼", "Really⁉", "12", "#1", "❤︎"]) assert.equal(hasEmoji(t), false, `stays text: ${t}`);

// Noto file names
assert.equal(emojiFileCode("💍"), "1f48d");
assert.equal(emojiFileCode("❤️"), "2764");
assert.equal(emojiFileCode("👍🏽"), "1f44d_1f3fd");
assert.equal(emojiFileCode("👩‍❤️‍👨"), "1f469_200d_2764_200d_1f468");
assert.equal(emojiFileCode("1️⃣"), "0031_20e3");
assert.equal(emojiFileCode("🇵🇰"), "1f1f5_1f1f0");

// what the builder lets through: every single above has a picture; a made-up join doesn't
for (const e of singles) assert.ok(hasNotoPicture(emojiFileCode(e)), `has a picture: ${e}`);
assert.deepEqual(printableText(title), { text: title, removed: 0 });
assert.deepEqual(printableText("plain words"), { text: "plain words", removed: 0 });
const madeUp = "\u{1F44D}\u200D\u{1F431}"; // thumbs up + ZWJ + cat: not an emoji any phone draws as one
assert.equal(hasNotoPicture(emojiFileCode(madeUp)), false);
assert.deepEqual(printableText(`Our ${madeUp} day 💍`), { text: "Our day 💍", removed: 1 });

// line-break pieces: an emoji is one piece
assert.deepEqual(textUnits("ab👩‍❤️‍👨c"), ["a", "b", "👩‍❤️‍👨", "c"]);

// the cover layout's width: one emoji is EMOJI_ADVANCE_EM, a family included
const faces = await loadCoverFaces("elegant");
if (faces) {
  const em = textWidthPt(faces.head, "👨‍👩‍👧‍👦", 10) / 10;
  assert.ok(Math.abs(em - EMOJI_ADVANCE_EM) < 1e-9, `family counts ${em} em`);
  const base = textWidthPt(faces.head, "HERE ", 10);
  assert.ok(Math.abs(textWidthPt(faces.head, "HERE 💍", 10) - base - EMOJI_ADVANCE_EM * 10) < 1e-9, "word + emoji");
} else throw new Error("emoji.test: no cover faces for elegant");

console.log("emoji: all checks passed");
