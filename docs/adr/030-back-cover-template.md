# ADR 030: The back cover template, the spine on the covers sheet, JPEGs only in admin

- Status: accepted. On 2026-11-29 the owner sent "Album Back Tempelate.pdf", an Illustrator file with a 12 x 12 in artboard, saying it is the last page. They added: "make sure margin and color changes you do based on page color changes remain applicable".
- No migration, no API change. Books already ordered keep the print files that were already made; a print file made again uses the new layout and gains the spine.

## Context

Before this change, the back cover had one mark: the logo, 4 in wide, centred, 1 in above the bottom edge. It was Indigo where Indigo reads on the page colour (WCAG 4.5:1), and white where it doesn't (owner, 2026-11-22).

The template is drawn black on white and has two marks:
- the logo in the bottom left
- a QR code in the bottom right that opens https://thetruekeeps.com/ (checked with zbarimg)

## Decision

1. **One layout, shared** (`shared/back-cover.ts`).
   - Sizes in inches, measured from the template's vectors:
     - margins: 0.5 in from the trim
     - logo: 2.552 in wide
     - QR: 0.8725 in square, 21 modules
   - Both marks sit on the same line, 0.5 in above the bottom edge.
   - The QR is the template's own vector paths, moved to start at 0,0, and is not regenerated. The logo uses the existing brand-kit paths (`shared/logo.ts`), which have the same proportions as the template's logo.
2. **Print** (`server/print/pdf.ts` drawBack).
   - Margins are measured from the trim, not the bleed.
   - Sizes are scaled to the trim, so another trim keeps the template's proportions.
   - The print JPEGs, whether both covers on one sheet or as separate pictures, are rendered from this PDF, so they follow automatically.
3. **Preview** (`builder/book.tsx` BackCoverFace).
   - The same numbers, set as percentages of the cover, so it matches the print at any size.
   - It is used everywhere a back cover shows: the step 6 preview, and since 2026-11-30 the step 3 turnable book (LiveBook). The owner found that step 3 still drew its own small centred logo.
4. **Colour follows the page, as before.**
   - The logo and QR are Indigo where Indigo reads, and white where it doesn't (`logoColourOn`).
   - The ground is the page colour, or a pattern book's ground.
5. **The QR on a dark page.**
   - A light-on-dark QR code fails on some phone cameras.
   - So when the ink turns white, the QR stays Indigo on a white tile that reaches 2 modules past it, as a quiet zone.
   - The tile grows outward, so the QR's own place and size match the template.
6. **The spine** (owner, 2026-11-30: the spine "should be there in print also", "include the spine in the sheet of front and back", and "consistent for large books, 15 16 sheets, and small albums, 5 6 sheets").
   - Width (`shared/spine.ts`): 2 boards of 3 mm plus 1 mm a sheet, so 11 mm at 5 sheets and 22 mm at 16. This is an ESTIMATE until the binder measures a real book; change `SPINE_BOARD_MM` / `SPINE_MM_PER_SHEET` once measured.
   - Print: cover.pdf gains page 3, the spine, in the back's colour, with the title in the book's heading font.
     - The title runs top to bottom, centred, at half the spine's width (at most 20 pt).
     - It keeps 0.5 in clear at each end and shrinks to fit a long title.
   - The pipeline passes the printed sheet count.
   - The covers sheet in the ZIP is now back | spine | front, still 12 in tall, longer by the spine (24.67 in at 5 sheets, 25.10 in at 16, well within the Noritsu's 36 in). The readme gives the size and flags the estimate.
   - With covers printed apart, the spine is `98-spine.jpg`. A cover.pdf from before the spine still makes back | front.
   - Step 3 preview: the spine's thickness comes from the same rule (from the sheet count, not the photo count), drawn 1.35x thicker so a 5-sheet title stays readable on a phone.
     - The title is set in the book's own font; before, it was always Figtree.
     - Its size is half the spine, so thin and thick books look alike.
     - The spine uses the back's colour and the print's ink rule.
   - A draft opened again shows its full thickness; it used to collapse to the thin starting book.
7. **Admin order page shows only the printer's ZIP** (owner, 2026-11-30: "remove the pdf from order admin page").
   - The two PDFs are still made, because the JPEGs are rendered from them.
   - They show only for an old version that has no ZIP.

## Checked

- Rendered print covers on white, beige, rose (#D9667F), navy (#1F2A44) and a pattern ground. zbarimg reads HTTPS://THETRUEKEEPS.COM/ on all five at 100 dpi.
- On the white cover, both margins and the bottom distance measure 0.50 in from the trim. The logo measures 2.55 in and the QR 0.87 in.
- jpegs.test.ts checks the covers sheet with a spine:
  - it is longer by the spine
  - the spine is in the middle, with no bleed between the panels
  - the end margins are kept
  - covers printed apart add 98-spine.jpg
- Real covers sheets for 5 sheets (Elegant, white) and 16 sheets (Adventure, navy) were rendered and inspected.
- Step 3 was driven in a browser with 10 and 90 photos and two fonts.

## Consequences

- The template's black becomes Indigo on light pages. That follows the owner's earlier colour rule ("matching to color") rather than the template's black.
- If the owner wants black, change `LOGO_INDIGO` in `logoColourOn` to the template's near-black (#110F0D).
