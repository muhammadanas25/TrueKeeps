/**
 * Photo filters: eight looks a customer can give their photos, defined once
 * as numbers so the editor and the print draw them the same way.
 *
 * What: Original, Black & white, Spotlight, Noir, Warm, Vivid, Soft and
 * Vintage (owner, 2026-12-15, approved on the design canvas). Each is
 *   m  a 3 x 3 colour matrix and
 *   o  an offset per channel   out = m · (r, g, b) + o, values 0..1, clamped
 *   v  a vignette strength: the edges darken towards black, from nothing at
 *      45% of the way to the corner up to `v` at the corner
 * computed in sRGB (no linearising), which is what CSS filter functions and
 * an SVG filter with color-interpolation-filters="sRGB" do.
 *
 * Where each side draws them:
 *   browser  an SVG <feColorMatrix> per filter (photoFilterDefs, mounted once
 *            by client/src/features/builder/photo-filter.ts) on the photo's
 *            <img>, and the vignette as a radial-gradient overlay on the
 *            photo's frame (book.tsx Ph)
 *   print    applyPhotoFilter on the raw pixels of each cut photo
 *            (server/print/render.ts), after framing, so the vignette sits
 *            on the frame the customer saw, as in the browser
 * The vignette's shape is CSS's `radial-gradient(ellipse at center, …)`, whose
 * default size is "farthest-corner": an ellipse with the box's proportions
 * that passes through the corners. A pixel's place on it is its distance from
 * the centre in half-widths and half-heights, divided by √2.
 *
 * Where a photo's filter comes from (ADR 040): its placement's own `filter`
 * ("This photo"), else the book's `photoFilter` ("Every photo"), else none.
 *
 * Why matrices: they are exact on both sides (feColorMatrix is a matrix;
 * the print is the same arithmetic), so the page prints as it looked. The
 * numbers were made from standard pieces: grey from Rec. 709 luminance
 * (0.2126, 0.7152, 0.0722, as CSS grayscale() uses), saturation and contrast
 * as CSS defines them, sepia as CSS's sepia() matrix.
 */

export const PHOTO_FILTER_IDS = ["original", "mono", "spotlight", "noir", "warm", "vivid", "soft", "vintage"] as const;
export type PhotoFilterId = (typeof PHOTO_FILTER_IDS)[number];

export interface PhotoFilter {
  id: PhotoFilterId;
  name: string;
  /** a few words for the picker's tooltip */
  hint: string;
  /** rows: red, green, blue out; columns: red, green, blue in */
  m: readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];
  /** added to each channel (0..1 scale) */
  o: readonly [number, number, number];
  /** vignette darkness at the corners, 0 = none */
  v: number;
}

const I = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
] as const;

export const PHOTO_FILTERS: readonly PhotoFilter[] = [
  { id: "original", name: "Original", hint: "As you took it", m: I, o: [0, 0, 0], v: 0 },
  {
    id: "mono",
    name: "Black & white",
    hint: "Classic grey tones",
    // grey, contrast 1.12
    m: [
      [0.2381, 0.801, 0.0809],
      [0.2381, 0.801, 0.0809],
      [0.2381, 0.801, 0.0809],
    ],
    o: [-0.06, -0.06, -0.06],
    v: 0,
  },
  {
    id: "spotlight",
    name: "Spotlight",
    hint: "Soft dark edges, light in the middle",
    // contrast 1.06, strong vignette
    m: [
      [1.06, 0, 0],
      [0, 1.06, 0],
      [0, 0, 1.06],
    ],
    o: [-0.03, -0.03, -0.03],
    v: 0.6,
  },
  {
    id: "noir",
    name: "Noir",
    hint: "Deep black and white, dark edges",
    // grey, contrast 1.4, light vignette
    m: [
      [0.2976, 1.0013, 0.1011],
      [0.2976, 1.0013, 0.1011],
      [0.2976, 1.0013, 0.1011],
    ],
    o: [-0.2, -0.2, -0.2],
    v: 0.35,
  },
  {
    id: "warm",
    name: "Warm",
    hint: "Golden, like late afternoon",
    // saturation 1.08, red up 7%, blue down 14%, contrast 1.03
    m: [
      [1.1715, -0.0631, -0.0064],
      [-0.0175, 1.0535, -0.0059],
      [-0.0151, -0.0507, 0.9515],
    ],
    o: [0.0056, -0.0047, -0.015],
    v: 0,
  },
  {
    id: "vivid",
    name: "Vivid",
    hint: "Richer colour",
    // saturation 1.4, contrast 1.1
    m: [
      [1.4465, -0.3147, -0.0318],
      [-0.0935, 1.2253, -0.0318],
      [-0.0935, -0.3147, 1.5082],
    ],
    o: [-0.05, -0.05, -0.05],
    v: 0,
  },
  {
    id: "soft",
    name: "Soft",
    hint: "Faded, gentle colour",
    // saturation 0.78, blacks lifted
    m: [
      [0.6945, 0.1322, 0.0133],
      [0.0393, 0.7874, 0.0133],
      [0.0393, 0.1322, 0.6685],
    ],
    o: [0.1, 0.09, 0.1],
    v: 0,
  },
  {
    id: "vintage",
    name: "Vintage",
    hint: "Old print tones, soft edges",
    // 65% sepia, contrast 0.95, light vignette
    m: [
      [0.5752, 0.4749, 0.1167],
      [0.2155, 0.7561, 0.1037],
      [0.168, 0.3297, 0.4134],
    ],
    o: [0.0535, 0.044, 0.025],
    v: 0.25,
  },
];

