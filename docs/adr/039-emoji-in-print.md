# ADR 039: Emoji in the print

Date: 2026-12-11
Status: accepted

## Context

A customer titled their book "FOREVER STARTS HERE 💍". The admin page and
the preview showed the ring; the print files did not. The print draws
lettering with pdfkit in the book's font pair (Fontshare faces, ADR 020) or,
for older books, the standard PDF fonts. None of them has emoji, so every
emoji printed as nothing. Customers type them from iPhone and Android
keyboards into the title, the date / place line and captions.

## Decision

Print each emoji as a picture, inline with the lettering.

- **Finding them** (`shared/emoji.ts`): one regular expression for an emoji
  as a keyboard inserts it: flags, keycaps, England / Scotland / Wales,
  skin tones, and ZWJ families and couples (👩‍❤️‍👨 is one emoji). iPhone and
  Android send the same Unicode for the same emoji, so one rule serves both.
  ©, ®, ™, ‼ and ⁉ typed plainly stay letters; anything ending in the text
  selector (U+FE0E) stays text.
- **The pictures**: Google's Noto emoji (googlefonts/noto-emoji, Apache 2.0),
  the 3D set's 512 px PNGs first (glossy, close to what iPhone customers
  see), the 2D set's SVGs (Android's look) for any the 3D set lacks. Apple's
  emoji drawings are licensed for Apple devices only, so they can't be
  printed. The repository is pinned to one commit (`NOTO_COMMIT`), so a
  reprint gets the same pictures. Nothing is committed: like the fonts, each
  picture is fetched on first use and cached in memory and the temp dir.
- **Drawing** (`server/print/emoji.ts`): every place `pdf.ts` draws customer
  words (title page, captions, all cover styles, spine, legacy covers) goes
  through `emojiText` / `emojiLine` / `emojiWidth` / `emojiHeight`. Text
  without emoji goes to pdfkit unchanged, so books without emoji print
  byte-for-byte as before. With emoji, the helpers wrap lines themselves
  (pdfkit can't wrap pictures), advancing by pdfkit's own line height.
- **Size**: an emoji takes 1.2 em of the line (`EMOJI_ADVANCE_EM`); its
  picture is 1.08 em square, its top 0.9 em above the baseline, so it sits
  on the line a little taller than the capitals, as on a phone.
- **Preview = print**: the cover layout (`shared/cover-layout.ts`, ADR 032)
  now counts an emoji as 1.2 em, however many code points it is built from
  (it was 0.55 em per code point, so a family counted as about 4 em), and
  never breaks a line inside one.

## Refusing what can't print (owner, 2026-12-11)

"If any unsupported emojis came, restrict it while typing." The builder
refuses, as it is typed, any emoji the pinned Noto set has no picture for:

- `shared/emoji-supported.ts` lists every emoji the set has (4,017, made by
  `scripts/emoji-list.ts` from the pinned commit; about 11 KB compressed,
  loaded by the builder only, not the home page).
- `printableText` (`shared/emoji-printable.ts`) takes those emoji out of a
  piece of text. The builder's one state setter (`set` in
  `client/src/features/builder/state.ts`) runs the title, the date line and
  every caption through it, so every box (step 4, Customize, the editor's
  panels, typing on the book itself) refuses them the same way, and the
  customer sees "That emoji can't be printed. We left it out." once.
- What is refused in practice: emoji newer than the pinned files, and joins
  a phone may draw that aren't standard emoji. Everything on a current
  iPhone or Android keyboard up to Unicode 18 has a picture.

## Failures

A network or server error fetching a picture fails the print job's attempt
and the queue retries, as a font fetch does. An emoji neither set has (newer
than the pinned files) is left out with a warning in the log; retrying would
never find it; since the builder refuses these, only a book saved before
2026-12-11 can hold one. Moving `NOTO_COMMIT` forward (then running
`scripts/emoji-list.ts`) picks up newer emoji.

## Consequences

- Emoji print in Google's drawings, not the customer's phone's. On Android
  the preview and print match closely; on iPhone the shapes are the same
  emoji, drawn by Google rather than Apple.
- Covers with emoji whose lines were laid out with the old 0.55 em guess may
  break differently in the preview now; they printed without the emoji
  before, so nothing printed correctly changes.
- Checked: covers in Just text, Minimal, Photo cover (spine), pattern and a
  retired style, the title page and three caption layouts, through pdfkit and
  the pdf.js JPEG sheets the printer receives.
