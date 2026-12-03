# ADR 032: Exact print files, sending to the printer, and one cover layout for preview and print

- Status: accepted. Two owner specs, both from Hashmi Aamir:
  - "Truekeeps Print File & Send to Printer" (PDF, 2026-12-02)
  - the cover layout package `truekeeps-cover-layout/` (SPEC.md, approved 2026-12-03). It was not committed: it holds design renders and refers to font files.
- Owner answers on 2026-12-03:
  - The ZIP name and the message carry the full order number (TK-021226-104).
  - The back cover and spine keep following the page colour (ADR 030). The spec's "plain white" back describes the default look.
- No migration and no new environment variable. Books already ordered keep the print files that were already made. A print file made again gets the new names, sizes and cover layout.

## Context

The printer prints our JPEGs as they come, so every millimetre in them is on paper. Before this change:
- Sheets were 24 in plus a 3 mm cutting margin at each end (24.24 in).
- Names looked like `sheet-01-pages-01-02.jpg`, and the ZIP held a `readme.txt`.
- The ZIP downloaded as `Ayesha_Khan_TK-…zip`.
- The spine was an estimate: 2 boards of 3 mm plus 1 mm a sheet.

The cover preview and the print laid out text separately. The preview's CSS cut the date line with "..." (`text-overflow: ellipsis` on `.bb-cover-sub`, and a 2-line clamp on the title). The print had `ellipsis: true` on the same line. So a customer could not see their whole 40-character date, and line breaks could differ between screen and paper.

## Decision

### A. Print files (server/print/jpegs.ts, shared/order-number.ts)

1. **Exact sizes, cut at the trim.** The PDFs keep their 3 mm bleed as a record, but each page is drawn so its trim lands on the sheet:
   - Inner sheet: 12 x 24 in (7200 x 3600 px at 300 dpi).
   - Top and Back: 12 x (24 + spine) in, back | spine | front.
   - Resolution (300 / 640 dpi) is unchanged.
2. **Spine width** (`shared/spine.ts`): 0.5 in for 5 to 10 inner sheets, 0.8 in for 11 to 16. This replaces the estimate.
3. **JPEGs only.** The ZIP holds `Sheet 01.jpg`, `Sheet 02.jpg` … (always two digits), then `Top and Back.jpg`. There is no readme.
   - The covers are always one print. The "covers together / separate" print setting is gone; a stored value for it is ignored.
4. **ZIP name**: `Customer Name - DD MMM YYYY - Order ID.zip`, for example `Ayesha Khan - 02 DEC 2026 - TK-021226-104.zip`.
   - The date is the day the order was placed, in Pakistan time, with the month in capitals.
   - The name is reduced to plain letters, digits, spaces, `'`, `.` and `-`, so it never contains `#` or `&`.
   - The printer's ZIP has no version suffix. The PDFs, kept for the team, say which file and which rebuild they are.
   - The R2 download header now carries the exact name (RFC 5987), so spaces survive. Before, `[^\w.-]` turned them into underscores.

### B. Sending to the printer (shared/printer-message.ts, admin/SendToPrinter.tsx)

1. **The message**: five lines.
   ```
   Customer Name: Ayesha Khan
   File Name: Ayesha Khan - 02 DEC 2026 - TK-021226-104
   Paper category: Luster Matte
   Order ID: TK-021226-104
   Cover: White
   ```
   Matte prints as "Luster Matte" and Glossy as "Hot Glossy". The website still says Matte and Glossy.
2. **Two buttons on the order page**, in the next-step card and on the print file row, Send ZIP first:
   - **Send ZIP** opens the share sheet with the file (`navigator.share({ files })`), where staff pick WhatsApp and the printer.
     - The page fetches the bytes from a new same-site, staff-only, audited endpoint: `GET /api/admin/ops/orders/:id/print/:version/jpegs/file`. It streams from storage, because a fetch from R2's own link would be blocked as cross-site.
     - A browser allows the share sheet only for a few seconds after a tap. If a big ZIP takes longer to arrive, the button becomes "Share ZIP now", and the next tap shares the file it already has.
     - Browsers that can't share a ZIP get the ordinary download instead, named for the printer. Chrome on Android and most desktop browsers accept only images, video, audio, text and PDF; iOS Safari shares a ZIP.
   - **Send message** links to `https://wa.me/923452787714?text=…` with the message, line breaks kept.
   - The status button beside them is now "Mark sent to printer", so it isn't confused with the two sending buttons.

