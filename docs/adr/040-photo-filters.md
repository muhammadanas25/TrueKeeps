# ADR 040: Photo filters

Date: 2026-12-15
Status: accepted

## Context

The owner asked for Instagram-style filters ("spotlight, black and white")
in the editor. The looks were approved on the design canvas ("Photo filters
in the editor"): Original, Black & white, Spotlight, Noir, Warm, Vivid, Soft
and Vintage, with our own names. On placement the owner said: in the
sidebar beside Layout and Style, not on Adjust photo.

The page has to print as it looks (the cover spec's "preview = print"), so
a filter can't be a browser-only effect.

## Decision

**One definition, two renderers.** `shared/photo-filters.ts` holds each look
as a 3 x 3 colour matrix, an offset per channel and a vignette strength,
computed in sRGB.

- Browser: one hidden `<svg>` with an `<feColorMatrix>` per look
  (`color-interpolation-filters="sRGB"`), mounted once
  (`client/src/features/builder/photo-filter.ts`); the photo's `<img>` in
  `Ph` (book.tsx) gets `filter: url(#…)`, and the vignette is a
  `radial-gradient` overlay on the photo's frame.
- Print: `applyPhotoFilter` runs the same arithmetic on the raw pixels of
  each photo after it is cut to its frame (`server/print/render.ts`
  renderSlot; the cover in `pdf.ts` coverPhoto and filteredCut), so the
  vignette is centred on the frame the customer saw. The vignette's shape
  copies CSS's default "farthest-corner" ellipse.
- CSS filter functions were not enough: Warm scales each channel on its
  own, which `sepia()`/`saturate()` can't express, and a matrix is exact on
  both sides.

**Where a photo's look comes from**: its placement's `filter` ("This
photo"), else the book's `photoFilter` ("Every photo"), else none
(`effectiveFilter`). An own "original" keeps one photo plain in a filtered
book. The cover photo's own look rides on `coverFrame.filter`. Both fields
are optional in the document schema, so older books are unchanged.

**The panel** (`editor-v2/FilterPanel.tsx`, the "Filter" tool in the rail
and the phone's tab bar):

- "Every photo" sets the book's look and clears the photos' own, so the
  album matches; new photos added later follow it.
- "This photo" appears once a photo on a page is tapped (the panel switches
  to it), or as "Cover photo" while the cover is open.
- The tiles show the photo being worked on in each look, drawn the way the
  page draws it.
- Page photos' looks go through the editor's undo; the cover's, like its
  framing, don't. Resetting the cover's framing keeps its look.
- Picker thumbnails (no placement) show photos plain.

## Consequences

- Swapping a photo into a spot gives it the book's look, not the old
  photo's own one (the look belongs to the photo).
- "Back to how we made it" restores the book's look too (original.ts).
- Filtering costs one pass over the cut's pixels in the print job, about a
  tenth of a second for a full page.
- Checked: unit tests (`shared/photo-filters.test.ts`: matrix maths equals
  the browser's numbers, vignette, schema, a Black & white cut comes out
  grey), and the editor driven in a browser at 1440 and 390 px, with the
  print PDFs matching it.
