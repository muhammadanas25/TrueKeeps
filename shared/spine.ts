/**
 * The spine: its width from the sheet count, and how its title is set (owner,
 * 2026-11-30: "consistent for large books, 15 16 sheets, and small albums,
 * 5 6 sheets", and "include the spine in the sheet of front and back as it
 * needs to be printed there").
 *
 * What: one rule that both the step 3 turnable book (ComposeScreen) and the
 * printed cover (server/print/pdf.ts, page 3 of cover.pdf, placed between
 * back and front on the covers sheet by jpegs.ts) use. So the preview's
 * proportions and the print agree.
 *
 * Width: two boards plus the sheets between them. The numbers are an
 * ESTIMATE until the binder measures a real book: 3 mm a board and 1 mm a
 * sheet (a folded photo-paper sheet). 5 sheets come to 11 mm and 16 sheets
 * to 22 mm. Change SPINE_BOARD_MM / SPINE_MM_PER_SHEET once measured; the
 * preview and the print follow.
 *
 * Title: the book's title in its own heading font, running top to bottom (as
 * English spines read when the book lies face up), centred. It is set at half
 * the spine's width, so a thin and a thick book keep the same proportion,
 * capped so a 16-sheet book's title doesn't shout. It keeps 0.5 in clear at
 * each end, the same safe margin as the back cover (shared/back-cover.ts),
 * and shrinks to fit a long title.
 */

/** Fewest and most sheets a book can have (arrange.ts MAX_SHEETS; books start at 5). */
export const SPINE_MIN_SHEETS = 5;
export const SPINE_MAX_SHEETS = 16;

/** Each cover board's thickness, in mm (estimate, see above). */
export const SPINE_BOARD_MM = 3;

/** Each sheet's thickness, in mm (estimate, see above). */
export const SPINE_MM_PER_SHEET = 1;

/** The title's size as a fraction of the spine's width. */
export const SPINE_TITLE_FRACTION = 0.5;

/** The largest spine title on paper, in points. */
export const SPINE_TITLE_MAX_PT = 20;

/** Clear space at the top and bottom of the spine, in inches. */
export const SPINE_END_CLEAR_IN = 0.5;

/** Sheets in a book of `pages` pages, within the 5 to 16 a book can have. */
export const sheetsFor = (pages: number) => Math.min(SPINE_MAX_SHEETS, Math.max(SPINE_MIN_SHEETS, Math.ceil(pages / 2)));

/** The spine's width in mm for a book of `sheets` sheets. */
export const spineWidthMm = (sheets: number) => 2 * SPINE_BOARD_MM + Math.min(SPINE_MAX_SHEETS, Math.max(SPINE_MIN_SHEETS, sheets)) * SPINE_MM_PER_SHEET;
