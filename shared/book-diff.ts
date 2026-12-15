/**
 * What changed between two copies of a book, in words staff read at a glance
 * (owner, 2026-12-15: a customer "make some adjustments which I can't see as
 * admin").
 *
 * What: `sameBook` says whether two copies print the same; `bookChanges`
 * lists what differs, as "Cover", "Page 6", "Style", "2 pages added".
 *
 * Approach: every value is put in a canonical form first (keys sorted, empty
 * values dropped, fields that never print ignored), so a copy that only went
 * through a save round trip compares equal. Pages are compared one by one, by
 * position, against the page in the same place; the cover and the book-wide
 * settings are compared as groups of fields.
 *
 * Why here: the server uses it for the order page's notice and for "Update my
 * order"; the admin side-by-side view uses `changedPages` to start on the first
 * changed page and mark the ones that differ.
 */
import type { BuilderDocument } from "./document";

/** Fields that change without the printed book changing. */
const IGNORED = new Set(["flagged", "customized"]);

/** A value in a form two copies can be compared by. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return Object.keys(o)
      .filter((k) => !IGNORED.has(k) && o[k] !== undefined && o[k] !== null)
      .sort()
      .reduce<Record<string, unknown>>((out, k) => ((out[k] = canonical(o[k])), out), {});
  }
  return v;
}

const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a ?? null)) === JSON.stringify(canonical(b ?? null));

/** The book as printed, as one string (equal strings print the same book). */
export const printableOf = (doc: BuilderDocument): string => JSON.stringify(canonical(doc));

/** Do the two copies print the same book? */
export const sameBook = (a: BuilderDocument, b: BuilderDocument) => printableOf(a) === printableOf(b);

/** The fields that make the cover; a change to any of them is "Cover". */
const COVER = ["title", "subtitle", "coverStyle", "coverPattern", "coverFrame", "coverPhotoId"] as const;
/** Book-wide looks; a change to any of them is "Style". */
const STYLE = ["themeId", "pageColor", "fontId", "edge", "photoFilter", "density"] as const;

/** Indexes of the pages that differ (pages only one copy has count too). */
export function changedPages(before: BuilderDocument, after: BuilderDocument): number[] {
  const out: number[] = [];
  const n = Math.max(before.pages.length, after.pages.length);
  for (let i = 0; i < n; i++) if (!same(before.pages[i], after.pages[i])) out.push(i);
  return out;
}

/**
 * What changed from `before` to `after`, in the order staff look at a book:
 * cover, pages, captions, style, paper, page count.
 */
export function bookChanges(before: BuilderDocument, after: BuilderDocument): string[] {
  const out: string[] = [];
  const b = before as unknown as Record<string, unknown>;
  const a = after as unknown as Record<string, unknown>;
  if (COVER.some((k) => !same(b[k], a[k]))) out.push("Cover");
  const shared = Math.min(before.pages.length, after.pages.length);
  for (const i of changedPages(before, after)) if (i < shared) out.push(`Page ${i + 1}`);
  if (!same(b.captionsHidden, a.captionsHidden)) out.push("Captions");
  if (STYLE.some((k) => !same(b[k], a[k]))) out.push("Style");
  if (!same(b.finish, a.finish)) out.push("Paper finish");
  const diff = after.pages.length - before.pages.length;
  if (diff > 0) out.push(`${diff} ${diff === 1 ? "page" : "pages"} added`);
  if (diff < 0) out.push(`${-diff} ${diff === -1 ? "page" : "pages"} removed`);
  // something else differs (e.g. the occasion): still a change, said plainly
  if (!out.length && !sameBook(before, after)) out.push("Book details");
  return out;
}
