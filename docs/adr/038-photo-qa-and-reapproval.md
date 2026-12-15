# ADR 038: Ask for sharper photos, staff edit, customer re-approves

Date: 2026-12-10. Status: accepted (owner approved the design canvas "Photo QA and re-approval flow", 2026-12-10).

## Context

ADR 036 shows staff which spots of an order will print blurry. The owner wanted a way to act
on it before printing: ask the customer for sharper photos, let staff change the book, and print
only after the customer approves the change. Owner decisions: reminders go out by themselves;
the delivery date moves while the order waits; photos can come by the link or on WhatsApp;
every staff edit needs the customer's approval; staff see the whole book, flagged spots first.
A customer can also keep their photos as they are.

## Decision

- **A request per ask** (`photo_requests`, migration 0015): the spots asked about, the
  customer's answer per spot (a new photo or "keep it"), the staff's draft book, and its state:
  waiting → received → review → approved, or kept / as_is. While waiting, received or review the
  order is on hold: "Mark sent to printer" is refused by the server and Send ZIP is hidden.
- **The customer's page** is a private link, `/photos/<token>` (24 random bytes, no sign-in,
  since it is opened from WhatsApp or email on a phone). It shows only that album: Replace or
  Keep it per spot, Send to TrueKeeps, Send on WhatsApp instead, Keep all my photos as they
  are. Photos upload as the full original straight to the media store; the page's own media
  route serves only that order's photos. Staff use the same page for photos sent on WhatsApp.
  A signed-in customer also sees a banner on their order page.
- **Staff editing** (`/admin/edit/<order>`): the customer's editor (EditorV2) on a draft. The
  draft starts as the order's book with each new photo in the spot it replaces, framing kept.
  A "Needs a look" list marks each asked spot Fixed or Prints blurry from the live book and
  jumps to it. Saves by itself; never touches the order's book.
- **Approval**: Send for approval emails the customer; they swipe through the updated album
  and approve. The old book is kept as version 1 (`order_revisions`), the new one becomes the
  order's `documentSnapshot` (version 2, ...), and the print files rebuild. Only the approved
  version prints. Staff can choose Print as is at any time; it is logged.
- **Delivery date**: the time a request is open is added to `orders.held_ms`, which moves the
  delivery promise; while it is open the admin says "delivery date paused".
- **Messages**: three new owner-editable messages (Ask, Reminder, Updated album ready) with
  `[Photos link]` and `[Photos count]`. Emails go out by themselves (new notify events
  photos_asked / photos_reminder / photos_ready, staff alerts photos_received / photos_approved);
  WhatsApp is one tap from the order's Photos card until the WhatsApp API is connected.
- **Reminders**: the `photos.remind` job runs hourly and emails customers still "waiting"
  2 days, then 4 days, after the ask.
- An order is asked once: after the customer answers, the button is gone.
- **Edit book** (2026-12-11, for TK-041226-100): staff can open any paid, printing, shipped or
  delivered order in the editor without asking the customer first, for example when staff already
  have the original. Nothing goes to the customer until "Send for approval". Staff add photos
  through the customer's page with `?add=1` ("Upload photos for them"); each goes straight into
  the draft in the spot it replaces, keeping the other changes. Asking for photos works on
  printed orders too (reprints); the hold on printing matters only before the printer.

- **The customer's book follows** (2026-12-15, `server/orders/book-update.ts`): on approval the
  customer's own book (projects.document) becomes the approved album too, so what they open is what
  we print and staff editing again starts from it. If the customer edits their book after ordering,
  step 6 says "You changed your album after ordering" with **Update my order**, which makes their
  book the order's book (the previous kept as a version) and rebuilds the print files. Allowed while
  the order hasn't gone to the printer, with the same printed page count (the price), every original
  uploaded, and no update from us waiting for them; otherwise step 6 says why. Fixing it themselves
  answers an open "send sharper photos" ask. Step 6 also shows the blurry list for ordered books.

## Consequences

- No order prints with photos we know are blurry unless the customer chose it or staff did.
- The customer's link works without an account; anyone holding it can see that one album and
  answer for it, which is the same trust as the WhatsApp chat it arrives in.
- Order history keeps every approved version.
