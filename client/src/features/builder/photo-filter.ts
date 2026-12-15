/**
 * Photo filters in the browser: the SVG definitions, mounted once, and the
 * styles a filtered photo is drawn with.
 *
 * What: shared/photo-filters.ts holds the eight looks as colour matrices.
 * The browser draws a look with an SVG <feColorMatrix> (exact, in sRGB) on
 * the photo's <img>, and the vignette as a gradient overlay on its frame.
 * This module puts the one hidden <svg> holding those filters into the page
 * the first time any photo needs one (ensurePhotoFilterDefs), and gives the
 * CSS for the image (photoFilterCss) and the overlay (vignetteStyle).
 *
 * Why a mounted <svg> rather than CSS filter functions: the functions can't
 * express every matrix (Warm moves each channel on its own), and the print
 * applies the same matrices (server/print/render.ts), so this way the page
 * prints as it looks (ADR 040).
 */

import type { CSSProperties } from "react";
import { VIGNETTE_CSS, photoFilterById, photoFilterDefs, svgFilterId, type PhotoFilterId } from "@shared/photo-filters";

const DEFS_ID = "tk-photo-filter-defs";

/** Put the filter definitions into the page once. Safe to call on every render; does nothing on the server. */
export function ensurePhotoFilterDefs(): void {
  if (typeof document === "undefined" || document.getElementById(DEFS_ID)) return;
  const holder = document.createElement("div");
  holder.id = DEFS_ID;
  holder.setAttribute("aria-hidden", "true");
  holder.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none";
  holder.innerHTML = photoFilterDefs();
  document.body.appendChild(holder);
}

/** The CSS `filter` for a photo's <img>, or undefined for Original. */
export function photoFilterCss(id: PhotoFilterId | null | undefined): string | undefined {
  const f = photoFilterById(id);
  if (f.id === "original") return undefined;
  ensurePhotoFilterDefs();
  return `url(#${svgFilterId(f.id)})`;
}

/** The vignette overlay's style for a filter, or null when it has none. */
export function vignetteStyle(id: PhotoFilterId | null | undefined): CSSProperties | null {
  const f = photoFilterById(id);
  if (!f.v) return null;
  return { position: "absolute", inset: 0, pointerEvents: "none", background: VIGNETTE_CSS, opacity: f.v };
}
