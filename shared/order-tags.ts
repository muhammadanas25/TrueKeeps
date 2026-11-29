/**
 * Staff tags on orders (docs/adr/029; canvas "Orders, cleaner" O1/O3).
 *
 * What: short labels the team puts on an order ("rush", "reprint", "call
 * first") to find and group orders. Customers never see them.
 *
 * Approach: tags are stored lower case with single spaces, so "Rush",
 * " rush " and "RUSH" are one tag and the filter list never shows
 * near-duplicates. Letters (any script), digits, spaces and - only, 24
 * characters, at most 10 per order: enough to label, too little to become a
 * second notes field.
 */

import { z } from "zod";

export const MAX_TAGS_PER_ORDER = 10;
export const MAX_TAG_LENGTH = 24;

/** Offered on a fresh install, before the team has used any of its own. */
export const STARTER_TAGS = ["rush", "reprint", "vip", "call first", "address check"] as const;

// built with the constructor: the tsconfig target predates the regex "u" flag
const NOT_TAG_CHARS = new RegExp("[^\\p{L}\\p{N} -]+", "gu");

/** "  Call   FIRST " → "call first"; null when nothing usable is left. */
export function normalizeTag(raw: string): string | null {
  const t = raw
    .normalize("NFC")
    .toLowerCase()
    .replace(NOT_TAG_CHARS, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_TAG_LENGTH)
    .trim();
  return t || null;
}

/** Clean a list: normalise each, drop empties and repeats, keep the order given. */
export function cleanTags(list: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const t = normalizeTag(raw);
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, MAX_TAGS_PER_ORDER);
}

const tagList = z.array(z.string().max(60)).max(MAX_TAGS_PER_ORDER * 2);

/** PUT /api/admin/ops/orders/:id/tags: the order's full tag list. */
export const setTagsSchema = z.object({ tags: tagList });

/** POST /api/admin/ops/orders/tags: add and/or remove tags on many orders. */
export const bulkTagsSchema = z
  .object({ ids: z.array(z.string().min(1).max(64)).min(1).max(100), add: tagList.optional(), remove: tagList.optional() })
  .refine((b) => (b.add?.length ?? 0) + (b.remove?.length ?? 0) > 0, "Nothing to change");

/** The new list after adding and removing; `add` keeps its order at the end. */
export function applyTagChange(current: readonly string[], add: readonly string[] = [], remove: readonly string[] = []): string[] {
  const gone = new Set(cleanTags(remove));
  return cleanTags([...current.filter((t) => !gone.has(t)), ...cleanTags(add).filter((t) => !gone.has(t))]);
}
