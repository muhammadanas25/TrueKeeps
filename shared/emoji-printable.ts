/**
 * Words the print can draw: emoji without a picture taken out as they're typed.
 *
 * What: printableText(text) drops each emoji the pinned Noto set
 * (shared/emoji-supported.ts, NOTO_COMMIT) has no picture for, so the print
 * never leaves a gap where the customer saw an emoji. The builder applies it
 * in its one state setter (client/src/features/builder/state.ts) to the
 * title, the date line and every caption, whichever box they're typed in,
 * and tells the customer once (ADR 039).
 *
 * Why its own module: the list is about 64 KB (11 KB compressed). The cover
 * layout, which the home page also loads, needs only shared/emoji.ts.
 */

import { emojiFileCode, splitEmoji } from "./emoji";
import { hasNotoPicture } from "./emoji-supported";

export { hasNotoPicture };

/**
 * `text` without the emoji the print has no picture for (newer than the
 * pinned Noto files, or not a real emoji), and how many were taken out. The
 * builder runs every title, date line and caption through this as it is
 * typed, so a customer never orders words that would print with a gap.
 * Text without emoji comes back as the same string.
 */
export function printableText(text: string): { text: string; removed: number } {
  const runs = splitEmoji(text);
  if (!runs.some((r) => r.emoji)) return { text, removed: 0 };
  let removed = 0;
  let out = "";
  for (const r of runs) {
    if (r.emoji && !hasNotoPicture(emojiFileCode(r.text))) removed++;
    else out += r.text;
  }
  // an emoji between two words leaves two spaces; keep one
  return removed ? { text: out.replace(/ {2,}/g, " "), removed } : { text, removed: 0 };
}
