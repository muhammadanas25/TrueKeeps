/**
 * Editor v2's Filter panel: eight looks for the photos, in the tool rail
 * beside Layout, Photos, Style and Text (owner, 2026-12-15: "in the sidebar,
 * not on Adjust photo").
 *
 * What it shows, top to bottom:
 *   - "Photo": which photo the look goes on. One tile per photo on the open
 *     page (both pages of a spread on a computer), or the cover photo while
 *     the cover is open, then "All photos". It starts on ONE photo (owner,
 *     2026-12-15: "filter is applying to all album, only apply to single
 *     photo which is showing or show option to which photo to apply"): the
 *     photo tapped on the page, else the first photo showing. "All photos"
 *     is a deliberate choice; it sets the book's look and clears the
 *     photos' own, so the whole album matches.
 *   - the eight looks as tiles of the chosen photo, each drawn exactly as the
 *     page draws it (photo-filter.ts), so a tile is a true preview.
 * The looks and their numbers live in shared/photo-filters.ts (ADR 040, 041).
 */

import { Check, Images } from "lucide-react";
import { PHOTO_FILTERS, type PhotoFilterId } from "@shared/photo-filters";
import { photoName, type BuilderPhoto } from "../data";
import { photoFilterCss, vignetteStyle } from "../photo-filter";
import { hasImage, photoSrc } from "../upload/previews";
import { Section } from "./panels";

/** One photo the look can go on, or "all" for every photo in the album. */
export interface FilterChoice {
  key: string;
  /** the photo, for its tile; none for "All photos" */
  photo?: BuilderPhoto;
  /** the look it has now, drawn on its tile */
  look: PhotoFilterId;
  /** read out by screen readers: "Photo 2 on page 5", "Cover photo", "All photos" */
  label: string;
}

/** The "All photos" choice's key. */
export const ALL_PHOTOS = "all";

/** A small square of a photo in its current look, for the "Photo" row and the looks. */
function Tile({ photo, look }: { photo: BuilderPhoto | undefined; look: PhotoFilterId }) {
  const src = photo && hasImage(photo) ? photoSrc(photo, "thumb") : null;
  const vig = vignetteStyle(look);
  return (
    <>
      {src ? <img src={src} alt="" draggable={false} style={{ filter: photoFilterCss(look) }} /> : null}
      {vig ? <i style={vig} /> : null}
    </>
  );
}

export function FilterPanel({
  choices,
  picked,
  onChoose,
  value,
  ownCount,
  onPick,
}: {
  /** the photos showing, then "All photos" */
  choices: FilterChoice[];
  /** the key of the chosen one */
  picked: string;
  onChoose: (key: string) => void;
  /** the look in use for the chosen one */
  value: PhotoFilterId;
  /** photos with a look of their own, for the "All photos" note */
  ownCount: number;
  onPick: (id: PhotoFilterId) => void;
}) {
  const all = picked === ALL_PHOTOS;
  const chosen = choices.find((c) => c.key === picked);
  // the looks show the chosen photo; for "All photos", the first photo showing
  const shownPhoto = chosen?.photo ?? choices.find((c) => c.photo)?.photo;
  const hint = all
    ? ownCount
      ? `Changes every photo in the album, ${ownCount === 1 ? "the one with its own look" : `the ${ownCount} with their own looks`} included. Prints exactly as you see it.`
      : "Changes every photo in the album. Prints exactly as you see it."
    : "Only this photo changes. Tap another photo above, or on the page, to change it. Prints exactly as you see it.";
  return (
    <>
      <Section label="Photo">
        <div className="tke-filter-who" role="radiogroup" aria-label="Which photo">
          {choices.map((c) => {
            const on = c.key === picked;
            return (
              <button key={c.key} role="radio" aria-checked={on} aria-label={c.photo ? `${photoName(c.photo)}, ${c.label.toLowerCase()}` : c.label} title={c.photo ? photoName(c.photo) : c.label} className={"tke-filter-whoc" + (on ? " on" : "") + (c.photo ? "" : " all")} onClick={() => onChoose(c.key)}>
                {c.photo ? (
                  <Tile photo={c.photo} look={c.look} />
                ) : (
                  <span className="tke-filter-allc">
                    <Images size={18} aria-hidden="true" />
                    All photos
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </Section>
      <Section label="Look" hint={hint}>
        <div className="tke-filters" role="radiogroup" aria-label={all ? "Look for every photo" : `Look for ${chosen?.label.toLowerCase() ?? "this photo"}`}>
          {PHOTO_FILTERS.map((f) => {
            const on = f.id === value;
            return (
              <button key={f.id} role="radio" aria-checked={on} className={"tke-filter" + (on ? " on" : "")} onClick={() => onPick(f.id)} title={f.hint}>
                <span className="tke-filter-ph">
                  <Tile photo={shownPhoto} look={f.id} />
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
    </>
  );
}
