/**
 * Emoji in the print: each one drawn as a picture, inline with the lettering.
 *
 * What: the book fonts (and the standard PDF fonts older books use) have no
 * emoji, so pdfkit would print nothing where the customer typed "💍". Every
 * place pdf.ts draws customer words goes through the helpers here:
 *   loadEmoji(texts)                    fetch the pictures a book needs, once
 *   emojiText(pdf, emo, text, x, y, o)  pdf.text() with emoji (wrapping,
 *                                       alignment, ellipsis, height)
 *   emojiLine(pdf, emo, text, x, base)  one line on a given baseline
 *   emojiWidth(pdf, text, o)            pdf.widthOfString() with emoji
 *   emojiHeight(pdf, text, o)           pdf.heightOfString() with emoji
 * Text without emoji goes straight to pdfkit as before, so books without
 * emoji print exactly as they did.
 *
 * The pictures: Google's Noto emoji (googlefonts/noto-emoji, Apache 2.0), the
 * 3D set's 512 px PNGs, glossy like the emoji iPhone customers see, and the
 * 2D set's SVGs (Android's look) for any emoji the 3D set lacks. Apple's
 * drawings may not be used outside Apple devices. The repository is pinned to
 * one commit so a reprint gets the same pictures. As with the fonts
 * (fonts.ts), no file is committed: each is fetched on first use and kept in
 * memory and a temp-dir cache.
 *
 * Failures: a network error or server error throws, so the print job fails
 * this attempt and the queue retries (pipeline.ts). An emoji neither set has
 * (newer than the pinned files, or not a real emoji) is left out of the
 * print with a warning in the log: retrying would never find it. The builder
 * refuses those as they're typed (shared/emoji-printable.ts), so only a book
 * saved before that check can hold one.
 *
 * Wrapping with emoji is done here (pdfkit can't wrap pictures): words are
 * put on lines greedily, as pdfkit does, a word too wide for the line is
 * broken between letters, and lines advance by pdfkit's own line height, so
 * a title with an emoji sits where the same title without one would.
 */

