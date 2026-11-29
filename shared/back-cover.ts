/**
 * The back cover, as the "Album Back Template" (Illustrator, 12 x 12 in, owner
 * 2026-11-29) draws it: the page colour, the truekeeps logo in the bottom
 * left and a QR code to thetruekeeps.com in the bottom right, each 0.5 in in
 * from the trim edges.
 *
 * What: one layout, in inches on the 12 in trim, that the step 6 preview
 * (builder/book.tsx BackCoverFace) and the printed cover (server/print/pdf.ts
 * composeCover; the print JPEGs are rendered from that PDF) both draw. So
 * what a customer sees is what prints.
 *
 * Measured from the template (864 pt artboard = 12 in):
 *   logo  x 36-219.73 pt, y 791.91-828 pt -> 0.5 in in, 2.552 in wide
 *   QR    x/y 765.18-828 pt               -> 0.5 in in, 0.8725 in square
 * Both sit on the same bottom line, 0.5 in above the trim.
 *
 * Colour follows the page, as the back cover always has (owner 2026-11-22,
 * "condition for logo with matching to color"): the template is drawn black
 * on white, and on any page colour the logo and QR use Indigo where Indigo
 * reads (WCAG 4.5:1), otherwise white (logoColourOn).
 *
 * The QR on a dark page: a phone camera reads dark squares on a light ground
 * most reliably. Light-on-dark QR codes fail on some phones, so when the ink
 * turns white, the QR gets a white tile reaching 2 modules past it (a quiet
 * zone) and stays Indigo inside it (QR_TILE_PAD_IN). The logo still turns
 * white. The QR itself never moves: the tile grows outward from it.
 */

/** The template's trim: 12 in square. */
export const BACK_TRIM_IN = 12;

/** Distance from the trim edges to the logo and the QR (template: 36 pt). */
export const BACK_MARGIN_IN = 0.5;

/** The logo's width (template: 183.73 pt); its height follows LOGO_VIEWBOX. */
export const BACK_LOGO_W_IN = 183.73 / 72;

/** The QR's side (template: 62.82 pt, 21 modules of 2.99 pt). */
export const BACK_QR_IN = 62.82 / 72;

/** How far the white tile behind the QR on a dark page reaches past it: two modules. */
export const QR_TILE_PAD_IN = (2 * 2.99) / 72;

/** Indigo, the logo's colour on a light page (brand kit). */
export const LOGO_INDIGO = "#2A1E5C";

/** The QR artwork's own box, in its units (pt): square. */
export const QR_VIEWBOX = 62.82;

/**
 * The template's QR (https://thetruekeeps.com/), as SVG path data moved to
 * start at 0,0. Nonzero fill rule: the finder squares' holes are drawn the
 * other way round. Kept as the original vectors rather than regenerated, as
 * with the logo: always the original artwork.
 */