/** The vignette starts this far from the centre (as a share of the way to the corner). */
export const VIGNETTE_START = 0.45;

const byId = new Map(PHOTO_FILTERS.map((f) => [f.id, f] as const));

/** A filter by id; anything unknown (an older or hand-made document) is Original. */
export function photoFilterById(id: string | null | undefined): PhotoFilter {
  return (id && byId.get(id as PhotoFilterId)) || PHOTO_FILTERS[0];
}

/** True when this id changes the photo at all (not absent, not Original). */
export const isFiltered = (id: string | null | undefined): boolean => photoFilterById(id).id !== "original";

/**
 * The filter a photo is drawn with: its own ("This photo"), else the book's
 * ("Every photo"), else Original.
 */
export function effectiveFilter(own: string | null | undefined, book: string | null | undefined): PhotoFilterId {
  return photoFilterById(own ?? book).id;
}

/** The SVG filter element's id in the page for a filter (photoFilterDefs). */
export const svgFilterId = (id: PhotoFilterId) => `tk-photo-filter-${id}`;

/** feColorMatrix `values` for a filter: 4 rows of 5, alpha untouched. */
export function feColorMatrixValues(f: PhotoFilter): string {
  const row = (i: number) => `${f.m[i][0]} ${f.m[i][1]} ${f.m[i][2]} 0 ${f.o[i]}`;
  return `${row(0)} ${row(1)} ${row(2)} 0 0 0 1 0`;
}

/**
 * The hidden <svg> holding one <filter> per look, as markup. The browser
 * mounts it once; each photo's <img> then uses `filter: url(#id)`.
 */
export function photoFilterDefs(): string {
  const filters = PHOTO_FILTERS.filter((f) => f.id !== "original")
    .map(
      (f) =>
        `<filter id="${svgFilterId(f.id)}" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">` +
        `<feColorMatrix type="matrix" values="${feColorMatrixValues(f)}"/></filter>`,
    )
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden"><defs>${filters}</defs></svg>`;
}

/** The CSS background of the vignette overlay; its opacity is the filter's `v`. */
export const VIGNETTE_CSS = `radial-gradient(ellipse at center, rgba(0,0,0,0) ${VIGNETTE_START * 100}%, rgba(0,0,0,1) 100%)`;

/**
 * Apply a filter to raw 8-bit pixels in place: the colour matrix on every
 * pixel, then the vignette over the whole buffer (which is the photo's frame
 * as printed). `channels` is 3 or 4; a 4th channel is left alone.
 *
 * Step by step, per pixel:
 *   1. read r, g, b as 0..1
 *   2. each out channel = its matrix row · (r, g, b) + offset, clamped 0..1
 *   3. with a vignette: t = distance from the centre in half-widths and
 *      half-heights / √2 (0 at the centre, 1 at a corner); darkness
 *      a = v · max(0, (t − 0.45) / 0.55); the colour × (1 − a), which is
 *      black at opacity a laid over it, as the CSS overlay does
 *   4. back to 0..255, rounded
 */
export function applyPhotoFilter(data: Uint8Array | Buffer, width: number, height: number, channels: number, id: string | null | undefined): void {
  const f = photoFilterById(id);
  if (f.id === "original") return;
  const [m0, m1, m2] = f.m;
  const [o0, o1, o2] = f.o;
  const inv = 1 / 255;
  const hw = width / 2;
  const hh = height / 2;
  const span = 1 - VIGNETTE_START;
  const clamp = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
  for (let y = 0; y < height; y++) {
    const dy = (y + 0.5 - hh) / hh;
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * channels;
      const r = data[p] * inv;
      const g = data[p + 1] * inv;
      const b = data[p + 2] * inv;
      let keep = 1;
      if (f.v) {
        const dx = (x + 0.5 - hw) / hw;
        const t = Math.min(1, Math.sqrt(dx * dx + dy * dy) / Math.SQRT2);
        if (t > VIGNETTE_START) keep = 1 - (f.v * (t - VIGNETTE_START)) / span;
      }
      data[p] = Math.round(clamp(m0[0] * r + m0[1] * g + m0[2] * b + o0) * keep * 255);
      data[p + 1] = Math.round(clamp(m1[0] * r + m1[1] * g + m1[2] * b + o1) * keep * 255);
      data[p + 2] = Math.round(clamp(m2[0] * r + m2[1] * g + m2[2] * b + o2) * keep * 255);
    }
  }
}
