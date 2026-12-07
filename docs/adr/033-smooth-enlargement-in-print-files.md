# ADR 033: Print files enlarge photos smoothly, never in blocks

- Status: accepted. Owner reported order TK-041226-100 on 2026-12-07. Its first page, a full-page photo, printed very pixelated, and the other pages looked soft. The owner approved the fix the same day.
- No migration, no new environment variable, no setting. Print files already made are unchanged. Admin › order › Rebuild makes them again with this fix.

## Context

A placed photo goes through these steps on its way to the printer:

1. The upload's print copy, kept untouched or saved at JPEG quality 95 (ADR 023).
2. `render.ts` cuts the slot with the customer's framing. Before this change the cut was at 300 DPI, or at the photo's own resolution when that was lower. A full 12 x 12 in page needs 3,600 px, so a 12 MP phone photo (3,024 px short edge) gave about 250 DPI, and a WhatsApp photo (1,600 px) about 130 DPI.
3. `pdf.ts` places the cut in the PDFs.
4. `jpegs.ts` draws the PDFs with pdf.js into the printer's sheets at 300 or 640 dpi (ADR 026, 032). Each sheet is saved at JPEG quality 92 with full colour detail (4:4:4).

The JPEG saves add little. Step 4 caused the problem. pdf.js decides per image whether to smooth when it draws it (`getImageSmoothingEnabled`, pdfjs-dist 4.10). Unless the PDF marks the image /Interpolate, which pdfkit doesn't, it turns smoothing **off** whenever it enlarges an image by more than devicePixelRatio x 96/72. In Node, devicePixelRatio is 1, so the limit is 1.33x. Without smoothing, every photo pixel becomes a square block.

As a result:
- Cuts below about 225 DPI printed as visible blocks. Reproduced with a real photo at 128 DPI on a full page.
- Cuts between about 225 and 300 DPI were enlarged with bilinear smoothing, so they printed soft.
- With the 640 dpi setting, every photo was enlarged at least 2.1x, so every photo printed in blocks.

## Decision

1. **`render.ts` always cuts at the full 300 DPI.** When the photo holds fewer pixels, sharp enlarges the cut with Lanczos, the best enlargement available. Lanczos adds no detail, but at the 300 dpi default pdf.js then never enlarges anything.
   - `RenderedSlot.dpi` and the manifest's `dpi` still give what the photo itself supplies, so the "below 200 DPI" warnings stay true.
   - The new `fileDpi` gives the file's own resolution, which is always 300.
2. **`jpegs.ts` makes pdf.js smooth every enlargement.**
   - It sets `globalThis.devicePixelRatio` to 64 before pdf.js renders. pdf.js reads that value elsewhere only in its browser text layer, which we don't use.
   - It sets each strip canvas to `imageSmoothingQuality = "high"`.
   - This covers the 640 dpi setting, where pdf.js still enlarges 300 to 640, and acts as a backstop for any image drawn below the sheet's resolution.

## Consequences

- A low-resolution photo prints as smooth as it can. It still can't print sharper than the photo itself, so the low-DPI warning on the order page still matters.
- The cuts of low-resolution photos, and so the PDFs, get bigger. A full page is now always 3,600 x 3,600 px, as a sharp photo's cut already was. Peak memory and time making the sheets are unchanged (measured with `jpegs.test.ts` at 300 and 640 dpi).
- At 640 dpi, photos are still cut at 300 and then enlarged, now smoothly. Cutting at 640 straight from the originals would keep more detail from sharp photos, but it would make each full-page cut 7,680 px square. That is left for later.

## Tests

- `npx tsx server/print/sharpness.test.ts [640]` measures the largest step between neighbouring pixels on hard stripes enlarged from 100 DPI. The old code gives 255 (blocks) and fails. The fix gives 91 at 300 dpi and 45 at 640.
- `jpegs.test.ts` (300 and 640) and `fonts.test.ts` still pass. `tsc` is clean.
