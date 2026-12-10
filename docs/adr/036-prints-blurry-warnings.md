# ADR 036: "Prints blurry" warnings, per spot

Date: 2026-12-10. Status: accepted (owner approved the design canvas "Prints blurry", 2026-12-10).

## Context

Order TK-041226-100 printed with a blocky full page (47 dpi) and cover (52 dpi), and soft
10 in stacked photos (~93 dpi). ADR 033 fixed the blocks in our print files, but the
photos themselves were ~960 x 640 px copies. The customer had been told only "1 photo
may print soft (marked on the photos step)", on the photos step, about the file, not
about where it was placed. The editor allowed any photo on a full page.

The old flag was per photo (short side under 800 px). The zoom limit (DPI_MIN, 150 dpi)
is a ceiling on zooming, not a warning. Neither one said "this photo, in this spot, will
print blurry".

## Decision

1. **One rule, by spot size** (client `print.ts`): a spot whose long side is 8 in or more
   (full page, Framed, Stacked, Side by side, the cover) is marked under 120 dpi; a smaller
   spot under 75 dpi. These match what looked fine and what didn't on the printed order.
   Unknown sizes are never marked. One word, "blurry", everywhere.
2. **Where the customer sees it:**
   - Editor: a "Prints blurry" mark on the photo, and one note under the page with the
     ways out: Swap photo / Keep it, smaller (Sharp size) / Keep full page.
   - "Sides cut off": a wide photo in a tall spot (or the reverse) that loses half the
     photo or more, with "Switch to Stacked" (or Side by side) when that fixes it.
   - Layout picker: each layout is tagged for the page's photos: Prints blurry, Cuts
     photos, or Best fit (only when another option is marked).
   - "Sharp size": a new 1-photo choice, offered when Framed would be blurry: one photo
     at the size it prints sharp (the layout engine's `frame()`), as a grid page.
   - Cover: "Too small for the cover" on photos in the cover picker and on the cover
     photo row; our own cover pick passes over those photos.
   - Step 6: "3 photos will print blurry" with a row per spot (Front cover, Page 1, ...)
     and Fix, which opens the editor on that page (`editor-v2/start.ts`).
   - The upload step's wording now says what happens: small photos are printed small.
3. **The order's record** (`documentSnapshot.flagged`) now holds each blurry spot
   (`where`, `dpi`) as well as the photos step's small-photo flags.
4. **Admin:** a Print check card on the order page lists the blurry spots (spot, printed
   size, photo size, dpi) and counts the rest as fine, computed by `server/print/check.ts`
   with the same client rule on the frozen book. "Send ZIP" asks once: "3 spots will print
   blurry. Send anyway?". The old "below 200 DPI" note is gone: it disagreed with the rule.

The autopilot already shrinks small photos to 150 dpi (`frame()`), so it never lays out a
blurry spot; a test now holds it to that.

## Consequences

- Marks appear only where the customer would see softness, so they stay rare.
- A customer can still keep a blurry photo big; it is their informed choice, recorded.
- The rule lives in one place; admin and step 6 cannot disagree.
- Next (release 2): staff ask for sharper photos and the customer re-approves.
