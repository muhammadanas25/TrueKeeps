/**
 * Emoji in customers' words: finding them, and how much room one takes.
 *
 * What: customers type emoji into titles, dates and captions from iPhone and
 * Android keyboards ("FOREVER STARTS HERE 💍"). The book fonts have no emoji
 * in them, so the print draws each emoji as a picture (server/print/emoji.ts)
 * and the text around it in the font. This module is the part both sides
 * share:
 *   splitEmoji(text)   the text as runs: plain text, or one whole emoji
 *   textUnits(text)    the text as the smallest pieces a line may break
 *                      between (an emoji is one piece, never split)
 *   emojiFileCode(e)   the emoji's name in Google's Noto emoji files
 * (printableText, in shared/emoji-printable.ts, takes out the emoji the
 * print has no picture for; it carries the 4,000-emoji list, so it lives
 * apart and only the builder loads it.)
 *   EMOJI_*_EM         its size and the room it takes, in ems of the text
 *
 * Approach: one regular expression for an emoji "cluster", the unit a phone
 * keyboard inserts: a flag (two regional letters), a keycap (1️⃣), a
 * subdivision flag (England), or a pictograph with its skin tone and
 * variation selector and any ZWJ joins (👩‍❤️‍👨 is one emoji). iPhone and
 * Android send the same Unicode for the same emoji, so one rule covers both;
 * only the drawings differ, and the print uses Google's (ADR 039).
 *
 * A few pictographs are ordinary letters in every font and are left as text
 * when typed plainly (©, ®, ™, ‼, ⁉); typed with the emoji selector (©️) they
 * are pictures. A cluster ending in the text selector (U+FE0E) stays text.
 *
 * Why not Intl.Segmenter: older Firefox lacks it and the cover layout runs in
 * the browser too; the expression needs only Unicode property escapes, which
 * every browser we support has.
 */

/** The noto-emoji commit the print's pictures come from (main on 2026-12-11; Unicode 18). */
export const NOTO_COMMIT = "99701e07d3d1fe1bdbcdb14964547f0fd592966f";

/** Room an emoji takes in a line, in ems of the text around it (about what phones give one). */
export const EMOJI_ADVANCE_EM = 1.2;
/** The emoji picture's side, in ems; it sits centred in its room. */
export const EMOJI_SIZE_EM = 1.08;
/** How far the picture's top sits above the text's baseline, in ems (its foot sits a little below, as on phones). */
export const EMOJI_TOP_EM = 0.9;

const VS16 = "\uFE0F";
const VS15 = "\uFE0E";

/**
 * One emoji cluster. Alternatives in order: flag, keycap, subdivision flag
 * (black flag + tag letters + cancel tag), then a pictograph (or a lone skin
 * tone) with selectors / skin tone, joined to more by ZWJ.
 */
const CLUSTER = new RegExp(
  [
    "[\\u{1F1E6}-\\u{1F1FF}]{2}",
    "[#*0-9]\\uFE0F?\\u20E3",
    "\\u{1F3F4}[\\u{E0061}-\\u{E007A}]+\\u{E007F}",
    "(?:\\p{Extended_Pictographic}|\\p{Emoji_Modifier})[\\uFE0E\\uFE0F\\p{Emoji_Modifier}]*(?:\\u200D(?:\\p{Extended_Pictographic}|\\p{Emoji_Modifier})[\\uFE0F\\p{Emoji_Modifier}]*)*",
  ].join("|"),
  "gu",
);

/** Pictographs every text font draws as letters; plain, they stay text. */
const LETTERLIKE = new Set(["©", "®", "™", "‼", "⁉"]);

/** Is this cluster drawn as a picture (true) or left to the font (false)? */
function isPicture(cluster: string): boolean {
  if (cluster.endsWith(VS15)) return false;
  if (LETTERLIKE.has(cluster)) return false;
  return true;
}

/** A piece of text: plain words, or exactly one emoji. */
export interface TextRun {
  text: string;
  emoji: boolean;
}

/** True when `text` holds at least one emoji drawn as a picture. Cheap for the common no-emoji case. */
export function hasEmoji(text: string): boolean {
  return splitEmoji(text).some((r) => r.emoji);
}

/** `text` as runs of plain text and single emoji, in order; joined, they give `text` back. */
export function splitEmoji(text: string): TextRun[] {
  const runs: TextRun[] = [];
  let plain = "";
  let last = 0;
  CLUSTER.lastIndex = 0;
  for (let m = CLUSTER.exec(text); m; m = CLUSTER.exec(text)) {
    const at = m.index;
    plain += text.slice(last, at);
    last = at + m[0].length;
    if (isPicture(m[0])) {
      if (plain) runs.push({ text: plain, emoji: false });
      plain = "";
      runs.push({ text: m[0], emoji: true });
    } else plain += m[0];
  }
  plain += text.slice(last);
  if (plain) runs.push({ text: plain, emoji: false });
  return runs;
}

/** The pieces a line may break between: each emoji whole, every other character on its own. */
export function textUnits(text: string): string[] {
  const out: string[] = [];
  for (const r of splitEmoji(text)) {
    if (r.emoji) out.push(r.text);
    else out.push(...Array.from(r.text));
  }
  return out;
}

/**
 * The emoji's name in the Noto files: its code points in lower-case hex,
 * at least 4 digits, joined by "_", without the emoji selector U+FE0F
 * ("❤️" → "2764", "👍🏽" → "1f44d_1f3fd", "1️⃣" → "0031_20e3").
 */
export function emojiFileCode(emoji: string): string {
  return Array.from(emoji)
    .filter((c) => c !== VS16)
    .map((c) => c.codePointAt(0)!.toString(16).padStart(4, "0"))
    .join("_");
}

