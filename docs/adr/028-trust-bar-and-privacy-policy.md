# ADR 028: The indigo trust bar, and Aamir's policy pages

- Status: accepted, 2026-11-29.
  - Trust bar: the owner chose the suggested banner (boards C1 and C2).
  - Policy pages: Aamir (brand and content) sent the "truekeeps-policy-pages" handoff. The owner chose to ship all three pages straight away, with their placeholders, and to make the open promises true afterwards (see "Open").
- Design:
  - Trust bar: claude.ai Design canvas "Truekeeps: Trust bar" (https://claude.ai/artifact/2pq98rA6R4MucdwywkdQja).
  - Policy pages: the handoff's pages/*.html, css/policy.css and screenshots.
- No migration, no API change.

## Context

**The trust bar.** The designer sent a proof banner: four points, cream on Indigo. It replaces the grey strip under the hero. Two of the designer's lines could not be proved, so they were swapped:

- "Made to last for generations"
- "Prepaid, secure checkout"

**The policy pages.** Aamir rewrote three policies (Privacy, Cancellation, Refund and Reprint) and designed a page for them. His README says: "Use the text in content/*.md exactly. These are legal policies."

## Decision

1. **The trust bar** (`landing/trust-bar.tsx`, `.lp-tb-*` in landing.css).
   - It sits between Know your album and Occasions.
   - The four points:
     - Preview every page, live
     - Printed on real photo paper (the Noritsu QSS prints on silver-halide paper)
     - Encrypted and private to you (links to `/policies/privacy`)
     - Questions? WhatsApp us
   - It uses the designer's filled SVGs, inlined with `currentColor`, plus a lock drawn in the same style.
   - On phones it is a 2 x 2 grid.
   - The old `TrustStrip` and `.lp-trust` CSS are deleted.
2. **Aamir's words, verbatim** (`shared/policy-docs.ts`).
   - His three Markdown files are kept as they are, as string constants.
   - A small parser turns them into the designed parts:
     - the headline, with the phrase that gets the brush stroke
     - the lead
     - the key points
     - the sections
     - the closing "Contact us" box
   - To update the words, paste in his new file. Nothing else changes.
   - The parser throws on a shape it doesn't know, so a bad paste fails the build.
   - `policy-docs.test.ts` checks that every letter and digit of each file reaches the page, apart from the handoff's own labels.
   - `POLICY_FILLS` swaps in "[email]" and "[WhatsApp number]" in one place once they are confirmed.
3. **The designed page** (`landing/policy-doc.tsx`, `policy-doc.css`).
   - The reference HTML and CSS are ported as they are:
     - indigo band, Rose brush stroke and Rose line icons
     - Lavender body with Mukta 500 headings
     - flower bullets
     - tables that become stacked cards on phones
     - the indigo contact box
   - Our own Nav and Footer go around it.
   - The tokens are scoped to `.tk-policy` as `--pd-*`, so they don't replace the site's `--tk-*` tokens.
   - Every rule has at least two classes, because of the CSS load-order pitfall.
4. **Routing.** Each `POLICIES` entry has an optional `doc`. Privacy, Cancellation, and Refund and Reprint use it. Shipping keeps its words and the plain layout. Prerendering, the sitemap, the footer's "Privacy" link and the policy links all come from `POLICIES` as before.
5. **FAQ.** A new answer, "Are my photos private?", is added. Lists on the plain policy layout (Shipping) now show bullets.

## Open: what the pages promise that the site doesn't do yet

The owner chose to ship first. These must be made true, or the wording changed with Aamir.

- **Placeholders.** "[email]" (all three pages) and "[WhatsApp number]" (Cancellation and Refund) still show. Fill `POLICY_FILLS`.
- **"Location removed" / all hidden metadata stripped.**
  - Display copies and re-saved print copies have no EXIF.
  - Originals uploaded as they are (print-copy.ts rules 1–5 and 7) keep EXIF, which can include GPS.
  - Fix: strip the APP1/EXIF segments losslessly before upload, and on the server for anything that arrives with them.
- **Photos deleted 30 days after printing, drafts 30 days after the last edit.** There is no retention job yet; photos are kept.
- **"AES-256 from your phone to our print partner."**
  - At rest, Cloudflare R2 encrypts objects with AES-256.
  - In transit it is TLS (HTTPS with HSTS). The cipher is negotiated, and is not always AES-256.
- **"No tracking tools."**
  - True of Google Analytics, Meta Pixel and ads.
  - We do have our own first-party analytics: page views, timing and errors, with an anonymous id in localStorage, linked to the user id when signed in.
  - We also set a 30-day partner cookie (`tk_ref`).
- **"Who we share with"** doesn't name the services that hold data for us: Cloudflare (photos), Railway (site and database), Resend (email).
- **Delete on request.** There is no admin tool yet. It would be done by hand in the database and storage.
- **Unpaid orders cancelled after 24 hours.**
  - Checkout holds an order for `BANK_TRANSFER_WINDOW_DAYS` = 3 days.
  - The FAQ also says 3 days.
- **No 6-hour cancel window.**
  - The FAQ ("Can I cancel and get my money back?") and order messages still describe 6 support hours and "call us".
  - The FAQ is the owner's earlier wording; change it once the owner agrees.
- **"Offers and news" messages with unsubscribe.** None are sent today. If they start, they need an unsubscribe link.
