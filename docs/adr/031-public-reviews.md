# ADR 031: Public reviews, approved before they show

- Status: accepted, 2026-11-30.
  - The owner asked to update the review page from the design handoff "Truekeeps-Review-Page" (desktop and mobile PNGs, plus dev notes).
  - They asked that reviews be approved before they show on the website, pointing to Judge.me's reviews list.
  - They asked for a check to mark reviews for the home page later.
- Replaces the private feedback form of ADR 015 on `/review`.
- Migration `0014_reviews` (one new table, additive).

## Context

`/review` was a private feedback form (ADR 015), and it promised "We don't publish what you write". The new design makes reviews public:
- a form with name or anonymous, 1 to 5 stars, the review text, and photos or a video
- the published reviews: a testimonial carousel, unboxing videos and album photos

ADR 015 required that line to change before anything was shown. It now reads: "By sending a review, you agree we can show it on our website and Instagram."

## Decision

1. **A new `reviews` table**, separate from `feedback`.
   - Each row holds:
     - name (null when anonymous) and an anonymous flag
     - rating and review text
     - media, as JSON
     - order number and the page the customer came from
     - status: `pending`, `published` or `hidden`
     - `on_home`
     - who reviewed it, and when it was first published
   - The rules live in `shared/reviews.ts`, so the form and the server agree.
2. **Nothing shows until it is approved.**
   - Every review arrives `pending`.
   - `GET /api/reviews` returns published reviews only. A review's files answer to the public only once it is published; staff can see them while it waits.
   - There are no sample or placeholder reviews: a section with nothing in it isn't drawn, and with nothing published, "See reviews" is hidden.
3. **Admin › Reviews** (staff) works like the Judge.me list.
   - Tabs: Waiting, Published, Hidden, All.
   - Each row has a Published / Waiting / Hidden menu, a "Show on home page" tick, and Delete (with a confirm; it removes the files too).
   - Every change is audited: review.publish, review.hide, review.unpublish, review.home, review.delete.
   - The team is emailed about each new review, best effort.
   - "Older messages" keeps the old private feedback readable. The old form and its standalone admin page are removed.
4. **Home page.**
   - Only a published review can be ticked, and hiding a review clears its tick.
   - `GET /api/reviews?home=1` lists the ticked ones.
   - The home page doesn't show them yet; that is a later design.
5. **Uploads.**
   - The browser uploads straight to the private bucket with signed PUTs, under `reviews/incoming/<uuid>.<ext>`.
   - Sending checks that every key is one we handed out, that the file is really there, and its type and size. A signed PUT can't limit size, so the server measures again and deletes anything over the limit.
   - Limits until Aamir decides: up to 6 files, photos up to 20 MB each, videos up to 100 MB. Bigger videos go on WhatsApp.
   - Big JPEG/PNG/WebP photos are shrunk in the browser to 3000 px.
   - Photos get 1600 px and 600 px WebP copies in a background job (`review.media`), turned upright, with EXIF and location left behind.
   - Videos are served as sent, never autoplay, and play full screen on a tap.
   - Abuse limits: 5 reviews and 6 upload requests per visitor per 10 minutes, plus a honeypot field.
6. **The page** (`client/src/features/reviews`) follows the design and the dev notes:
   - the hero and form
   - the section switch: pinned under the header on desktop once the hero has scrolled away, full width in the hero on phones, lighting up the section being read
   - the carousel, using native scroll-snap: the centred card is straight and the others are tilted 6 degrees, with dots, Previous / Next on desktop, and "Swipe to see more" on phones
   - 9:16 video tiles
   - a 4-column photo masonry (2 on phones) with a lightbox and "See more photos"
   - the Indigo closing band
   - Every rule is scoped `.rv-page`, because of the CSS load-order pitfall.
7. **Site description.** The banned line "Design it yourself in minutes or let us create it for you" is replaced on every page (index.html and shared/site.ts) with: "Make a printed photo album online in minutes, with a live preview. Delivery across Pakistan."

## Open

- **WhatsApp number:** the dev notes give "[WhatsApp number] (not final yet)". The page uses the current support number, set in one place: `REVIEW_WHATSAPP` in `features/reviews/index.tsx`.
- **Thank-you copy** ("copy to be written"): "Thank you for your review!" and nothing about checking it (owner, 2026-11-30).
- **Upload limits:** to confirm with Aamir.
- **iPhone HEVC .mov videos** may not play in Chrome on Android or Windows. The team can hide such a video, or ask the customer to send it on WhatsApp.
- **Showing reviews on the home page:** a later design.

## Checked

Tested on a copy of the dev database, with the production build:
- An empty submit shows all three errors.
- Three reviews were sent: 2 photos and a video; anonymous with 1 photo; text only. They arrived waiting, the photo copies were made, the public list stayed empty, and a waiting file returned 404 to the public.
- A staff session published all three in Admin › Reviews and ticked one for the home page. The audit rows were written, and `?home=1` returned only that review.
- The public page at 1440 and 390 px showed the 3 cards, the video and the 2 photos. The lightbox and the video player opened, nothing overflowed, and there were no console errors.
- All 11 test files pass.
