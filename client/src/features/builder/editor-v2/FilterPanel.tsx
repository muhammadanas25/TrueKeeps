/**
 * Editor v2's Filter panel: eight looks for the photos, in the tool rail
 * beside Layout, Photos, Style and Text (owner, 2026-12-15: "in the sidebar,
 * not on Adjust photo").
 *
 * What it shows:
 *   - "Every photo" / "This photo": every photo sets the book's filter (and
 *     clears the photos' own, so the whole album matches); this photo sets
 *     only the photo selected on the page, or the cover photo when the cover
 *     is open. With nothing selected only "Every photo" is offered, with a
 *     line saying how to pick one photo.
 *   - the eight looks as tiles of the photo being worked on (the selected
 *     one, else the cover's or the page's first), each drawn exactly as the
 *     page draws it (photo-filter.ts), so a tile is a true preview.
 * The looks and their numbers live in shared/photo-filters.ts (ADR 040).
 */

import { Check } from "lucide-react";
import { PHOTO_FILTERS, type PhotoFilterId } from "@shared/photo-filters";
import type { BuilderPhoto } from "../data";
import { photoFilterCss, vignetteStyle } from "../photo-filter";
import { hasImage, photoSrc } from "../upload/previews";
import { Section, Seg } from "./panels";

export type FilterScope = "book" | "photo";

export function FilterPanel({
  photo,
  scope,
  canPickPhoto,
  photoLabel,
  value,
  ownCount,
  onScope,
  onPick,
}: {
  /** the photo the tiles show */
  photo: BuilderPhoto | undefined;
  scope: FilterScope;
  /** a photo is selected (or the cover is open), so "This photo" can be offered */
  canPickPhoto: boolean;
  /** "This photo" or "Cover photo" */
  photoLabel: string;
  /** the look in use for the scope */
  value: PhotoFilterId;
  /** photos with a filter of their own, for the "Every photo" note */
  ownCount: number;
  onScope: (s: FilterScope) => void;
  onPick: (id: PhotoFilterId) => void;
}) {
  const src = photo && hasImage(photo) ? photoSrc(photo, "thumb") : null;
  const hint =
    scope === "photo"
      ? "Only this photo changes. Prints exactly as you see it."
      : ownCount
        ? `Sets every photo, ${ownCount === 1 ? "the one with its own filter" : `the ${ownCount} with their own filters`} included. Prints exactly as you see it.`
        : canPickPhoto
          ? "Prints exactly as you see it."
          : "To change one photo only, tap it on the page. Prints exactly as you see it.";
  return (
    <Section
      label="Look"
      right={
        canPickPhoto ? (
          <Seg<FilterScope>
            small
            value={scope}
            onChange={onScope}
            options={[
              { v: "book", label: "Every photo" },
              { v: "photo", label: photoLabel },
            ]}
          />
        ) : null
      }
      hint={hint}
    >
      <div className="tke-filters" role="radiogroup" aria-label={scope === "photo" ? `Filter for ${photoLabel.toLowerCase()}` : "Filter for every photo"}>
        {PHOTO_FILTERS.map((f) => {
          const on = f.id === value;
          const vig = vignetteStyle(f.id);
          return (
            <button key={f.id} role="radio" aria-checked={on} className={"tke-filter" + (on ? " on" : "")} onClick={() => onPick(f.id)} title={f.hint}>
              <span className="tke-filter-ph">
                {src ? <img src={src} alt="" draggable={false} style={{ filter: photoFilterCss(f.id) }} /> : null}
                {vig ? <i style={vig} /> : null}
                {on ? (
                  <b className="tke-filter-tick" aria-hidden="true">
                    <Check size={13} strokeWidth={3} />
                  </b>
                ) : null}
              </span>
              <span className="tke-filter-n">{f.name}</span>
            </button>
          );
        })}
      </div>
    </Section>
  );
}