import { mkdir, readFile, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import sharp from "sharp";
import type PDFDocument from "pdfkit";
import { hasNotoPicture } from "@shared/emoji-printable";
import { EMOJI_ADVANCE_EM, EMOJI_SIZE_EM, EMOJI_TOP_EM, NOTO_COMMIT, emojiFileCode, splitEmoji, textUnits } from "@shared/emoji";

type Pdf = InstanceType<typeof PDFDocument>;

const NOTO = `https://raw.githubusercontent.com/googlefonts/noto-emoji/${NOTO_COMMIT}`;
/** Pixels on the picture's side: 512 covers a 0.8 in emoji at 640 dpi. */
const PX = 512;

/** Each emoji's PNG, or null when neither set has it. */
export type EmojiImages = Map<string, Buffer | null>;

const CACHE_DIR = join(tmpdir(), "truekeeps-emoji");
const memory = new Map<string, Promise<Buffer | null>>();

/** GET a Noto file: its bytes, null on 404, a throw on anything else (so the job retries). */
async function get(url: string): Promise<Buffer | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`emoji: ${url} HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** The emoji's picture as a PNG: the 3D set first, else the 2D SVG drawn at the same size. */
async function download(code: string): Promise<Buffer | null> {
  const file = join(CACHE_DIR, `${code}.png`);
  try {
    return await readFile(file);
  } catch {
    /* not cached yet */
  }
  let png = await get(`${NOTO}/3D/png/512/emoji_u${code}.png`);
  if (!png) {
    const svg = await get(`${NOTO}/2D/svg/emoji_u${code}.svg`);
    if (svg) png = await sharp(svg, { density: 600 }).resize(PX, PX, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  }
  if (!png) return null;
  await mkdir(CACHE_DIR, { recursive: true }).catch(() => undefined);
  await writeFile(file, png).catch(() => undefined); // the memory copy still serves this process
  return png;
}

/** One emoji's picture, fetched once per process (a failed fetch is forgotten so the retry tries again). */
function emojiPicture(code: string): Promise<Buffer | null> {
  let p = memory.get(code);
  if (!p) {
    p = download(code);
    memory.set(code, p);
    p.catch(() => memory.delete(code));
  }
  return p;
}

/**
 * Fetch the pictures for every emoji in `texts` (a book's title, date and
 * captions). Drawing is synchronous, so this runs before the first page.
 */
export async function loadEmoji(texts: Array<string | null | undefined>): Promise<EmojiImages> {
  const wanted = new Set<string>();
  for (const t of texts) if (t) for (const r of splitEmoji(t)) if (r.emoji) wanted.add(r.text);
  const out: EmojiImages = new Map();
  await Promise.all(
    Array.from(wanted).map(async (e) => {
      // the builder refuses these as they're typed; an older book may still hold one
      const png = hasNotoPicture(emojiFileCode(e)) ? await emojiPicture(emojiFileCode(e)) : null;
      if (!png) console.warn(`[print] emoji ${emojiFileCode(e)} has no Noto picture; left out of the print`);
      out.set(e, png);
    }),
  );
  return out;
}

/** The options of pdf.text() the helpers understand. */
export interface EmojiTextOptions {
  width?: number;
  height?: number;
  align?: "left" | "center" | "right";
  lineBreak?: boolean;
  ellipsis?: boolean;
  characterSpacing?: number;
}

const ELLIPSIS = "…";
const fontSize = (pdf: Pdf) => (pdf as unknown as { _fontSize: number })._fontSize;
const ascent = (pdf: Pdf) => ((pdf as unknown as { _font: { ascender: number } })._font.ascender / 1000) * fontSize(pdf);

/** pdf.widthOfString(), an emoji counting EMOJI_ADVANCE_EM of the current size. */
export function emojiWidth(pdf: Pdf, text: string, o: EmojiTextOptions = {}): number {
  const cs = o.characterSpacing ?? 0;
  let w = 0;
  let pieces = 0;
  for (const r of splitEmoji(text)) {
    w += r.emoji ? EMOJI_ADVANCE_EM * fontSize(pdf) : pdf.widthOfString(r.text, { characterSpacing: cs });
    pieces++;
  }
  return w + cs * Math.max(0, pieces - 1);
}

/**
 * Draw one line of `text` from `x`, its baseline at `base`, in the current
 * font, size and colour; each emoji's picture in its room. Nothing wraps.
 */
export function emojiLine(pdf: Pdf, emo: EmojiImages, text: string, x: number, base: number, o: Pick<EmojiTextOptions, "characterSpacing"> = {}): void {
  const size = fontSize(pdf);
  const cs = o.characterSpacing ?? 0;
  let at = x;
  for (const r of splitEmoji(text)) {
    if (r.emoji) {
      const png = emo.get(r.text);
      const side = EMOJI_SIZE_EM * size;
      if (png) pdf.image(png, at + (EMOJI_ADVANCE_EM * size - side) / 2, base - EMOJI_TOP_EM * size, { width: side, height: side });
      at += EMOJI_ADVANCE_EM * size + cs;
    } else {
      pdf.text(r.text, at, base, { lineBreak: false, baseline: "alphabetic", characterSpacing: cs });
      at += pdf.widthOfString(r.text, { characterSpacing: cs }) + cs;
    }
  }
}

/** `line` shortened, a letter or emoji at a time, until it and "…" fit in `width`. */
function withEllipsis(pdf: Pdf, line: string, width: number, o: EmojiTextOptions): string {
  if (emojiWidth(pdf, line, o) <= width) return line;
  const units = textUnits(line);
  while (units.length && emojiWidth(pdf, units.join("").trimEnd() + ELLIPSIS, o) > width) units.pop();
  return units.join("").trimEnd() + ELLIPSIS;
}

/** Lines as pdfkit would make them: words greedily, a too-wide word broken between letters. */
function wrap(pdf: Pdf, text: string, o: EmojiTextOptions): string[] {
  const width = o.width ?? Infinity;
  const fits = (s: string) => emojiWidth(pdf, s, o) <= width + 1e-6;
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (fits(next)) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      if (fits(word)) {
        line = word;
        continue;
      }
      for (const u of textUnits(word)) {
        if (line && !fits(line + u)) {
          lines.push(line);
          line = "";
        }
        line += u;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** The lines emojiText would draw, after the line-break, height and ellipsis rules. */
function layout(pdf: Pdf, text: string, o: EmojiTextOptions): string[] {
  const lh = pdf.currentLineHeight(true);
  if (o.lineBreak === false || o.width === undefined) {
    const one = text.replace(/\s*\n\s*/g, " ");
    return [o.ellipsis && o.width !== undefined ? withEllipsis(pdf, one, o.width, o) : one];
  }
  let lines = wrap(pdf, text, o);
  if (o.height !== undefined) {
    const room = Math.max(1, Math.floor((o.height + 1e-6) / lh));
    if (lines.length > room) {
      const cut = lines.slice(0, room);
      if (o.ellipsis) cut[room - 1] = withEllipsis(pdf, `${cut[room - 1]} ${lines[room]}`, o.width, o);
      lines = cut;
    }
  }
  return lines;
}

/** pdf.heightOfString() for emojiText's lines. */
export function emojiHeight(pdf: Pdf, text: string, o: EmojiTextOptions = {}): number {
  if (!splitEmoji(text).some((r) => r.emoji)) return pdf.heightOfString(text, o);
  return layout(pdf, text, o).length * pdf.currentLineHeight(true);
}

/**
 * pdf.text(text, x, y, o) with emoji drawn as pictures. Without emoji it is
 * exactly pdf.text. Leaves pdf.y below the last line, as pdf.text does.
 */
export function emojiText(pdf: Pdf, emo: EmojiImages, text: string, x: number, y: number, o: EmojiTextOptions = {}): void {
  if (!splitEmoji(text).some((r) => r.emoji)) {
    pdf.text(text, x, y, o);
    return;
  }
  const lh = pdf.currentLineHeight(true);
  const lines = layout(pdf, text, o);
  lines.forEach((line, i) => {
    let lx = x;
    if (o.width !== undefined && o.align && o.align !== "left") {
      const spare = o.width - emojiWidth(pdf, line, o);
      lx += o.align === "center" ? spare / 2 : spare;
    }
    emojiLine(pdf, emo, line, lx, y + i * lh + ascent(pdf), o);
  });
  pdf.x = x;
  pdf.y = y + lines.length * lh;
}
