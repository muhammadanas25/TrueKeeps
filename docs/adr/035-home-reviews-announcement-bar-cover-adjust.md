# ADR 035: Reviews on the home page, an announcement bar, cover adjust in step 3, WhatsApp logos

- Status: accepted, 2026-12-10.
- Canvas: "Truekeeps: Home reviews, announcement bar, cover adjust" (https://claude.ai/artifact/VKTLG9wkF4iiWoFGVSDyft). The owner's choices:
  - The reviews go between Occasions and "Pakistan's Online Album Maker".
  - The bar is the brand's dark pink, Rose 600 (#CA3A58, the "Start my album" button's colour), with white words. It was first drawn Indigo, then tried in light pink, then set to dark pink at the owner's request ("use dark pink as we had").
  - Ops may edit announcements as well as the owner.
- No migration, no change to existing APIs. Two endpoint groups are added: `/api/announcement` and `/api/admin/announcement`.

## Decision

1. **Reviews on the home page** (`landing/HomeReviews.tsx`).
   - It shows the review page's "In their own words" carousel, fed by `GET /api/reviews?home=1`: reviews the team published and ticked "Show on home page" (ADR 031).
   - It adds a "See all reviews" link between Previous and Next.
   - With none ticked it draws nothing. The prerendered home page never has it; it appears once the browser has loaded the reviews.
   - The carousel moved to `reviews/Testimonials.tsx` so the home page doesn't load the whole review page.
2. **Announcement bar** (`landing/AnnouncementBar.tsx`, `shared/announcement.ts`, `server/routes/announcement.ts`, Admin › Announcement bar).
   - It is a dark pink (Rose 600) strip above the top bar, with white words. Nav draws it, so every public page has it; the album builder and the admin don't.
   - One message shows at a time. With several, it has arrows and moves on every N seconds (3 to 20, set in the admin).
   - It holds still while hovered, focused, touched or the tab is hidden.
   - A message can link to a page of this site (`/…`) or an `https://` address. Nothing else is accepted, so a typo can't make an unsafe link.
   - It is stored as one `app_settings` row ("announcement").
   - The public answer is cached for a minute, so a saved change shows within a minute.
   - Saving is audited ("announcement.update", with the words).
   - Staff can edit it (owner and Ops).
3. **Adjust the cover photo in step 3** (`builder/CoverAdjustSheet.tsx`).
   - The cover photo card gets "Adjust" beside "Change photo". It opens the flat front cover, large:
     - drag to move (arrow keys too)
     - a zoom slider (+ and − too)
     - Reset, and Done
   - Closing any other way keeps the photo as it was.
   - It edits the same framing as the editor's Adjust photo (`coverFrame`), with the editor's drag layer and its zoom cap (`maxZoomFor`, now exported), so it never goes past what prints sharp. The print reads that framing.
   - Straightening stays in the editor.
   - Layout: a bottom sheet on phones, a dialog from 760 px. On phones the card's two buttons get their own row.
4. **WhatsApp logo** (`components/WhatsAppIcon.tsx`, Simple Icons' glyph, CC0).
   - It replaces the chat bubble on everything that opens WhatsApp:
     - the floating Help button and the builder's Help
     - the trust bar
     - the phone menu
     - the review page
     - bank transfer
     - partners
     - the admin's message and printer buttons
   - Lucide, the brand kit's icon set, has no brand logos.

## Checked

With the production build and a copy of the dev database:
- An Ops user saved two messages. The public API returned them, and the bar showed on the home page at 1440 and 390 px, changing every 3 seconds.
- Three reviews were published and ticked. The home page drew them between Occasions and the facts, with "See all reviews" going to /review.
- Step 3 with a Photo cover: Adjust opened the sheet (330 px phone, 440 px desktop). Zoom and drag saved `coverFrame`; Escape left it unchanged.
- Nothing was wider than the screen, there were no console errors, and `shared/announcement.test.ts` passes.

## Update, 2026-12-10: WhatsApp logo colour, footer policies, new support number

- **WhatsApp logo.** Now the official full-colour form (later the same day,
  owner: "keep it full": the green speech bubble with its tail filling the
  square, white outline and handset inside; first version was a white glyph on a
  WhatsApp-green (#25D366) circle. Before, it took the colour of the text
  around it. The owner asked for "the true colour of WhatsApp, not
  blended", and the green circle reads on the indigo bars, white pages and
  Rose buttons alike.
- **Footer policies.** Shipping, Cancellations, Refunds & reprints and
  Privacy moved from the bottom bar into the Support column, under "Contact
  us". On a phone they had fallen under the sticky "Start my album" bar.
  The bottom bar keeps the copyright and Instagram.
- **Support number.** It is now +92 319 4742419 (`SUPPORT_WHATSAPP`, used by
  the site, emails, customer messages and the Help buttons). The policy
  pages' "[WhatsApp number]" placeholder is filled with it (POLICY_FILLS),
  now that the owner has confirmed a number. [email] stays until an inbox
  is confirmed.
- **Trust bar.** The trust bar's "Questions? WhatsApp us" keeps the
  designer's white question-mark bubble (owner, 2026-12-10, after seeing
  the logo there). Every other WhatsApp link or button shows the full
  WhatsApp logo.
- **Help button message.** The Help button's WhatsApp message is now the
  owner's words, "Hi Truekeeps! I need help with my order." (Aamir,
  2026-12-10). On an order page the order number follows on its own line.
  The book id and "Where: …" lines were dropped.

## Update 2026-12-10: a fixed 4-second loop, no arrows, swipeable

The owner asked: "use the 4 second loop, hide the arrows, keep it swipeable".

- Every message shows for 4 seconds (`ANNOUNCEMENT_LOOP_SECONDS`). The admin's seconds setting is gone. A value saved before is still read and ignored.
- No arrow buttons.
- A sideways swipe, or a mouse drag, goes to the next or the previous message. Up and down still scroll the page (`touch-action: pan-y`). The click that ends a swipe never opens the message's link.
- With the bar focused, the arrow keys do the same.
- The new message slides in from the side it came from, with no slide for reduced motion.
- It still holds while hovered, focused, just touched, or the tab is hidden.
- Checked at 390 and 1440 px: changes at 4 and 8 seconds; swipes next and back with no page change; no arrows; no errors.
- **Floating Help button.** It is now the WhatsApp logo on its own: 56 px
  on desktop, 52 px on phones, a soft shadow, and no indigo pill or "Help"
  text (owner, 2026-12-11: "make whatsapp logo full without blue
  background"). Its aria-label still reads "Help on WhatsApp".
