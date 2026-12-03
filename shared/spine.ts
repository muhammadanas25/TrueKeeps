/**
 * The spine's width, from the number of inner sheets.
 *
 * What: the owner's print file spec (Hashmi Aamir, 2026-12-02) and the cover
 * layout spec (truekeeps-cover-layout/SPEC.md section 1, approved
 * 2026-12-03) fix it in two steps, measured from the binder's books:
 *   5 to 10 inner sheets   0.5 in
 *   11 to 16 inner sheets  0.8 in
 * The Top and Back print is back (12 in) + spine + front (12 in), so 24.5 in
 * or 24.8 in long (server/print/jpegs.ts).
 *
 * One rule, three readers: the step 3 turnable book (ComposeScreen), the
 * printed cover (server/print/pdf.ts, page 3 of cover.pdf) and the cover
 * layout's spine text sizes (shared/cover-layout.ts). It replaces the
 * 2026-11-30 estimate (two 3 mm boards plus 1 mm a sheet).
 *
 * How the title is set on the spine (top to bottom, sizes per font pair, the
 * Photo cover's date at the foot) is shared/cover-layout.ts layoutSpine.
 */

/** Fewest and most sheets a book can have (arrange.ts MAX_SHEETS; books start at 5). */
export const SPINE_MIN_SHEETS = 5;
export const SPINE_MAX_SHEETS = 16;

/** Up to this many inner sheets the spine is the thin one. */
export const SPINE_THIN_MAX_SHEETS = 10;

/** The two spine widths, in inches. */
export const SPINE_THIN_IN = 0.5;
export const SPINE_THICK_IN = 0.8;

/** Sheets in a book of `pages` pages, within the 5 to 16 a book can have. */
export const sheetsFor = (pages: number) => Math.min(SPINE_MAX_SHEETS, Math.max(SPINE_MIN_SHEETS, Math.ceil(pages / 2)));

/** The spine's width in inches for a book of `sheets` inner sheets: 0.5 up to 10, 0.8 from 11. */
export const spineWidthIn = (sheets: number): number => (sheets <= SPINE_THIN_MAX_SHEETS ? SPINE_THIN_IN : SPINE_THICK_IN);