export const QR_PATHS: string[] = [
  "M 17.95 17.95 L 17.95 2.99 L 2.99 2.99 L 2.99 17.95 Z M 20.94 20.94 L 0 20.94 L 0 0 L 20.94 0 Z M 20.94 20.94",
  "M 59.83 17.95 L 59.83 2.99 L 44.87 2.99 L 44.87 17.95 Z M 62.82 20.94 L 41.88 20.94 L 41.88 0 L 62.82 0 Z M 62.82 20.94",
  "M 17.95 59.82 L 17.95 44.87 L 2.99 44.87 L 2.99 59.83 Z M 20.94 62.82 L 0 62.82 L 0 41.88 L 20.94 41.88 Z M 20.94 62.82",
  "M 59.83 29.91 L 59.83 35.89 L 62.82 35.89 L 62.82 41.88 L 59.83 41.88 L 59.83 44.87 L 53.84 44.87 L 53.84 41.88 L 56.84 41.87 L 56.84 29.91 Z M 59.83 29.91",
  "M 35.95 50.85 L 32.91 50.85 L 32.9 47.8 L 35.89 47.86 Z M 35.95 50.85",
  "M 59.83 29.91 L 59.83 26.92 L 56.84 26.92 L 56.84 23.93 L 62.82 23.93 L 62.82 29.91 Z M 59.83 29.91",
  "M 20.94 26.92 L 17.95 26.92 L 17.95 29.91 L 20.94 29.91 L 20.94 32.9 L 14.95 32.9 L 14.95 23.93 L 20.94 23.93 Z M 20.94 26.92",
  "M 23.93 32.9 L 23.93 35.89 L 20.94 35.89 L 20.94 38.89 L 14.96 38.89 L 14.96 35.89 L 20.94 35.89 L 20.94 32.9 Z M 23.93 32.9",
  "M 47.86 35.89 L 47.86 38.89 L 44.87 38.89 L 44.87 35.89 Z M 47.86 35.89",
  "M 44.93 59.83 L 44.87 56.84 L 47.86 56.84 L 47.86 59.83 Z M 44.93 59.83",
  "M 32.9 14.95 L 29.91 14.95 L 29.91 11.96 L 26.92 11.96 L 26.92 8.97 L 29.91 8.97 L 29.91 2.99 L 26.92 2.99 L 26.92 5.98 L 23.93 5.98 L 23.93 0 L 35.89 0 L 35.9 2.92 L 35.96 2.99 L 38.89 2.99 L 38.89 5.98 L 35.89 5.98 L 35.89 3.06 L 35.82 2.99 L 32.9 2.99 Z M 32.9 14.95",
  "M 32.9 17.95 L 32.9 20.94 L 29.91 20.94 L 29.91 17.95 Z M 32.9 17.95",
  "M 41.88 56.89 L 41.88 59.83 L 44.93 59.83 L 44.87 62.82 L 35.9 62.82 L 35.84 59.83 L 38.89 59.83 L 38.89 56.89 Z M 41.88 56.89",
  "M 26.92 11.96 L 26.92 14.95 L 29.91 14.95 L 29.91 17.95 L 26.92 17.95 L 26.92 20.94 L 29.91 20.94 L 29.91 26.92 L 32.9 26.92 L 32.9 29.84 L 32.98 29.91 L 41.88 29.91 L 41.88 35.89 L 38.89 35.9 L 38.89 32.9 L 35.89 32.9 L 35.89 38.89 L 32.9 38.89 L 32.9 29.98 L 32.83 29.91 L 26.92 29.91 L 26.92 32.9 L 23.93 32.9 L 23.93 29.91 L 20.94 29.91 L 20.94 26.92 L 23.93 26.92 L 23.93 11.96 Z M 26.92 11.96",
  "M 41.82 53.84 L 38.89 53.84 L 38.89 56.89 L 35.89 56.84 L 35.84 59.83 L 32.9 59.83 L 32.91 53.84 L 35.89 53.84 L 35.95 50.85 L 41.88 50.85 Z M 41.82 53.84",
  "M 32.9 47.8 L 29.91 47.86 L 29.91 50.85 L 26.92 50.85 L 26.92 47.86 L 23.93 47.86 L 23.93 44.87 L 32.9 44.87 Z M 32.9 47.8",
  "M 53.84 29.91 L 53.84 41.88 L 50.85 41.88 L 50.85 44.87 L 47.86 44.87 L 47.86 47.86 L 44.87 47.86 L 44.87 41.88 L 47.86 41.88 L 47.86 38.89 L 50.86 38.89 L 50.86 35.89 L 47.86 35.89 L 47.86 29.98 L 47.79 29.91 L 44.87 29.91 L 44.87 26.92 L 32.9 26.92 L 32.9 20.94 L 35.89 20.94 L 35.89 17.95 L 32.9 17.95 L 32.9 14.95 L 35.89 14.95 L 35.89 8.97 L 38.89 8.98 L 38.89 23.93 L 50.85 23.93 L 50.86 26.92 L 47.86 26.92 L 47.86 29.84 L 47.93 29.91 Z M 53.84 29.91",
  "M 53.84 44.87 L 53.84 47.86 L 56.84 47.86 L 56.84 50.85 L 53.84 50.86 L 53.85 56.84 L 50.85 56.84 L 50.86 50.86 L 47.86 50.85 L 47.86 53.84 L 44.87 53.84 L 44.87 56.84 L 41.88 56.89 L 41.82 53.84 L 44.87 53.84 L 44.87 50.85 L 47.86 50.85 L 47.86 47.86 L 50.86 47.86 L 50.85 44.87 Z M 53.84 44.87",
  "M 32.91 50.85 L 32.91 53.84 L 29.91 53.84 L 29.91 50.85 Z M 32.91 50.85",
  "M 56.84 26.92 L 56.84 29.91 L 53.84 29.91 L 53.84 26.92 Z M 56.84 26.92",
  "M 8.97 29.92 L 2.99 29.91 L 2.99 32.91 L 0 32.91 L 0 29.91 L 2.99 29.91 L 2.99 26.92 L 0 26.92 L 0 23.93 L 8.97 23.93 L 8.97 26.92 L 11.96 26.93 L 11.96 38.89 L 0 38.89 L 0 35.89 L 8.97 35.89 Z M 8.97 29.92",
  "M 56.83 59.83 L 59.83 59.83 L 59.83 56.84 L 56.84 56.84 L 56.84 53.84 L 62.82 53.84 L 62.82 62.82 L 56.84 62.82 Z M 56.83 59.83",
  "M 29.91 59.82 L 29.91 62.82 L 23.93 62.82 L 23.93 53.85 L 26.92 53.84 L 26.92 59.83 Z M 29.91 59.82",
  "M 26.92 41.87 L 23.93 41.88 L 23.93 38.89 L 26.92 38.89 Z M 26.92 41.87",
  "M 38.82 44.87 L 35.89 44.87 L 35.89 41.88 L 38.89 41.88 L 38.89 44.8 L 38.96 44.87 L 41.88 44.87 L 41.88 47.86 L 38.89 47.86 L 38.89 44.94 Z M 38.82 44.87",
  "M 14.96 14.95 L 5.98 14.96 L 5.98 5.98 L 14.95 5.98 Z M 14.96 14.95",
  "M 56.84 14.95 L 47.86 14.96 L 47.86 5.98 L 56.84 5.98 Z M 56.84 14.95",
  "M 14.96 56.83 L 5.98 56.84 L 5.98 47.86 L 14.95 47.86 Z M 14.96 56.83"
];
