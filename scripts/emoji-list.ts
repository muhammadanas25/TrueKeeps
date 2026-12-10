/**
 * Write shared/emoji-supported.ts: every emoji the print can draw.
 *
 * What: lists the Noto emoji files (googlefonts/noto-emoji) at the commit the
 * print uses (NOTO_COMMIT, shared/emoji.ts): the 3D set's 512 px PNGs and
 * the 2D set's SVGs, which the print falls back to (server/print/emoji.ts).
 * Their names, without the "emoji_u" and the extension, are the codes
 * emojiFileCode() gives; the builder refuses any emoji not in the list as
 * the customer types (ADR 039).
 *
 * Run after moving NOTO_COMMIT forward:
 *   npx tsx scripts/emoji-list.ts
 */

import { writeFileSync } from "node:fs";
import { NOTO_COMMIT } from "../shared/emoji";

const res = await fetch(`https://api.github.com/repos/googlefonts/noto-emoji/git/trees/${NOTO_COMMIT}?recursive=1`, {
  headers: { Accept: "application/vnd.github+json", "User-Agent": "truekeeps-emoji-list" },
});
if (!res.ok) throw new Error(`GitHub tree HTTP ${res.status}`);
const tree = (await res.json()) as { truncated: boolean; tree: Array<{ path: string }> };
if (tree.truncated) throw new Error("GitHub cut the file list short; list 3D/png/512 and 2D/svg separately");

const codes = new Set<string>();
for (const { path } of tree.tree) {
  const m = /^(?:3D\/png\/512\/emoji_u([0-9a-f_]+)\.png|2D\/svg\/emoji_u([0-9a-f_]+)\.svg)$/.exec(path);
  if (m) codes.add(m[1] ?? m[2]!);
}
if (codes.size < 3000) throw new Error(`only ${codes.size} emoji found; the repository layout may have changed`);

const sorted = Array.from(codes).sort();
const out = `/**
 * Every emoji the print can draw, by its Noto file code (emojiFileCode in
 * shared/emoji.ts), at noto-emoji commit ${NOTO_COMMIT}.
 * ${sorted.length} emoji. Made by scripts/emoji-list.ts; don't edit by hand.
 */

const CODES =
  ${JSON.stringify(sorted.join(","))};

/** The codes as a set, made on first use. */
let set: Set<string> | null = null;

/** Is there a Noto picture for this file code? */
export function hasNotoPicture(code: string): boolean {
  if (!set) set = new Set(CODES.split(","));
  return set.has(code);
}
`;
writeFileSync(new URL("../shared/emoji-supported.ts", import.meta.url), out);
console.log(`shared/emoji-supported.ts: ${sorted.length} emoji`);
