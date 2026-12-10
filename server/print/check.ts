/**
 * Print check — every photo spot of an order, measured, for the admin order
 * page (ADR 036, owner-approved design "Admin order page: print check").
 *
 * What: for the order's frozen book, each spot's printed size, the photo's
 * pixel size, its dpi there, and whether it will print blurry. The blurry
 * spots are listed one by one; the rest are only counted ("41 other spots:
 * fine"), because staff need the few, not the many.
 *
 * Approach: the SAME rule the customer saw (client print.ts: pageQuality,
 * blurrySpots, printsBlurry), run on the order's documentSnapshot, so admin
 * and step 6 can never disagree about which spots are blurry. The photo
 * sizes are the document's: what the customer's device measured from the
 * original, the same numbers the print render works from.
 *
 * Why not the print manifest's dpi: the manifest exists only once the print
 * file is built, and caps dpi at 300. The check is wanted before that, to ask
 * for sharper photos while the order can still wait.
 */
import type { BuilderDocument } from "@shared/document";
import type { BookPage, BuilderPhoto } from "../../client/src/features/builder/data";
import { blurrySpots, coverSpotInches, indexPhotos, pageQuality, spotName } from "../../client/src/features/builder/print";

/** One blurry spot, as the admin table shows it. */
export interface PrintCheckRow {
  /** "Front cover", "Page 1 · full page", "Page 2 · photo 1" */
  spot: string;
  /** printed size, inches */
  inches: { w: number; h: number };
  /** the photo's pixel size, when known */
  px: { w: number; h: number } | null;
  dpi: number;
}

export interface PrintCheck {
  /** the spots that will print blurry, cover first, then by page */
  blurry: PrintCheckRow[];
  /** every other measured spot: fine */
  fine: number;
  /** the order was saved with step 6's list of blurry spots (doc.flagged entries with `where`), so the customer saw it */
  warned: boolean;
}

/** The print check of one order's book. */
export function printCheck(doc: BuilderDocument): PrintCheck {
  const pages = (doc.pages ?? []) as unknown as BookPage[];
  const photos = (doc.photos ?? []) as unknown as BuilderPhoto[];
  const idx = indexPhotos(photos);
  const cover = { photoId: doc.coverPhotoId ?? photos[0]?.id ?? null, style: doc.coverStyle, frame: (doc.coverFrame ?? null) as BookPage["slots"][number] | null };
  const spots = blurrySpots(pages, photos, cover);
  const blurry = spots.map((s): PrintCheckRow => {
    const page = s.where === "cover" ? null : pages[s.where];
    const part = !page ? "" : page.layout === "full" ? " · full page" : page.slots.length > 1 ? ` · photo ${s.slotIndex + 1}` : "";
    const p = idx.get(s.photoId);
    return { spot: spotName(s) + part, inches: s.inches, px: p?.w && p.h ? { w: p.w, h: p.h } : null, dpi: Math.round(s.dpi) };
  });
  // every spot on the pages plus the cover photo, when the cover shows one
  const total = pages.reduce((n, pg) => n + pageQuality(pg, idx).length, 0) + (cover.photoId && coverSpotInches(cover.style) ? 1 : 0);
  const warned = (doc.flagged ?? []).some((f) => f.where !== undefined);
  return { blurry, fine: Math.max(0, total - blurry.length), warned };
}