### C. One cover layout for preview and print (shared/cover-layout.ts)

1. **One pure function per surface**, `layoutFront` and `layoutSpine`, works in inches and returns lines, sizes and positions.
   - Print (`pdf.ts`) and preview (`CoverWords.tsx`) only draw what it returns. Neither wraps text itself, so the line breaks are the same by construction.
   - Nothing is ever cut with "...". The clamp and the ellipsis are gone from both sides.
2. **The same measurements on both sides.**
   - A browser and pdfkit measure fonts slightly differently, and that can move a word to the next line.
   - So `scripts/cover-metrics.ts` reads each pair face's TrueType file from Fontshare and commits its advance widths, kerning (pairs of at least 1% of an em), ascent and descent to `shared/cover-metrics/`.
   - These are numbers about the fonts, not the fonts, so the public repository still has no font files (ADR 020).
   - Each face is its own chunk, 0.5 to 22 KB gzipped. The browser loads only the book's two faces.
   - Accuracy against fontkit's real layout is within 0.2%, except Comico. Its contextual alternates put it about 1 to 2% out on real titles and 6% on "WWWWWW" stress strings. Both sides use the same table, so the breaks still agree.
3. **The spec's geometry and rules**, in `shared/cover-layout.ts`:
   - Minimal (code `classic`): photo 8 x 6 in at (2, 1.25), with the same crop code at the new frame size. Words are centred around 9.0 in, in an 8 in box with a 0.3 in gap.
   - Just text (code `minimal`): words centred around 5.6 in, in a 9 in box with a 0.4 in gap.
   - Photo cover (code `moment`): 11 x 11 in inside a 0.5 in border, with no words on the front.
   - Sizes come from the spec's point table, per pair.
   - Line heights are 1.08 for the title and 1.3 for the date. Lines are balanced.
   - The title shrinks in 1% steps down to 40%, then breaks inside a word. The date never shrinks.
   - The spine is one line reading top to bottom, shrinking in 1% steps.
     - On the Photo cover, the title starts 1 in from the top and the date ends 1 in from the bottom (at most 5 in long), at least 0.5 in apart.
     - On other covers, the title alone is centred.
4. **Positions.** The baseline sits where CSS puts it in a line box, using the face's ascent and descent. pdfkit draws at that baseline (`baseline: "alphabetic"`).
   - The preview places blocks in fractions of the cover's width (`--pw`). The spine uses container units, so the text is at its printed size and place along the 12 in, whatever thickness the 3-D book draws.
   - Measured in the browser, the preview matches the print to within a screen pixel. Example (Romantic, Just text): title top 4.27 in on screen vs 4.29 in in the layout; photo 8 x 6 at (2, 1.25).
5. **Outside the spec**, as before:
   - The pattern cover and the styles retired before 2026-11-22 keep their own front, without the clamp and ellipsis.
   - Books in the four retired fonts have no metrics. They print in the standard PDF fonts as always, with their words on the spec's centre line and box, and the old spine rule.
6. **Editor.**
   - The cover-photo crop (CoverAdjust) works on the 8 x 6 frame. Its zoom limit and DPI use the real size.
   - The editable cover title reads back the laid-out lines with their breaks turned into spaces, and is remounted on each new title.
   - Title inputs are capped at 32 (the classic editor allowed 48). The date stays at 40.

## Tests

- `npx tsx shared/cover-layout.test.ts`: the owner's 1,440 test combinations (8 pairs x 6 titles x 5 dates x (2 fronts + 2 spine styles x 2 widths)) pass. Also checked: the spec sizes, centring on 9.0 / 5.6 in, and that the layout is deterministic.
- `npx tsx server/print/jpegs.test.ts [640]`: names, JPEGs only, exactly 24 x 12 in sheets with no red bleed anywhere, Top and Back at 24.5 / 24.8 in, back | spine | front order, and refusal of a cover.pdf with no spine page.
- `npx tsx shared/order-number.test.ts` and `npx tsx shared/printer-message.test.ts`: ZIP and file names; one Matte and one Glossy message, exactly 5 lines, wa.me encoding with line breaks.

## Consequences

- The printer's WhatsApp number is in the code (the spec gives it), so it is in the public repository.
- Rebuilding an old order's print file changes its cover to the new layout. That is intended: it is what the customer now sees.
- A new font pair needs `npx tsx scripts/cover-metrics.ts` and a row in `COVER_SIZES_PT`.
